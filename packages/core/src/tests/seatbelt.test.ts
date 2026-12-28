import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { buildSeatbeltProfile, regexPath, type SeatbeltPolicy } from "../common/seatbelt";
import { DEFAULT_SANDBOX, buildSeatbeltLaunch, detectSandboxSupport } from "../common/sandbox";
import { handleBashTool } from "../tools/bash-handler";

const posixOnly = process.platform === "win32" ? "macOS's sandbox works with POSIX paths" : false;
const support = detectSandboxSupport();
const realSkip =
  support.available && support.kind === "seatbelt"
    ? false
    : `sandbox-exec is not usable here (${support.available ? "this system uses bubblewrap" : support.reason})`;

function tempDir(t: TestContext, prefix: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const POLICY: SeatbeltPolicy = {
  network: false,
  writable: ["/Users/ana/dev/app", "/Users/ana/.cache/colmena-sandbox/projects/x/tmp"],
  readOnly: ["/Users/ana/dev/app/.git", "/Users/ana/dev/app/.vscode"],
  readOnlyPatterns: [`^${regexPath("/Users/ana/dev/app")}/[^/]+\\.code-workspace$`],
  hidden: ["/Users/ana", "/private/tmp"],
  readable: ["/Users/ana/dev/app", "/Users/ana/.nvm"],
  neverVisible: ["/Users/ana/.ssh", "/Users/ana/.aws"],
  socketDirs: ["/Users/ana/dev/app"],
};

test("the profile denies before it allows, and denies credentials and protected names last", () => {
  const profile = buildSeatbeltProfile(POLICY);
  const at = (text: string) => {
    const index = profile.indexOf(text);
    assert.notEqual(index, -1, `missing: ${text}`);
    return index;
  };
  // Reading: the home folder hidden, the project and toolchains back, credentials hidden again.
  assert.ok(
    at('(deny file-read*\n  (subpath "/Users/ana")') < at('(allow file-read*\n  (subpath "/Users/ana/dev/app")')
  );
  assert.ok(at('(subpath "/Users/ana/.nvm")') < at('(deny file-read*\n  (subpath "/Users/ana/.ssh")'));
  // Writing: everything denied, the project allowed, .git and .vscode denied again.
  assert.ok(at("(deny file-write*)") < at('(allow file-write*\n  (subpath "/Users/ana/dev/app")'));
  assert.ok(
    at('(allow file-write*\n  (subpath "/Users/ana/dev/app")') <
      at('(deny file-write*\n  (subpath "/Users/ana/dev/app/.git")')
  );
  assert.match(profile, /\(regex "\^\/Users\/ana\/dev\/app\/\[\^\/\]\+\\\\\.code-workspace\$"\)/);
  // Other processes and the keychain are out of reach.
  assert.match(profile, /\(deny process-info\*\)/);
  assert.doesNotMatch(profile, /SecurityServer|securityd/);
  // Typing into the terminal is denied last.
  assert.ok(profile.trimEnd().endsWith("(deny file-ioctl (ioctl-command TIOCSTI)))"));
});

test("without the network only localhost is reachable; with it, Unix sockets stay limited", () => {
  const offline = buildSeatbeltProfile(POLICY);
  assert.doesNotMatch(offline, /\(allow network\*\)/);
  assert.match(offline, /\(allow network-outbound \(remote ip "localhost:\*"\)\)/);
  assert.doesNotMatch(offline, /trustd|mDNSResponder/);

  const online = buildSeatbeltProfile({ ...POLICY, network: true });
  assert.match(online, /\(allow network\*\)/);
  const allowAll = online.indexOf("(allow network*)");
  const denySockets = online.indexOf('(deny network-outbound (remote unix-socket (path-regex #"^/")))');
  assert.ok(allowAll < denySockets, "Unix sockets are denied after the network is allowed");
  assert.match(online, /mDNSResponder/);
  assert.match(online, /com\.apple\.trustd\.agent/);
  // Sockets in the project still work, after the denial.
  assert.ok(
    online.indexOf('(allow network-outbound (remote unix-socket (subpath "/Users/ana/dev/app")))') > denySockets
  );
});

test("paths with quotes or regex characters cannot break out of the profile", () => {
  const profile = buildSeatbeltProfile({ ...POLICY, writable: ['/Users/ana/a")(allow default)(x "'] });
  assert.match(profile, /\(subpath "\/Users\/ana\/a\\"\)\(allow default\)\(x \\""\)/);
  assert.equal(regexPath("/a.b/c+d(1)"), "/a\\.b/c\\+d\\(1\\)");
});

test(
  "the launch keeps the Linux rules: no secrets, private caches, credentials hidden, git protected",
  { skip: posixOnly },
  (t) => {
    const root = tempDir(t, "colmena-seatbelt-");
    const home = path.join(root, "home");
    const project = path.join(home, "dev", "app");
    fs.mkdirSync(path.join(project, ".git", "hooks"), { recursive: true });
    fs.mkdirSync(path.join(home, ".ssh"), { recursive: true });
    const options = {
      projectRoot: project,
      network: false,
      allowWrite: [],
      home,
      stateDir: path.join(root, "state"),
      pathValue: "/usr/bin:/bin",
    };
    const env = { PATH: "/usr/bin:/bin", GITHUB_TOKEN: "ghp_x", DEEPSEEK_API_KEY: "sk-x", LANG: "es_ES.UTF-8" };
    const launch = buildSeatbeltLaunch(options, env);
    assert.equal(launch.args[0], "-p");
    assert.equal(launch.env.GITHUB_TOKEN, undefined);
    assert.equal(launch.env.DEEPSEEK_API_KEY, undefined);
    assert.equal(launch.env.LANG, "es_ES.UTF-8");
    assert.ok(launch.env.TMPDIR?.startsWith(path.join(root, "state")), launch.env.TMPDIR);
    assert.ok(launch.env.npm_config_cache?.startsWith(path.join(root, "state")));
    assert.equal(launch.env.GIT_CONFIG_GLOBAL, "/dev/null", "no global git config to copy here");

    const { policy } = launch;
    assert.ok(policy.writable.includes(project));
    assert.ok(policy.hidden.includes(home));
    assert.ok(policy.readable.includes(project));
    assert.ok(policy.neverVisible.includes(path.join(home, ".ssh")));
    assert.ok(policy.readOnly.includes(path.join(project, ".git")), "without mutate-git-log, .git is read-only");
    assert.ok(policy.readOnly.includes(path.join(project, ".vscode")), "protected names cannot be created");

    const history = buildSeatbeltLaunch({ ...options, gitWrite: true }, env).policy;
    assert.ok(!history.readOnly.includes(path.join(project, ".git")));
    assert.ok(history.readOnly.includes(path.join(project, ".git", "config")));
    assert.ok(history.readOnly.includes(path.join(project, ".git", "hooks")));
    assert.ok(
      history.readOnlyPatterns.some((pattern) => pattern.endsWith("/\\.git$")),
      ".git cannot be renamed"
    );

    const readOnly = buildSeatbeltLaunch({ ...options, readOnlyProject: true }, env).policy;
    assert.ok(!readOnly.writable.includes(project), "a background agent changes nothing");
    // Denied outright, even inside a folder writable for other reasons (/var/folders, allowWrite).
    assert.ok(readOnly.readOnly.includes(project));

    const wholeHome = buildSeatbeltLaunch({ ...options, projectRoot: home }, env).policy;
    assert.ok(!wholeHome.writable.includes(home), "with the home folder as the project, it stays read-only");
    assert.ok(!wholeHome.readable.includes(home));
  }
);

async function run(project: string, command: string, sideEffects: string[], extra: Record<string, unknown> = {}) {
  return handleBashTool(
    { command, description: "test", sideEffects, ...extra },
    {
      sessionId: `seatbelt-${Math.random()}`,
      projectRoot: project,
      toolCall: { id: "1", type: "function", function: { name: "bash", arguments: "" } },
      sandbox: DEFAULT_SANDBOX,
    }
  );
}

test("in macOS's real sandbox a command writes in the project and nowhere else", { skip: realSkip }, async (t) => {
  const project = tempDir(t, "colmena-project-");
  const outside = path.join(os.homedir(), `.colmena-seatbelt-probe-${process.pid}`);
  t.after(() => fs.rmSync(outside, { force: true }));

  const inside = await run(project, "echo hola > inside.txt && cat inside.txt && node --version", ["write-in-cwd"]);
  assert.equal(inside.ok, true, String(inside.error ?? inside.output));
  assert.equal(fs.readFileSync(path.join(project, "inside.txt"), "utf8"), "hola\n");

  await run(project, `touch ${JSON.stringify(outside)}`, ["write-out-cwd"]);
  assert.equal(fs.existsSync(outside), false, "the home folder is not writable");
  const system = await run(project, "touch /etc/colmena-seatbelt-probe", ["write-out-cwd"]);
  assert.equal(system.ok, false);
  const tmp = await run(project, `touch /tmp/colmena-seatbelt-probe-${process.pid}`, ["write-out-cwd"]);
  assert.equal(tmp.ok, false, "the shared /tmp is not writable; TMPDIR is the sandbox's own");
  const ownTmp = await run(project, 'touch "$TMPDIR/x" && echo ok', ["write-in-cwd"]);
  assert.equal(ownTmp.ok, true, String(ownTmp.output));
});

test(
  "in macOS's real sandbox the home folder's files, secrets and other processes are out of reach",
  { skip: realSkip },
  async (t) => {
    const project = tempDir(t, "colmena-project-");
    const secret = path.join(os.homedir(), `.colmena-seatbelt-secret-${process.pid}`);
    fs.writeFileSync(secret, "s3cr3t");
    t.after(() => {
      fs.rmSync(secret, { force: true });
      delete process.env.COLMENA_TEST_TOKEN;
    });
    process.env.COLMENA_TEST_TOKEN = "s3cr3t-env";

    const read = await run(project, `cat ${JSON.stringify(secret)}`, ["read-out-cwd"]);
    assert.doesNotMatch(String(read.output), /s3cr3t/);
    const listing = await run(project, `ls ${JSON.stringify(os.homedir())}`, ["read-out-cwd"]);
    assert.doesNotMatch(String(listing.output), /colmena-seatbelt-secret/);
    const variables = await run(project, 'echo "token=${COLMENA_TEST_TOKEN:-none}"', ["read-in-cwd"]);
    assert.match(String(variables.output), /token=none/);
    // The parent's arguments and environment (where API keys live) cannot be read.
    const parent = await run(project, `ps -p ${process.pid} -E -o command= 2>&1 || true`, ["read-out-cwd"]);
    assert.doesNotMatch(String(parent.output), /s3cr3t-env/);
  }
);

test("in macOS's real sandbox the network is off unless declared", { skip: realSkip }, async (t) => {
  const project = tempDir(t, "colmena-project-");
  const probe = `node -e "require('net').connect(443,'1.1.1.1').on('connect',()=>{console.log('connected');process.exit(0)}).on('error',e=>{console.log('blocked '+e.code);process.exit(0)})"`;
  const offline = await run(project, probe, ["read-in-cwd"]);
  assert.match(String(offline.output), /blocked/);
  assert.doesNotMatch(String(offline.output), /^connected$/m);
  // Localhost works without the network: tests start servers there.
  const local = await run(
    project,
    `node -e "const s=require('net').createServer(c=>c.end()).listen(0,'127.0.0.1',()=>{require('net').connect(s.address().port,'127.0.0.1').on('connect',()=>{console.log('local ok');process.exit(0)}).on('error',e=>{console.log('local '+e.code);process.exit(0)})})"`,
    ["read-in-cwd"]
  );
  assert.match(String(local.output), /local ok/);
});

test("in macOS's real sandbox .git and the protected names cannot be changed", { skip: realSkip }, async (t) => {
  const project = tempDir(t, "colmena-project-");
  spawnSync("git", ["init", "-q"], { cwd: project });
  const created = await run(project, "mkdir .vscode; mkdir .claude; echo '{}' > x.code-workspace; true", [
    "write-in-cwd",
  ]);
  assert.equal(created.ok, true, String(created.output));
  for (const name of [".vscode", ".claude", "x.code-workspace"]) {
    assert.equal(fs.existsSync(path.join(project, name)), false, `${name} was not created`);
  }
  await run(project, "echo '[core]' >> .git/config; mkdir -p .git/hooks; echo x > .git/hooks/pre-commit; true", [
    "write-in-cwd",
  ]);
  assert.doesNotMatch(fs.readFileSync(path.join(project, ".git", "config"), "utf8"), /\[core\]\n\[core\]\n?$/);
  assert.equal(fs.existsSync(path.join(project, ".git", "hooks", "pre-commit")), false);
  const status = await run(project, "git status --short && echo listed", ["read-in-cwd"]);
  assert.match(String(status.output), /listed/);
  // A command that changes history may commit, but still not touch config or hooks.
  const commit = await run(
    project,
    "echo a > a.txt && git add a.txt && git -c user.name=t -c user.email=t@t commit -qm a && echo committed",
    ["write-in-cwd", "mutate-git-log"]
  );
  assert.match(String(commit.output), /committed/);
  await run(project, "echo x > .git/hooks/post-commit; true", ["write-in-cwd", "mutate-git-log"]);
  assert.equal(fs.existsSync(path.join(project, ".git", "hooks", "post-commit")), false);
});
