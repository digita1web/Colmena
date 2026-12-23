import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SessionManager, type SessionMessage } from "../session";
import { DEFAULT_QUALITY_GATE } from "../common/quality-gate";
import { DEFAULT_VERIFICATION_GATE, type ResolvedVerificationGate } from "../common/verification-gate";

/** One model reply: a tool call (run by the real tools) or a final answer. */
type Reply = { write?: { file: string; content: string } } | { bash?: string } | { content: string };

/**
 * The model is scripted, the tools are real: `write` edits files and `bash` runs commands in the
 * project, so the gate sees exactly what it sees in a real session.
 */
async function fixture(t: TestContext, gate: Partial<ResolvedVerificationGate>, replies: Reply[]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-verification-"));
  const project = path.join(root, "project");
  fs.mkdirSync(path.join(project, "src"), { recursive: true });
  // The project's check passes unless src/broken exists.
  fs.writeFileSync(
    path.join(project, "check.js"),
    'process.exit(require("fs").existsSync(require("path").join(__dirname, "src/broken")) ? 1 : 0);\n'
  );
  const shown: SessionMessage[] = [];
  const requests: string[][] = [];
  const manager = new SessionManager({
    projectRoot: project,
    createOpenAIClient: () => ({ client: {} as any, model: "main-model", thinkingEnabled: false }),
    getResolvedSettings: () => ({
      model: "main-model",
      history: { persistence: "none", maxBytes: 0 },
      qualityGate: { ...DEFAULT_QUALITY_GATE, enabled: false },
      verificationGate: { ...DEFAULT_VERIFICATION_GATE, commands: ["node check.js"], ...gate },
    }),
    renderMarkdown: (text) => text,
    onAssistantMessage: (message) => shown.push(message),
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
  internal.reportNewPrompt = () => {};
  manager.listSkills = async () => [];
  const activate = internal.runSessionIterations;
  internal.runSessionIterations = async () => {};
  const id = await manager.createSession({ text: "change the code" });
  internal.runSessionIterations = activate;

  let index = 0;
  internal.requestSessionCompletion = async () => {
    requests.push(manager.listSessionMessages(id).map((message) => message.content ?? ""));
    const reply = replies[Math.min(index++, replies.length - 1)];
    const call = (name: string, args: unknown) => ({
      content: "",
      tool_calls: [{ id: `call-${index}`, type: "function", function: { name, arguments: JSON.stringify(args) } }],
    });
    const message =
      "write" in reply && reply.write
        ? call("write", { file_path: path.join(project, reply.write.file), content: reply.write.content })
        : "bash" in reply && reply.bash
          ? call("bash", { command: reply.bash, description: "run the check" })
          : { content: (reply as { content: string }).content };
    return { choices: [{ message }] };
  };
  const feedback = () => manager.listSessionMessages(id).filter((message) => message.meta?.isVerificationFeedback);
  const notices = () =>
    shown.filter((message) => message.meta?.asThinking && message.content).map((message) => message.content);
  const warnings = () => shown.filter((message) => message.meta?.isGateWarning).map((message) => message.content);
  return { manager, id, project, requests, feedback, notices, warnings, internal };
}

test("an agent that edits code and stops without running the checks is sent back to run them", async (t) => {
  const f = await fixture(t, {}, [
    { write: { file: "src/a.js", content: "module.exports = 1;\n" } },
    { content: "done" },
    { bash: "node check.js" },
    { content: "done, the check passes" },
  ]);
  await f.manager.activateSession(f.id);

  assert.equal(f.requests.length, 4);
  const [message] = f.feedback();
  assert.ok(message, "feedback is saved in the session");
  assert.equal(message.visible, false);
  assert.match(message.content ?? "", /`node check\.js`: not run since your last edit/);
  assert.ok(f.requests[2].includes(message.content ?? ""), "the model receives the feedback");
  assert.equal(f.feedback().length, 1, "a passing run ends the cycle");
  assert.equal(f.notices().length, 1);
  assert.match(f.notices()[0] ?? "", /node check\.js/);
  assert.equal(f.internal.verificationCycles.has(f.id), false);
});

test("a check that ran and passed after the last edit lets the turn end", async (t) => {
  const f = await fixture(t, {}, [
    { write: { file: "src/a.js", content: "module.exports = 1;\n" } },
    { bash: "node check.js && echo ok" },
    { content: "done" },
  ]);
  await f.manager.activateSession(f.id);
  assert.equal(f.requests.length, 3, "no extra completion");
  assert.deepEqual(f.feedback(), []);
  assert.deepEqual(f.notices(), []);
});

test("a failing check is reported, and after the last round the user is told the work is unverified", async (t) => {
  const f = await fixture(t, { maxRounds: 1 }, [
    { write: { file: "src/broken", content: "x\n" } },
    { bash: "node check.js" },
    { content: "done" },
    { content: "still done" },
  ]);
  await f.manager.activateSession(f.id);
  assert.equal(f.requests.length, 4);
  assert.match(f.feedback()[0]?.content ?? "", /`node check\.js`: failed on its last run/);
  assert.equal(f.notices().length, 2);
  assert.match(f.notices()[1] ?? "", /did not pass/);
  assert.deepEqual(f.warnings(), [f.notices()[1]], "only the final notice marks the work as unverified");
  assert.equal(f.internal.verificationCycles.has(f.id), false, "the cycle ends after the last round");
});

test("a piped run does not count, because the pipe hides the check's exit status", async (t) => {
  const f = await fixture(t, { maxRounds: 1 }, [
    { write: { file: "src/broken", content: "x\n" } },
    { bash: "node check.js | cat" },
    { content: "done" },
    { content: "done" },
  ]);
  await f.manager.activateSession(f.id);
  assert.match(f.feedback()[0]?.content ?? "", /not run since your last edit/);
});

test("editing only documentation, or a disabled gate, asks for nothing", async (t) => {
  const docs = await fixture(t, {}, [{ write: { file: "README.md", content: "# Notes\n" } }, { content: "done" }]);
  await docs.manager.activateSession(docs.id);
  assert.equal(docs.requests.length, 2);
  assert.deepEqual(docs.feedback(), []);

  const off = await fixture(t, { enabled: false }, [
    { write: { file: "src/a.js", content: "1;\n" } },
    { content: "done" },
  ]);
  await off.manager.activateSession(off.id);
  assert.equal(off.requests.length, 2);
  assert.deepEqual(off.feedback(), []);
});

test("a project without detectable checks asks for nothing", async (t) => {
  const f = await fixture(t, { commands: null }, [
    { write: { file: "src/a.js", content: "1;\n" } },
    { content: "done" },
  ]);
  await f.manager.activateSession(f.id);
  assert.equal(f.requests.length, 2);
  assert.deepEqual(f.feedback(), []);
});
