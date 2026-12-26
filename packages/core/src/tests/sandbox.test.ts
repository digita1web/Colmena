import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  DEFAULT_SANDBOX,
  buildSandboxArgs,
  detectSandboxSupport,
  resolveSandbox,
  sandboxFailureHint,
} from "../common/sandbox";
import { computeToolCallPermissions } from "../common/permissions";
import { handleBashTool } from "../tools/bash-handler";

function tempDir(t: TestContext, prefix: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Index of the first occurrence of `values` as consecutive arguments, or -1. */
function indexOfArgs(args: readonly string[], values: readonly string[]): number {
  for (let index = 0; index + values.length <= args.length; index += 1) {
    if (values.every((value, offset) => args[index + offset] === value)) return index;
  }
  return -1;
}

test("the sandbox is on by default; a project can turn it on but never off, nor add writable folders", () => {
  assert.deepEqual(resolveSandbox(undefined, undefined), DEFAULT_SANDBOX);
  assert.equal(resolveSandbox({ enabled: false }, undefined).enabled, false);
  assert.equal(resolveSandbox(undefined, { enabled: false }).enabled, true);
  assert.equal(resolveSandbox({ enabled: false }, { enabled: true }).enabled, true);
  assert.deepEqual(resolveSandbox(undefined, { allowWrite: ["/"] }).allowWrite, []);
  assert.deepEqual(resolveSandbox({ allowWrite: ["~/work", "relative", "/data"] }, undefined).allowWrite, [
    path.join(os.homedir(), "work"),
    "/data",
  ]);
});

test("the arguments make the system read-only, the project writable and protect git hooks and config", (t) => {
  const home = tempDir(t, "colmena-home-");
  const project = tempDir(t, "colmena-project-");
  fs.mkdirSync(path.join(project, ".git"));
  fs.writeFileSync(path.join(project, ".git", "config"), "[core]\n");
  const args = buildSandboxArgs(
    { projectRoot: project, network: false, allowWrite: [], home, tmpDir: "/tmp" },
    "/bin/bash",
    ["-c", "true"]
  );

  assert.ok(indexOfArgs(args, ["--ro-bind", "/", "/"]) >= 0);
  assert.ok(args.includes("--unshare-net"));
  assert.ok(args.includes("--unshare-pid"), "other processes, and their environment, stay out of sight");
  const projectBind = indexOfArgs(args, ["--bind-try", project, project]);
  assert.ok(projectBind >= 0);
  const gitConfig = path.join(project, ".git", "config");
  assert.ok(
    indexOfArgs(args, ["--ro-bind-try", gitConfig, gitConfig]) > projectBind,
    "read-only mounts come after the project's"
  );
  assert.ok(fs.existsSync(path.join(project, ".git", "hooks")), "the hooks folder exists so it can be protected");
  assert.deepEqual(args.slice(-3), ["/bin/bash", "-c", "true"]);
  assert.ok(indexOfArgs(args, ["--unsetenv", "SSH_AUTH_SOCK"]) >= 0);

  const withNetwork = buildSandboxArgs({ projectRoot: project, network: true, allowWrite: [], home }, "/bin/bash", []);
  assert.equal(withNetwork.includes("--unshare-net"), false);
});

test("credential folders and files are hidden, unless the project lives inside one", (t) => {
  const home = tempDir(t, "colmena-home-");
  fs.mkdirSync(path.join(home, ".ssh"));
  fs.mkdirSync(path.join(home, ".colmena"));
  fs.writeFileSync(path.join(home, ".netrc"), "machine x password y\n");
  const project = tempDir(t, "colmena-project-");
  const args = buildSandboxArgs({ projectRoot: project, network: false, allowWrite: [], home }, "/bin/bash", []);
  assert.ok(indexOfArgs(args, ["--tmpfs", path.join(home, ".ssh")]) >= 0);
  assert.ok(indexOfArgs(args, ["--tmpfs", path.join(home, ".colmena")]) >= 0);
  assert.ok(indexOfArgs(args, ["--ro-bind", "/dev/null", path.join(home, ".netrc")]) >= 0);
  assert.equal(args.includes(path.join(home, ".aws")), false, "missing folders are skipped");

  const inside = path.join(home, ".colmena", "work");
  fs.mkdirSync(inside);
  const nested = buildSandboxArgs({ projectRoot: inside, network: false, allowWrite: [], home }, "/bin/bash", []);
  assert.equal(indexOfArgs(nested, ["--tmpfs", path.join(home, ".colmena")]), -1);
  assert.ok(indexOfArgs(nested, ["--tmpfs", path.join(home, ".ssh")]) >= 0);
});

test("the failure hint tells the model how to ask for the network or to leave the sandbox", () => {
  assert.match(sandboxFailureHint(false), /network is off because sideEffects did not include "network"/);
  assert.doesNotMatch(sandboxFailureHint(true), /network is off/);
  assert.match(sandboxFailureHint(true), /"sandbox": false, which asks the user first/);
});

test('a command that asks to leave the sandbox ("sandbox": false) always needs approval', () => {
  const call = (args: Record<string, unknown>) => ({
    id: "c1",
    type: "function",
    function: { name: "bash", arguments: JSON.stringify({ command: "git push", sideEffects: ["network"], ...args }) },
  });
  const settings = { allow: [], deny: [], ask: [], defaultMode: "allowAll" as const, addWorkingDirs: [] };
  const plan = (args: Record<string, unknown>, sandboxActive: boolean) =>
    computeToolCallPermissions({ sessionId: "s", projectRoot: "/p", toolCalls: [call(args)], settings, sandboxActive })
      .permissions[0].permission;
  assert.equal(plan({ sandbox: false }, true), "ask");
  assert.equal(plan({}, true), "allow");
  assert.equal(plan({ sandbox: false }, false), "allow", "without a sandbox there is nothing to leave");
});

const support = detectSandboxSupport();
const skip = support.available ? false : `bubblewrap is not usable here (${support.available ? "" : support.reason})`;

async function run(project: string, command: string, sideEffects: string[], extra: Record<string, unknown> = {}) {
  return handleBashTool(
    { command, description: "test", sideEffects, ...extra },
    {
      sessionId: `sandbox-${Math.random()}`,
      projectRoot: project,
      toolCall: { id: "1", type: "function", function: { name: "bash", arguments: "" } },
      sandbox: DEFAULT_SANDBOX,
    }
  );
}

test("in the real sandbox a command writes inside the project but not outside it", { skip }, async (t) => {
  const project = tempDir(t, "colmena-project-");
  const outside = path.join(os.homedir(), `.colmena-sandbox-probe-${process.pid}`);
  t.after(() => fs.rmSync(outside, { force: true }));

  const inside = await run(project, "echo hola > inside.txt && cat inside.txt", ["write-in-cwd"]);
  assert.equal(inside.ok, true, String(inside.error ?? inside.output));
  assert.equal(fs.readFileSync(path.join(project, "inside.txt"), "utf8"), "hola\n");

  const blocked = await run(project, `touch ${JSON.stringify(outside)}`, ["write-out-cwd"]);
  assert.equal(blocked.ok, false);
  assert.equal(fs.existsSync(outside), false);
  assert.match(String(blocked.output), /ran in the sandbox/);
});

test("in the real sandbox the network is off unless declared, and Colmena's keys are hidden", { skip }, async (t) => {
  const project = tempDir(t, "colmena-project-");
  const probe = `node -e "require('net').connect(53,'1.1.1.1').on('connect',()=>{console.log('connected');process.exit(0)}).on('error',e=>{console.log(e.code);process.exit(3)})"`;
  const offline = await run(project, probe, []);
  assert.equal(offline.ok, false);
  assert.match(String(offline.output), /ENETUNREACH|EAI_AGAIN|ECONNREFUSED/);
  assert.match(String(offline.output), /network is off/);

  const colmenaDir = path.join(os.homedir(), ".colmena");
  if (fs.existsSync(colmenaDir) && fs.readdirSync(colmenaDir).length > 0) {
    const listing = await run(project, `ls -A ${JSON.stringify(colmenaDir)} | wc -l`, ["read-out-cwd"]);
    assert.equal(String(listing.output).trim().split("\n")[0], "0");
  }

  const escaped = await run(project, "echo fuera", [], { sandbox: false });
  assert.equal(escaped.ok, true);
});
