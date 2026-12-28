import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SessionManager } from "../session";
import { DEFAULT_SUBAGENTS } from "../common/subagent";
import { DEFAULT_QUALITY_GATE } from "../common/quality-gate";
import { DEFAULT_VERIFICATION_GATE } from "../common/verification-gate";

/** A session whose model calls `call` forever, as DeepSeek did in qwen-code #4695. */
async function looping(t: TestContext, call: (i: number) => { name: string; args: Record<string, unknown> }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-loop-"));
  const project = path.join(root, "project");
  fs.mkdirSync(project, { recursive: true });
  const notices: string[] = [];
  const manager = new SessionManager({
    projectRoot: project,
    createOpenAIClient: () => ({ client: {} as any, model: "deepseek-flash", thinkingEnabled: false }),
    getResolvedSettings: () => ({
      model: "deepseek-flash",
      history: { persistence: "none", maxBytes: 0 },
      subagents: { ...DEFAULT_SUBAGENTS, enabled: false },
      qualityGate: { ...DEFAULT_QUALITY_GATE, enabled: false },
      verificationGate: { ...DEFAULT_VERIFICATION_GATE, enabled: false },
    }),
    renderMarkdown: (text) => text,
    onAssistantMessage: (message) => notices.push(String(message.content ?? "")),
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
  let requests = 0;
  internal.requestSessionCompletion = async () => {
    requests += 1;
    if (requests > 40) return { choices: [{ message: { content: "giving up" } }] };
    const { name, args } = call(requests);
    return {
      choices: [
        {
          message: {
            content: "Let me check.",
            tool_calls: [
              { id: `call-${requests}`, type: "function", function: { name, arguments: JSON.stringify(args) } },
            ],
          },
        },
      ],
    };
  };
  const id = await manager.createSession({ text: "status?" });
  return { requests, messages: manager.listSessionMessages(id), notices };
}

test("a model repeating the same tool call is warned once, then the turn stops", async (t) => {
  const run = await looping(t, () => ({
    name: "bash",
    args: { command: "git status --short", description: "status", sideEffects: ["read-in-cwd"] },
  }));
  // Warned at the 5th identical call, stopped after another full repetition (10th), not at 40.
  assert.ok(run.requests <= 11, `stopped after ${run.requests} requests, not 40`);
  const feedback = run.messages.filter((m) => /Possible loop/.test(String(m.content ?? "")));
  assert.equal(feedback.length, 1, "the model is warned once");
  assert.ok(run.notices.some((text) => /Loop: the agent repeated|Bucle: el agente repitió/.test(text)));
  assert.ok(run.notices.some((text) => /stopped this task|detuvo esta tarea/.test(text)));
  // Every tool call still got its result: the conversation stays valid for the API.
  const calls = run.messages.flatMap((m) => ((m.messageParams as any)?.tool_calls ?? []).map((c: any) => c.id));
  const results = new Set(
    run.messages.filter((m) => m.role === "tool").map((m) => (m.messageParams as any)?.tool_call_id)
  );
  assert.ok(calls.length >= 5, `tool calls found: ${calls.length}`);
  for (const callId of calls) assert.ok(results.has(callId), `${callId} has a result`);
});

test("different calls each time are work, not a loop", async (t) => {
  const run = await looping(t, (i) => ({
    name: "bash",
    args: { command: `echo step ${i}`, description: "step", sideEffects: ["read-in-cwd"] },
  }));
  assert.equal(run.requests, 41, "the model went on until it answered");
  assert.equal(run.messages.filter((m) => /Possible loop/.test(String(m.content ?? ""))).length, 0);
});

test("a few more polls after the warning, or separator lines in the answers, do not stop the task (review)", async (t) => {
  // Seven identical polls of a build (warned at the 5th), then the model moves on.
  const run = await looping(t, (i) =>
    i <= 7
      ? { name: "bash", args: { command: "gh run view 123", description: "poll", sideEffects: ["read-in-cwd"] } }
      : { name: "bash", args: { command: `echo step ${i}`, description: "step", sideEffects: ["read-in-cwd"] } }
  );
  assert.equal(run.requests, 41, "the work went on until the model answered");
  assert.equal(
    run.notices.some((text) => /stopped this task|detuvo esta tarea/.test(text)),
    false
  );
});
