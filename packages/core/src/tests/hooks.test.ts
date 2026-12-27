import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { spawnSync } from "child_process";
import {
  hookMatchesTool,
  mergeHooksConfigs,
  parseHooksConfig,
  runHookCommand,
  runHooks,
  selectHooks,
  type HookCommand,
  type HookRun,
} from "../common/hooks";

const posix = process.platform !== "win32";

test("parseHooksConfig keeps well-formed hooks and drops the rest", () => {
  const config = parseHooksConfig({
    PreToolUse: [
      { matcher: "bash", hooks: [{ type: "command", command: "check.sh", timeout: 5 }] },
      {
        matcher: "edit",
        hooks: [
          { type: "prompt", command: "x" },
          { type: "command", command: "  " },
        ],
      },
      "junk",
    ],
    Stop: [{ hooks: [{ type: "command", command: "done.sh", timeout: 99999 }] }],
    SessionEnd: [{ hooks: [{ type: "command", command: "unknown-event.sh" }] }],
    PostToolUse: "not a list",
  });
  assert.deepEqual(config, {
    PreToolUse: [{ matcher: "bash", hooks: [{ type: "command", command: "check.sh", timeout: 5 }] }],
    Stop: [{ hooks: [{ type: "command", command: "done.sh", timeout: 600 }] }],
  });
  assert.deepEqual(parseHooksConfig("nope"), {});
  assert.deepEqual(parseHooksConfig(undefined), {});
});

test("mergeHooksConfigs runs the user's hooks first, then the project's", () => {
  const user = parseHooksConfig({ Stop: [{ hooks: [{ type: "command", command: "user.sh" }] }] });
  const project = parseHooksConfig({ Stop: [{ hooks: [{ type: "command", command: "project.sh" }] }] });
  assert.deepEqual(
    selectHooks(mergeHooksConfigs(user, project), "Stop").map((hook) => hook.command),
    ["user.sh", "project.sh"]
  );
});

test("hookMatchesTool takes Colmena's and Claude Code's tool names and anchors the expression", () => {
  assert.equal(hookMatchesTool(undefined, "bash"), true);
  assert.equal(hookMatchesTool("*", "edit"), true);
  assert.equal(hookMatchesTool("bash", "bash"), true);
  assert.equal(hookMatchesTool("Bash", "bash"), true);
  assert.equal(hookMatchesTool("Edit|Write", "write"), true);
  assert.equal(hookMatchesTool("Edit|Write", "bash"), false);
  // Whole name only: "ba" does not match "bash".
  assert.equal(hookMatchesTool("ba", "bash"), false);
  assert.equal(hookMatchesTool("mcp__.*", "mcp__github__create_issue"), true);
  // An invalid expression matches only that exact name.
  assert.equal(hookMatchesTool("(", "("), true);
  assert.equal(hookMatchesTool("(", "bash"), false);
});

function fakeRun(results: Array<Partial<HookRun>>) {
  const calls: Array<{ hook: HookCommand; input: string }> = [];
  return {
    calls,
    runCommand: async (hook: HookCommand, input: string): Promise<HookRun> => {
      calls.push({ hook, input });
      const next = results[calls.length - 1] ?? {};
      return { command: hook.command, exitCode: 0, stdout: "", stderr: "", timedOut: false, ...next };
    },
  };
}

const hooks = (...commands: string[]): HookCommand[] => commands.map((command) => ({ type: "command", command }));

test("runHooks: exit code 2 blocks and stops the remaining hooks", async () => {
  const fake = fakeRun([{ exitCode: 0, stdout: "first\n" }, { exitCode: 2, stderr: "no rm -rf\n" }, {}]);
  const outcome = await runHooks(
    hooks("a", "b", "c"),
    { tool_name: "bash" },
    { cwd: "/", runCommand: fake.runCommand }
  );
  assert.equal(outcome.blocked, true);
  assert.equal(outcome.feedback, "no rm -rf");
  assert.equal(outcome.output, "first");
  assert.equal(fake.calls.length, 2);
  assert.deepEqual(JSON.parse(fake.calls[0]!.input), { tool_name: "bash" });
});

test("runHooks: other exit codes and timeouts are failures, not blocks", async () => {
  const fake = fakeRun([
    { exitCode: 1, stderr: "oops" },
    { exitCode: null, timedOut: true },
  ]);
  const outcome = await runHooks(hooks("a", "b"), {}, { cwd: "/", runCommand: fake.runCommand });
  assert.equal(outcome.blocked, false);
  assert.equal(outcome.failures.length, 2);
});

