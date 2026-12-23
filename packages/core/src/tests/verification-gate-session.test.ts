import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SessionManager, type SessionMessage } from "../session";
import type { ResolvedDeepcodingSettings } from "../settings";
import { DEFAULT_QUALITY_GATE } from "../common/quality-gate";
import { DEFAULT_VERIFICATION_GATE, type ResolvedVerificationGate } from "../common/verification-gate";

/** One model reply: a tool call (run by the real tools) or a final answer. */
type Reply = { write?: { file: string; content: string } } | { bash?: string } | { content: string };

/**
 * The model is scripted, the tools are real: `write` edits files and `bash` runs commands in the
 * project, so the gate sees exactly what it sees in a real session.
 */
async function fixture(
  t: TestContext,
  gate: Partial<ResolvedVerificationGate>,
  replies: Reply[],
  extraSettings: Partial<ResolvedDeepcodingSettings> = {}
) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-verification-"));
  const project = path.join(root, "project");
  fs.mkdirSync(path.join(project, "src"), { recursive: true });
  // The project's check passes unless src/broken exists; test.js is the same check named as a test run.
  const check = 'process.exit(require("fs").existsSync(require("path").join(__dirname, "src/broken")) ? 1 : 0);\n';
  fs.writeFileSync(path.join(project, "check.js"), check);
  fs.writeFileSync(path.join(project, "test.js"), check);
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
      ...extraSettings,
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
    shown
      .filter((message) => message.meta?.asThinking && message.content && !message.meta.reportPath)
      .map((message) => message.content);
  const warnings = () => shown.filter((message) => message.meta?.isGateWarning).map((message) => message.content);
  return { manager, id, project, requests, feedback, notices, warnings, internal, shown };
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

test("code changed without a test gets one request for a test, then the checks", async (t) => {
  const f = await fixture(t, { commands: ["node test.js"] }, [
    { write: { file: "src/a.js", content: "module.exports = 1;\n" } },
    { content: "done" },
    { write: { file: "src/a.test.js", content: 'require("./a");\n' } },
    { bash: "node test.js" },
    { content: "added a test, checks pass" },
  ]);
  await f.manager.activateSession(f.id);
  assert.equal(f.requests.length, 5);
  const [request] = f.feedback();
  assert.match(request?.content ?? "", /you changed code \(src\/a\.js\) but no test file/);
  assert.equal(f.feedback().length, 1, "no further feedback once a test was added and the checks passed");
  assert.deepEqual(f.notices(), ["Tests: code changed without a test (src/a.js), asking the agent for one."]);
});

test("the test request is made once; a change that still has no test is reported to the user", async (t) => {
  const f = await fixture(t, { commands: ["node test.js"] }, [
    { write: { file: "src/a.js", content: "module.exports = 1;\n" } },
    { content: "done" },
    { bash: "node test.js" },
    { content: "a rename the existing tests cover, so no new test" },
  ]);
  await f.manager.activateSession(f.id);
  assert.equal(f.requests.length, 4);
  assert.equal(f.feedback().length, 1);
  assert.match(f.notices()[1] ?? "", /this change has no new or updated test \(src\/a\.js\)/);
  assert.deepEqual(f.warnings(), [], "a missing test is reported, not treated as unverified work");
});

test("code changed together with its test, or with requireTests off, gets no request", async (t) => {
  const withTest = await fixture(t, { commands: ["node test.js"] }, [
    { write: { file: "src/a.js", content: "1;\n" } },
    { write: { file: "test/a.js", content: "2;\n" } },
    { bash: "node test.js" },
    { content: "done" },
  ]);
  await withTest.manager.activateSession(withTest.id);
  assert.deepEqual(withTest.feedback(), []);

  const off = await fixture(t, { commands: ["node test.js"], requireTests: false }, [
    { write: { file: "src/a.js", content: "1;\n" } },
    { bash: "node test.js" },
    { content: "done" },
  ]);
  await off.manager.activateSession(off.id);
  assert.deepEqual(off.feedback(), []);
  assert.deepEqual(off.notices(), []);
});

test("a task that changed files leaves a quality report with its evidence", async (t) => {
  const key = "sk_" + "live_" + "51HxQ2bF7kLmN8pQrStUvWx";
  const f = await fixture(t, {}, [
    { write: { file: "src/a.js", content: "module.exports = 1;\n" } },
    { bash: "node check.js" },
    { content: "done" },
  ]);
  // The prompt the fixture sent is "change the code"; a real one may carry a credential.
  f.internal.taskEvidence.get(f.id).request = `change the code with ${key}`;
  await f.manager.activateSession(f.id);

  const reportPaths = f.shown.map((message) => message.meta?.reportPath).filter(Boolean) as string[];
  assert.equal(reportPaths.length, 1);
  const markdown = fs.readFileSync(reportPaths[0], "utf8");
  assert.ok(reportPaths[0].startsWith(path.join(path.dirname(f.project), "storage", "reports")));
  assert.match(markdown, /## Verdict: verified/);
  assert.match(markdown, /## Agent.s final answer\n\n> done/);
  assert.match(markdown, /- src\/a\.js \(new\)/);
  assert.match(markdown, /\| `node check\.js` \| 1 \| passed after the last edit \|/);
  assert.doesNotMatch(markdown, new RegExp(key), "the request is saved with the credential masked");
  const json = JSON.parse(fs.readFileSync(reportPaths[0].replace(/\.md$/, ".json"), "utf8"));
  assert.equal(json.verification.checks[0].command, "node check.js");
  assert.equal(json.verification.checks[0].lastOk, true);
  assert.equal(f.internal.taskEvidence.has(f.id), false);
});

test("an answer without edits leaves no report, and qualityReport.enabled false saves none", async (t) => {
  const answer = await fixture(t, {}, [{ content: "just an answer" }]);
  await answer.manager.activateSession(answer.id);
  assert.equal(answer.shown.filter((message) => message.meta?.reportPath).length, 0);

  const off = await fixture(
    t,
    {},
    [{ write: { file: "src/a.js", content: "1;\n" } }, { bash: "node check.js" }, { content: "done" }],
    {
      qualityReport: { enabled: false, dir: null },
    }
  );
  await off.manager.activateSession(off.id);
  assert.equal(off.shown.filter((message) => message.meta?.reportPath).length, 0);
});
