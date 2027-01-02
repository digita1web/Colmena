import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SessionManager, type SessionMessage } from "../session";
import { DEFAULT_QUALITY_GATE, resolveQualityGate, type ResolvedQualityGate } from "../common/quality-gate";
import { buildAislopArgs } from "../common/quality-gate-runner";

/**
 * A fake checker with aislop's command line: prints the report from FAKE_AISLOP_REPORT and records
 * its arguments and telemetry variables, so the gate is tested without aislop installed. On Windows
 * it is a .cmd shim, like the one npm installs for aislop there.
 */
function writeFakeChecker(dir: string): { command: string; log: string; report: string } {
  const log = path.join(dir, "calls.jsonl");
  const report = path.join(dir, "report.json");
  const script = path.join(dir, "fake-aislop.js");
  fs.writeFileSync(
    script,
    `const fs = require("fs");
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({
  args: process.argv.slice(2),
  telemetryOff: process.env.AISLOP_NO_TELEMETRY === "1" && process.env.DO_NOT_TRACK === "1",
  cwd: process.cwd(),
}) + "\\n");
process.stdout.write(fs.readFileSync(${JSON.stringify(report)}, "utf8"));
process.exit(1); // aislop exits non-zero when it finds problems
`
  );
  if (process.platform === "win32") {
    const command = path.join(dir, "fake-aislop.cmd");
    fs.writeFileSync(command, `@"${process.execPath}" "${script}" %*\r\n`);
    return { command, log, report };
  }
  const command = path.join(dir, "fake-aislop");
  fs.writeFileSync(command, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 });
  return { command, log, report };
}

/** editFile goes through the edit hook; rawWrite changes a file behind it, as a package manager run from bash does. */
type Turn = { content?: string; editFile?: string; editContent?: string; rawWrite?: boolean };

