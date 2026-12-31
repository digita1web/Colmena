import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SessionManager, type SessionManagerOptions } from "../session";
import { DEFAULT_SUBAGENTS } from "../common/subagent";
import { DEFAULT_QUALITY_GATE } from "../common/quality-gate";
import { DEFAULT_VERIFICATION_GATE } from "../common/verification-gate";
import { detectSandboxSupport } from "../common/sandbox";

/**
 * The stop button, pressed at each moment of a turn: the turn ends at once, nothing keeps running,
 * and the next message works as usual. Only the model's answers are scripted.
 */
type Answer = { content: string; tool_calls?: unknown[] };
type Script = (call: number, signal: AbortSignal) => Promise<Answer>;

const call = (id: string, name: string, args: Record<string, unknown>) => ({
  id,
  type: "function",
  function: { name, arguments: JSON.stringify(args) },
});

/** Never answers until the request is aborted, like a model that is still thinking. */
const thinking = (signal: AbortSignal) =>
  new Promise<Answer>((_resolve, reject) => {
    const abort = () => {
      const error = new Error("aborted");
      error.name = "AbortError";
      reject(error);
    };
    if (signal.aborted) abort();
    signal.addEventListener("abort", abort, { once: true });
  });

function setup(t: TestContext, parentScript: Script, childScript?: Script, sandbox = false, ask: string[] = []) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-stop-"));
  const project = path.join(root, "project");
  fs.mkdirSync(project, { recursive: true });
  const settings = () => ({
    model: "deepseek-flash",
    history: { persistence: "none" as const, maxBytes: 0 },
    subagents: DEFAULT_SUBAGENTS,
    permissions: { allow: [], deny: [], ask: ask as any[], defaultMode: "allowAll" as const, addWorkingDirs: [] },
    qualityGate: { ...DEFAULT_QUALITY_GATE, enabled: false },
    verificationGate: { ...DEFAULT_VERIFICATION_GATE, enabled: false },
    sandbox: { enabled: sandbox, allowWrite: [], allowRead: [] },
  });
  const quiet = (manager: SessionManager, storage: string) => {
    const internal = manager as any;
    internal.getProjectStorage = () => ({
      projectCode: "test",
      projectDir: storage,
      sessionsIndexPath: path.join(storage, "sessions-index.json"),
    });
    internal.maybeGenerateSessionTitle = () => {};
    manager.listSkills = async () => [];
    return internal;
  };
  const notices: string[] = [];
  const parent = new SessionManager({
    projectRoot: project,
    createOpenAIClient: () => ({ client: {} as any, model: "deepseek-flash", thinkingEnabled: false }),
    getResolvedSettings: settings,
    renderMarkdown: (text) => text,
    onAssistantMessage: (message) => notices.push(String(message.content)),
  });
  t.after(() => {
    parent.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const internal = quiet(parent, path.join(root, "storage"));
  const counts = { parent: 0, child: 0 };
  internal.createSubagentManager = (options: SessionManagerOptions) => {
    const child = new SessionManager(options);
    const childInternal = quiet(child, path.join(root, "child-storage"));
    childInternal.requestSessionCompletion = async (_id: string, signal: AbortSignal) => ({
      choices: [{ message: await (childScript ?? (() => thinking(signal)))(++counts.child, signal) }],
    });
    return child;
  };
  internal.requestSessionCompletion = async (_id: string, signal: AbortSignal) => ({
    choices: [{ message: await parentScript(++counts.parent, signal) }],
  });
  return { parent, internal, project, counts, notices };
}

async function start(s: ReturnType<typeof setup>, text: string) {
  const activate = s.internal.runSessionIterations;
  s.internal.runSessionIterations = async () => {};
  const id: string = await s.parent.createSession({ text });
  s.internal.runSessionIterations = activate;
  return { id, run: s.parent.activateSession(id) };
}

async function within<T>(promise: Promise<T>, ms: number): Promise<boolean> {
  return Promise.race([promise.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), ms))]);
}

async function until(check: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 20));
  }
}

test("stop while a command runs: the command dies and the turn ends", async (t) => {
  let marker = "";
  const s = setup(t, async (n) => {
    if (n === 1) return { content: "", tool_calls: [call("c1", "bash", { command: `sleep 30; touch ${marker}` })] };
    return { content: "done" };
  });
  marker = path.join(s.project, "late");
  const { id, run } = await start(s, "run it");
  await until(() => (s.parent.getSession(id)?.processes?.size ?? 0) > 0);
  s.parent.interruptSession(id);
  assert.equal(await within(run, 3000), true, "the turn kept running");
  assert.equal(s.parent.isSessionRunning(id), false);
  assert.equal(s.counts.parent, 1, "the model was asked again after stop");
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(fs.existsSync(marker), false, "the command went on after stop");
});