test(
  "runHookCommand reads JSON from stdin, never from the command line, and blocks with exit 2",
  { skip: !posix },
  async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-hooks-"));
    // The tool input carries shell syntax: it must arrive as data, not run.
    const input = JSON.stringify({ tool_input: { command: "$(touch pwned)" } });
    const run = await runHookCommand(
      { type: "command", command: "cat > got.json; echo 'blocked by policy' >&2; exit 2" },
      input,
      { cwd: dir }
    );
    assert.equal(run.exitCode, 2);
    assert.equal(run.stderr.trim(), "blocked by policy");
    assert.equal(fs.readFileSync(path.join(dir, "got.json"), "utf8"), input);
    assert.equal(fs.existsSync(path.join(dir, "pwned")), false);
  }
);

test("runHookCommand hides Colmena's API keys and sets the project folder", { skip: !posix }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-hooks-"));
  const previous = process.env.COLMENA_API_KEY;
  process.env.COLMENA_API_KEY = "secret";
  try {
    const run = await runHookCommand(
      {
        type: "command",
        command: 'printf "%s|%s|%s|%s" "${COLMENA_API_KEY:-none}" "${API_KEY:-none}" "$COLMENA_PROJECT_DIR" "$EXTRA"',
      },
      "{}",
      { cwd: dir, env: { API_KEY: "also-secret", EXTRA: "ok" } }
    );
    assert.equal(run.stdout, `none|none|${dir}|ok`);
  } finally {
    if (previous === undefined) delete process.env.COLMENA_API_KEY;
    else process.env.COLMENA_API_KEY = previous;
  }
});

test("runHookCommand stops a hook that runs past its timeout, with what it started", { skip: !posix }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-hooks-"));
  const started = Date.now();
  const run = await runHookCommand(
    { type: "command", command: "(sleep 30; touch late) & sleep 30", timeout: 0.5 },
    "{}",
    { cwd: dir }
  );
  assert.equal(run.timedOut, true);
  assert.equal(run.exitCode, null);
  assert.ok(Date.now() - started < 10_000);
});

test("runHookCommand ends a hook when the turn is interrupted", { skip: !posix }, async () => {
  const controller = new AbortController();
  const running = runHookCommand({ type: "command", command: "sleep 30" }, "{}", {
    cwd: os.tmpdir(),
    signal: controller.signal,
  });
  setTimeout(() => controller.abort(), 100);
  const run = await running;
  assert.notEqual(run.exitCode, 0);
});

const hasSetsid = posix && spawnSync("sh", ["-c", "command -v setsid"]).status === 0;

test(
  "a hook that exits with 2 but leaves a program holding its output still blocks, right away",
  { skip: !posix },
  async () => {
    const started = Date.now();
    const run = await runHookCommand(
      { type: "command", command: "echo frozen >&2; (sleep 5 &); exit 2", timeout: 3 },
      "{}",
      { cwd: os.tmpdir() }
    );
    assert.equal(run.exitCode, 2);
    assert.equal(run.timedOut, false);
    assert.equal(run.stderr.trim(), "frozen");
    assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
  }
);

test(
  "a program that left the hook's process group cannot keep the hook running past its timeout",
  { skip: !hasSetsid },
  async () => {
    const started = Date.now();
    const run = await runHookCommand({ type: "command", command: "setsid sleep 30 & sleep 30", timeout: 0.5 }, "{}", {
      cwd: os.tmpdir(),
    });
    assert.equal(run.timedOut, true);
    assert.ok(Date.now() - started < 4000, `took ${Date.now() - started} ms`);
  }
);

test("an interrupted turn frees a hook whose daemon still holds the pipes", { skip: !hasSetsid }, async () => {
  const controller = new AbortController();
  const started = Date.now();
  const running = runHookCommand({ type: "command", command: "setsid sleep 30 & sleep 30" }, "{}", {
    cwd: os.tmpdir(),
    signal: controller.signal,
  });
  setTimeout(() => controller.abort(), 200);
  await running;
  assert.ok(Date.now() - started < 4000, `took ${Date.now() - started} ms`);
});

test("a command spawn refuses (a NUL byte) is a failed hook, not a crash", async () => {
  const run = await runHookCommand({ type: "command", command: "echo a\u0000b" }, "{}", { cwd: os.tmpdir() });
  assert.equal(run.exitCode, null);
  assert.ok(run.error);
});

test("matching starts from the name the executor runs: a matcher for write also catches Write", () => {
  assert.equal(hookMatchesTool("write", "Write"), true);
  assert.equal(hookMatchesTool("bash", "Bash"), true);
  assert.equal(hookMatchesTool("Edit", "Edit"), true);
});
