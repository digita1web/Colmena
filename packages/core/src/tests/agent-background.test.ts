import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SessionManager, type SessionManagerOptions } from "../session";
import { DEFAULT_SUBAGENTS } from "../common/subagent";
import { DEFAULT_QUALITY_GATE } from "../common/quality-gate";
import { DEFAULT_SANDBOX, setSandboxSupportForTests, type SandboxSupport } from "../common/sandbox";

type Call = { name: string; args: Record<string, unknown> };
type Reply = { calls: Call[] } | { content: string };

/**
 * The parent session runs for real; each subagent's manager is replaced by one that answers after a
 * delay, so the test sees background agents running while the parent keeps going.
 */
async function fixture(t: TestContext, replies: Reply[], support: SandboxSupport) {
  setSandboxSupportForTests(support);
  t.after(() => setSandboxSupportForTests(null));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-bg-agent-"));
  const project = path.join(root, "project");
  fs.mkdirSync(project, { recursive: true });
  const requests: string[][] = [];
  const childRuns: Array<{ options: SessionManagerOptions; prompt: string; finishedAt: number; interrupted: boolean }> =
    [];
  const manager = new SessionManager({
    projectRoot: project,
    createOpenAIClient: () => ({ client: {} as any, model: "deepseek-flash", thinkingEnabled: false }),
    getResolvedSettings: () => ({
      model: "deepseek-flash",
      history: { persistence: "none", maxBytes: 0 },
      subagents: { ...DEFAULT_SUBAGENTS, autoReview: { ...DEFAULT_SUBAGENTS.autoReview, enabled: false } },
      qualityGate: { ...DEFAULT_QUALITY_GATE, enabled: false },
      sandbox: DEFAULT_SANDBOX,
    }),
    renderMarkdown: (text) => text,
    onAssistantMessage: () => {},
  });
  t.after(() => {
    manager.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const internal = manager as any;
  internal.getProjectStorage = () => ({
    projectCode: "test",
    projectDir: path.join(root, "storage"),
    sessionsIndexPath: path.join(root, "storage", "sessions-index.json"),
  });
  internal.maybeGenerateSessionTitle = () => {};
  manager.listSkills = async () => [];
  internal.createSubagentManager = (options: SessionManagerOptions) => {
    const run = { options, prompt: "", finishedAt: 0, interrupted: false };
    childRuns.push(run);
    return {
      handleUserPrompt: async (prompt: { text: string }) => {
        run.prompt = prompt.text;
        const wait = /slow/.test(prompt.text) ? 3000 : 50;
        for (let waited = 0; waited < wait && !run.interrupted; waited += 10)
          await new Promise((resolve) => setTimeout(resolve, 10));
        run.finishedAt = Date.now();
      },
      getActiveSessionId: () => "child-session",
      getSession: () => ({ status: "completed", assistantReply: `answer for: ${run.prompt.slice(-20)}`, usage: null }),
      interruptActiveSession: () => {
        run.interrupted = true;
      },
      dispose: () => {},
    };
  };
  const activate = internal.runSessionIterations;
  internal.runSessionIterations = async () => {};
  const id = await manager.createSession({ text: "look into two things" });
  internal.runSessionIterations = activate;

  let index = 0;
  internal.requestSessionCompletion = async () => {
    requests.push(manager.listSessionMessages(id).map((message) => message.content ?? ""));
    const reply = replies[Math.min(index++, replies.length - 1)];
    const message =
      "calls" in reply
        ? {
            content: "",
            tool_calls: reply.calls.map((call, position) => ({
              id: `call-${index}-${position}`,
              type: "function",
              function: { name: call.name, arguments: JSON.stringify(call.args) },
            })),
          }
        : { content: reply.content };
    return { choices: [{ message }] };
  };
  return { manager, id, requests, childRuns };
}

const background = (prompt: string, mode = "explore") => ({
  name: "Agent",
  args: { description: prompt, prompt, mode, run_in_background: true },
});

test("background agents run while the agent keeps going, and their answers arrive before the turn ends", async (t) => {
  const startedAt = Date.now();
  const f = await fixture(
    t,
    [
      { calls: [background("find the parser"), background("find the tests")] },
      { content: "done" },
      { content: "summary" },
    ],
    { available: true, command: "bwrap" }
  );
  await f.manager.activateSession(f.id);

  assert.equal(f.childRuns.length, 2);
  // The second request (the agent's next step) went out before either agent finished.
  assert.equal(f.requests.length, 3);
  assert.ok(f.requests[1].some((content) => /Started background agent agent-/.test(content)));
  assert.equal(
    f.requests[1].some((content) => /Background agent .* finished/.test(content)),
    false
  );
  // The turn did not end on "done": it waited, then the agent saw both answers.
  const last = f.requests[2].join("\n");
  assert.match(last, /Background agent agent-\w+ \(explore: find the parser\) finished\. Its answer:/);
  assert.match(last, /Background agent agent-\w+ \(explore: find the tests\) finished/);
  for (const run of f.childRuns) {
    const settings = run.options.getResolvedSettings();
    assert.equal(settings.sandbox?.readOnlyProject, true, "a background agent cannot change the project");
    assert.ok(run.finishedAt >= startedAt);
  }
  assert.equal(f.manager.getSession(f.id)?.status, "completed");
});

test("without the sandbox, a background request runs in the foreground and says why", async (t) => {
  const f = await fixture(t, [{ calls: [background("find the parser")] }, { content: "done" }], {
    available: false,
    reason: "missing",
  });
  await f.manager.activateSession(f.id);
  assert.equal(f.childRuns.length, 1);
  const toolResult = f.requests[1].join("\n");
  assert.match(toolResult, /answer for:/);
  assert.match(toolResult, /ran in the foreground because background agents need the command sandbox/);
  assert.equal(f.childRuns[0].options.getResolvedSettings().sandbox?.readOnlyProject, undefined);
});

test("Stop reaches background agents, and a stopped agent's answer is not added", async (t) => {
  const f = await fixture(
    t,
    [{ calls: [background("slow look around")] }, { content: "done" }, { content: "summary" }],
    {
      available: true,
      command: "bwrap",
    }
  );
  const running = f.manager.activateSession(f.id);
  for (let waited = 0; f.childRuns.length === 0 && waited < 2000; waited += 10)
    await new Promise((resolve) => setTimeout(resolve, 10));
  await new Promise((resolve) => setTimeout(resolve, 100));
  f.manager.interruptSession(f.id);
  await running;
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(f.childRuns[0].interrupted, true);
  const messages = f.manager
    .listSessionMessages(f.id)
    .map((message) => message.content ?? "")
    .join("\n");
  assert.doesNotMatch(messages, /Background agent .* finished/);
});