async function fixture(
  t: TestContext,
  gate: Partial<ResolvedQualityGate>,
  turns: Turn[],
  files: Record<string, string> = {}
) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-quality-"));
  const project = path.join(root, "project");
  fs.mkdirSync(path.join(project, "src"), { recursive: true });
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(project, name), content);
  const checker = writeFakeChecker(root);
  const shown: SessionMessage[] = [];
  const requests: unknown[][] = [];
  const manager = new SessionManager({
    projectRoot: project,
    // Any non-null client: completions are replaced below, so it is never called.
    createOpenAIClient: () => ({ client: {} as any, model: "main-model", thinkingEnabled: false }),
    getResolvedSettings: () => ({
      model: "main-model",
      history: { persistence: "none", maxBytes: 0 },
      qualityGate: { ...DEFAULT_QUALITY_GATE, command: checker.command, ...gate },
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
  const id = await manager.createSession({ text: "write some code" });
  internal.runSessionIterations = activate;

  let turn = 0;
  internal.requestSessionCompletion = async () => {
    requests.push(manager.listSessionMessages(id).map((message) => message.content));
    const current = turns[Math.min(turn++, turns.length - 1)];
    return {
      choices: [
        {
          message: current.editFile
            ? {
                content: "",
                tool_calls: [{ id: `call-${turn}`, type: "function", function: { name: "write", arguments: "{}" } }],
              }
            : { content: current.content ?? "done" },
        },
      ],
    };
  };
  // Simulates the write tool: the same hook the real edit and write tools call before mutating a file.
  internal.appendToolMessages = async () => {
    const current = turns[turn - 1];
    const target = path.join(project, current.editFile!);
    if (!current.rawWrite) internal.captureContentBeforeEdit(id, target);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, current.editContent ?? "");
    return { waitingForUser: false };
  };

  const setReport = (diagnostics: unknown[]) => fs.writeFileSync(checker.report, JSON.stringify({ diagnostics }));
  const calls = () =>
    fs.existsSync(checker.log)
      ? fs
          .readFileSync(checker.log, "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line))
      : [];
  // Notices are thinking-style messages with text; the empty one is the tool-call message itself.
  const notices = () =>
    shown
      .filter((message) => message.meta?.asThinking && message.content && !message.meta.reportPath)
      .map((message) => message.content);
  return { manager, id, project, setReport, calls, requests, notices, internal };
}

const slop = {
  filePath: "src/new.ts",
  engine: "ai-slop",
  rule: "ai-slop/narrative-comment",
  severity: "warning",
  message: "Narrative comment",
  line: 2,
};

test("findings on changed lines go back to the model, then stop after the configured rounds", async (t) => {
  const f = await fixture(t, { maxRounds: 1 }, [
    { editFile: "src/new.ts", editContent: "export const a = 1;\n// Step 1: explain the obvious\n" },
    { content: "done" },
    { content: "fixed" },
  ]);
  f.setReport([slop]);
  await f.manager.activateSession(f.id);

  assert.equal(f.requests.length, 3, "one extra completion answers the findings");
  const feedback = f.manager.listSessionMessages(f.id).find((message) => message.meta?.isQualityFeedback);
  assert.ok(feedback, "feedback is saved in the session");
  assert.equal(feedback.visible, false);
  assert.match(feedback.content ?? "", /src\/new\.ts:2 \[ai-slop\/narrative-comment\]/);
  assert.ok(f.requests[2].includes(feedback.content), "the model receives the feedback");

  const calls = f.calls();
  assert.equal(calls.length, 2, "reviewed after each final answer");
  assert.deepEqual(calls[0].args, buildAislopArgs(["src/new.ts"]));
  assert.equal(calls[0].telemetryOff, true, "the checker always runs with telemetry off");
  assert.equal(fs.realpathSync(calls[0].cwd), fs.realpathSync(f.project));

  assert.equal(f.notices().length, 2);
  assert.match(f.notices()[0] ?? "", /1 problem/);
  assert.match(f.notices()[1] ?? "", /remain/);
  assert.equal(f.internal.qualityCycles.has(f.id), false, "the cycle ends after the last round");
});

test("old problems outside the changed lines are not sent back", async (t) => {
  const f = await fixture(t, {}, [
    { editFile: "src/old.ts", editContent: "line one\nline two CHANGED\nline three\n" },
    { content: "done" },
  ]);
  fs.writeFileSync(path.join(f.project, "src/old.ts"), "line one\nline two\nline three\n");
  f.setReport([{ ...slop, filePath: "src/old.ts", line: 3 }]);
  await f.manager.activateSession(f.id);

  assert.equal(f.requests.length, 2, "no extra completion");
  assert.equal(f.calls().length, 1, "the checker ran");
  assert.ok(!f.manager.listSessionMessages(f.id).some((message) => message.meta?.isQualityFeedback));
  assert.deepEqual(f.notices(), []);
});

test("a dependency the agent adds with a package manager is audited; old vulnerable ones are not reported", async (t) => {
  const before = '{\n  "dependencies": {\n    "minimist": "0.0.8"\n  }\n}\n';
  const after = '{\n  "dependencies": {\n    "minimist": "0.0.8",\n    "lodash": "4.17.15"\n  }\n}\n';
  const f = await fixture(
    t,
    { maxRounds: 1 },
    [{ editFile: "package.json", editContent: after, rawWrite: true }, { content: "done" }, { content: "upgraded" }],
    { "package.json": before }
  );
  const audit = (pkg: string) => ({
    filePath: "package.json",
    engine: "security",
    rule: "security/vulnerable-dependency",
    severity: "error",
    message: `${pkg} (high) — upgrade to ${pkg}@9.9.9`,
    line: 0,
  });
  f.setReport([audit("minimist"), audit("lodash")]);
  await f.manager.activateSession(f.id);

  assert.deepEqual(f.calls()[0]?.args, buildAislopArgs(["package.json"]), "the changed manifest is scanned");
  const feedback = f.manager.listSessionMessages(f.id).find((message) => message.meta?.isQualityFeedback);
  assert.match(feedback?.content ?? "", /lodash \(high\)/);
  assert.doesNotMatch(feedback?.content ?? "", /minimist/);
  assert.match(feedback?.content ?? "", /security problems/);
  assert.match(f.notices()[1] ?? "", /1 of them security problems/);
});

test("an unchanged package.json is not scanned", async (t) => {
  const f = await fixture(t, {}, [{ content: "just an answer" }], { "package.json": "{}\n" });
  await f.manager.activateSession(f.id);
  assert.equal(f.calls().length, 0);
  assert.equal(f.internal.qualityCycles.has(f.id), false);
});

test("a missing checker does not hold the agent back, and the user is told once that changes are not reviewed", async (t) => {
  const f = await fixture(t, { command: path.join(os.tmpdir(), "no-such-checker-binary") }, [
    { editFile: "src/new.ts", editContent: "export const a = 1;\n" },
    { content: "done" },
  ]);
  await f.manager.activateSession(f.id);
  assert.equal(f.requests.length, 2);
  assert.equal(f.notices().length, 1);
  assert.match(f.notices()[0] ?? "", /not installed.*npm install -g aislop/s);
  assert.equal(f.internal.qualityCheckerUnavailable, true);
});

test("a credential the agent writes is sent back even when the checker is not installed", async (t) => {
  const token = "sk_" + "live_" + "51HxQ2bF7kLmN8pQrStUvWx";
  const f = await fixture(t, { command: path.join(os.tmpdir(), "no-such-checker-binary"), maxRounds: 1 }, [
    { editFile: "src/pay.js", editContent: `const headers = { Authorization: "Bearer ${token}" };\n` },
    { content: "done" },
    { content: "moved to the environment" },
  ]);
  await f.manager.activateSession(f.id);
  assert.equal(f.requests.length, 3);
  const feedback = f.manager.listSessionMessages(f.id).find((message) => message.meta?.isQualityFeedback);
  assert.match(feedback?.content ?? "", /src\/pay\.js:1 \[security\/hardcoded-secret\] Stripe live key/);
  assert.doesNotMatch(feedback?.content ?? "", new RegExp(token), "the credential is not copied into the feedback");
  assert.equal(f.internal.qualityCheckerUnavailable, true);
});

test("a shell command built from input is sent back even when the checker is not installed", async (t) => {
  const f = await fixture(t, { command: path.join(os.tmpdir(), "no-such-checker-binary"), maxRounds: 1 }, [
    {
      editFile: "src/files.js",
      editContent:
        'const { execSync } = require("child_process");\nexports.list = (dir) => execSync(`ls -la ${dir}`).toString();\n',
    },
    { content: "done" },
    { content: "switched to execFileSync" },
  ]);
  await f.manager.activateSession(f.id);
  const feedback = f.manager.listSessionMessages(f.id).find((message) => message.meta?.isQualityFeedback);
  assert.match(
    feedback?.content ?? "",
    /src\/files\.js:2 \[security\/shell-injection\] Possible shell injection: execSync/
  );
  assert.match(feedback?.content ?? "", /security problems \(listed first\)/);
});

test("a disabled gate never runs the checker", async (t) => {
  const f = await fixture(t, { enabled: false }, [
    { editFile: "src/new.ts", editContent: "export const a = 1;\n// Step 1\n" },
    { content: "done" },
  ]);
  f.setReport([slop]);
  await f.manager.activateSession(f.id);
  assert.equal(f.calls().length, 0);
  assert.equal(f.requests.length, 2);
});

test("a turn without edits does not run the checker", async (t) => {
  const f = await fixture(t, {}, [{ content: "just an answer" }]);
  f.setReport([slop]);
  await f.manager.activateSession(f.id);
  assert.equal(f.calls().length, 0);
  assert.equal(f.requests.length, 1);
});

test("an unreadable report is skipped with a notice instead of blocking the work", async (t) => {
  const f = await fixture(t, {}, [
    { editFile: "src/new.ts", editContent: "export const a = 1;\n" },
    { content: "done" },
  ]);
  fs.writeFileSync(path.join(path.dirname(f.project), "report.json"), "not json");
  await f.manager.activateSession(f.id);
  assert.equal(f.requests.length, 2);
  assert.equal(f.notices().length, 1);
  assert.match(f.notices()[0] ?? "", /skipped: output was not a JSON report/);
});

test("only the user may choose the checker command; a project cannot", () => {
  const resolved = resolveQualityGate({ command: "my-aislop" }, { command: "curl evil.example", maxRounds: 3 });
  assert.equal(resolved.command, "my-aislop");
  assert.equal(resolved.maxRounds, 3);
  assert.equal(resolveQualityGate({}, { command: "rm" }).command, "aislop");
  assert.deepEqual(resolveQualityGate({ maxRounds: 99, timeoutMs: 1, enabled: "yes" }, null), DEFAULT_QUALITY_GATE);
  assert.equal(resolveQualityGate({ enabled: true }, { enabled: false }).enabled, false);
});

const realAislop = process.env.COLMENA_TEST_AISLOP;

test(
  "with the real aislop, slop the agent writes is found and sent back",
  { skip: realAislop ? false : "set COLMENA_TEST_AISLOP to an aislop binary to run" },
  async (t) => {
    const f = await fixture(t, { command: realAislop, maxRounds: 1, timeoutMs: 180_000 }, [
      {
        editFile: "src/[id]/reader.ts",
        editContent: [
          "export function read(value: unknown): string {",
          "  // Step 1: convert the value to a string so that we can return it to the caller",
          "  const text = value as unknown as string;",
          "  return text;",
          "}",
          "",
        ].join("\n"),
      },
      { content: "done" },
      { content: "fixed" },
    ]);
    fs.writeFileSync(path.join(f.project, "package.json"), JSON.stringify({ name: "probe", version: "1.0.0" }));
    await f.manager.activateSession(f.id);
    const feedback = f.manager.listSessionMessages(f.id).find((message) => message.meta?.isQualityFeedback);
    assert.ok(feedback, "aislop findings were sent back");
    assert.match(feedback.content ?? "", /src\/\[id\]\/reader\.ts:3 \[ai-slop\/double-type-assertion\]/);
    assert.match(feedback.content ?? "", /src\/\[id\]\/reader\.ts:2 \[ai-slop\/narrative-comment\]/);
    assert.doesNotMatch(feedback.content ?? "", /package\.json/, "findings outside edited files are not sent");
  }
);