test("after stop, the next message runs as usual", async (t) => {
  const s = setup(t, async (n, signal) => (n === 1 ? thinking(signal) : { content: "hello again" }));
  const { id, run } = await start(s, "first");
  await until(() => s.counts.parent === 1);
  s.parent.interruptSession(id);
  assert.equal(await within(run, 3000), true);
  await s.parent.handleUserPrompt({ text: "second" });
  await s.parent.waitForSessionIdle(id);
  const last = s.parent.listSessionMessages(id).at(-1);
  assert.equal(last?.role, "assistant");
  assert.match(String(last?.content), /hello again/);
});

test("stop while a background subagent works: it stops too and the turn ends", async (t) => {
  // Background subagents need the command sandbox.
  if (!detectSandboxSupport().available) return t.skip("no sandbox on this system");
  const s = setup(
    t,
    async (n, signal) => {
      if (n === 1)
        return {
          content: "",
          tool_calls: [
            call("a1", "Agent", {
              description: "look",
              prompt: "Look around.",
              mode: "explore",
              run_in_background: true,
            }),
          ],
        };
      return thinking(signal);
    },
    undefined,
    true
  );
  const { id, run } = await start(s, "explore in the background");
  await until(() => s.counts.child >= 1);
  s.parent.interruptSession(id);
  assert.equal(await within(run, 3000), true, "the turn kept running");
  assert.equal(s.parent.isSessionRunning(id), false);
  const before = s.counts.child;
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(s.counts.child, before, "the subagent kept asking the model");
});

test("stop while a permission question waits: the question goes away and the next message works", async (t) => {
  const s = setup(
    t,
    async (n) => {
      if (n === 1) return { content: "", tool_calls: [call("c1", "write", { file_path: "notes.txt", content: "x" })] };
      return { content: "fine" };
    },
    undefined,
    false,
    ["write-in-cwd"]
  );
  const { id, run } = await start(s, "clean");
  await run;
  assert.equal(s.parent.getSession(id)?.status, "ask_permission", "writing in the project asks");
  s.parent.interruptSession(id);
  assert.equal(s.parent.isSessionRunning(id), false);
  await s.parent.handleUserPrompt({ text: "never mind, just say fine" });
  await s.parent.waitForSessionIdle(id);
  assert.match(String(s.parent.listSessionMessages(id).at(-1)?.content), /fine/);
  assert.notEqual(s.parent.getSession(id)?.status, "ask_permission");
});

test("stop while a subagent that edits waits for permission: it is let go", async (t) => {
  const s = setup(
    t,
    async (n) => {
      if (n === 1)
        return {
          content: "",
          tool_calls: [call("a1", "Agent", { description: "clean", prompt: "Clean up.", mode: "work" })],
        };
      return { content: "ok" };
    },
    async (n) =>
      n === 1
        ? { content: "", tool_calls: [call("w1", "write", { file_path: "notes.txt", content: "x" })] }
        : { content: "child done" },
    false,
    ["write-in-cwd"]
  );
  const { id, run } = await start(s, "clean with a helper");
  await run;
  assert.equal(s.parent.getSession(id)?.status, "ask_permission", "the subagent's question reaches the user");
  const paused = (s.internal.pausedWorkers as Map<string, unknown>).size;
  assert.equal(paused, 1);
  s.parent.interruptSession(id);
  await s.parent.handleUserPrompt({ text: "forget it" });
  await s.parent.waitForSessionIdle(id);
  assert.equal((s.internal.pausedWorkers as Map<string, unknown>).size, 0, "the paused subagent was kept");
  assert.equal(s.counts.child, 1, "the subagent went on after stop");
});

test("stop during the automatic review: the review stops, the turn ends, and no failure is reported", async (t) => {
  let dir = "";
  const lines = Array.from({ length: 40 }, (_, i) => `export const v${i} = ${i};`).join("\n");
  const s = setup(t, async (n) => {
    if (n === 1)
      return {
        content: "",
        tool_calls: ["a.ts", "b.ts", "c.ts"].map((file, i) =>
          call(`w${i}`, "write", { file_path: path.join(dir, file), content: `${lines}\n` })
        ),
      };
    return { content: "all done" };
  });
  dir = s.project;
  const { id, run } = await start(s, "add three modules");
  await until(() => s.counts.child >= 1, 8000);
  s.parent.interruptSession(id);
  assert.equal(await within(run, 3000), true, "the turn kept running");
  assert.equal(s.parent.isSessionRunning(id), false);
  assert.equal(s.counts.parent, 2, "the agent was sent back after stop");
  assert.equal(
    s.notices.some((text) => /review skipped|automatic review failed|no answer/i.test(text)),
    false,
    `a stop was reported as a failed review: ${s.notices.join(" | ")}`
  );
});
