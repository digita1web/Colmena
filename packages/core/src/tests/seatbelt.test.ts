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

test("the user's skill folders are readable after the credentials are hidden, and never writable", () => {
  const profile = buildSeatbeltProfile({
    ...POLICY,
    neverVisible: [...POLICY.neverVisible, "/Users/ana/.claude"],
    skillFolders: ["/Users/ana/.claude/skills"],
  });
  const deny = profile.indexOf('(deny file-read*\n  (subpath "/Users/ana/.ssh"');
  const allow = profile.indexOf('(allow file-read*\n  (subpath "/Users/ana/.claude/skills")');
  assert.ok(deny !== -1 && allow > deny, "the skills rule comes after the one that hides ~/.claude");
  assert.equal(profile.includes('(allow file-write*\n  (subpath "/Users/ana/.claude/skills")'), false);
});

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

test("without the network nothing is reachable, localhost only when the user allows it; with it, Unix sockets stay limited", () => {
  const offline = buildSeatbeltProfile(POLICY);
  assert.doesNotMatch(offline, /\(allow network\*\)/);
  assert.doesNotMatch(offline, /localhost/, "localhost reaches the user's own services: off by default");
  assert.doesNotMatch(offline, /trustd|mDNSResponder/);
  const local = buildSeatbeltProfile({ ...POLICY, allowLocalhost: true });
  assert.match(local, /\(allow network-outbound \(remote ip "localhost:\*"\)\)/);
  assert.match(local, /\(allow network-bind \(local ip "\*:\*"\)\)/);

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

test("names at any depth except in node_modules, and pinned folders, become rules", () => {
  const profile = buildSeatbeltProfile({
    ...POLICY,
    readOnlyUnless: [{ pattern: "^/p/(.+/)?\\.vscode(/|$)", except: "^/p/(.+/)?node_modules/" }],
    pinnedFolders: ["/p/cfg"],
  });
  assert.match(
    profile,
    /\(require-all \(regex "\^\/p\/\(\.\+\/\)\?\\\\\.vscode\(\/\|\$\)"\) \(require-not \(regex "\^\/p\/\(\.\+\/\)\?node_modules\/"\)\)\)/
  );
  assert.match(
    profile,
    /\(deny file-write-unlink\n {2}\(require-all \(vnode-type DIRECTORY\) \(literal "\/p\/cfg"\)\)\n\)/
  );
  // The unlink denial comes after the write rules, so no allow above reopens it.
  assert.ok(profile.indexOf("(deny file-write-unlink") > profile.indexOf("(deny file-write*)"));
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
    assert.ok(
      !history.readOnlyPatterns.some((pattern) => new RegExp(pattern).test(path.join(project, ".git/objects/ab/cd"))),
      "with mutate-git-log, objects and refs are writable"
    );
    assert.ok(history.readOnly.includes(path.join(project, ".git", "config")));
    assert.ok(history.readOnly.includes(path.join(project, ".git", "hooks")));
    assert.ok(
      history.readOnlyPatterns.some((pattern) => pattern.endsWith("/\\.git$")),
      ".git cannot be renamed"
    );

    // Protected names at any depth and in any case are read-only, except inside node_modules.
    const names = policy.readOnlyUnless![0]!;
    const covered = (relative: string) =>
      new RegExp(names.pattern).test(path.join(project, relative)) &&
      !new RegExp(names.except).test(path.join(project, relative));
    assert.ok(covered(".vscode/settings.json"));
    assert.ok(covered("packages/app/.idea"));
    assert.ok(covered("a/b/.envrc"));
    assert.ok(!covered("node_modules/pkg/.vscode/x.json"), "packages keep their own");
    assert.ok(!covered("src/vscode.ts"));
    // A node_modules inside a protected folder is no way around it (review round).
    const denied = (relative: string) =>
      covered(relative) ||
      policy.readOnlyPatterns.some((pattern) => new RegExp(pattern).test(path.join(project, relative)));
    assert.ok(denied("pkg/.vscode/node_modules/tasks.json"));
    assert.ok(denied(".idea/node_modules"));
    assert.ok(!denied("node_modules/pkg/index.js"));
    // Every .git entry, and the hooks, config and info of any repository or submodule.
    const git = (relative: string) =>
      policy.readOnlyPatterns.some((pattern) => new RegExp(pattern).test(path.join(project, relative)));
    for (const relative of [
      ".git",
      "sub/.git",
      "sub/.git/hooks/pre-commit",
      "a/b/.git/config",
      ".git/modules/m/config",
      ".git/modules/m/hooks/x",
      ".git/commondir",
      "sub/.git/worktrees/w/commondir",
      "sub/.git/worktrees/w/config.worktree",
    ])
      assert.ok(git(relative), relative);
    assert.ok(!git(".git/objects/ab/cd") || policy.readOnly.includes(path.join(project, ".git")));
    assert.ok(!git("src/.github/workflows/ci.yml"));

    const readOnly = buildSeatbeltLaunch({ ...options, readOnlyProject: true }, env).policy;
    assert.ok(!readOnly.writable.includes(project), "a background agent changes nothing");
    // Denied outright, even inside a folder writable for other reasons (/var/folders, allowWrite).
    assert.ok(readOnly.readOnly.includes(project));

    const wholeHome = buildSeatbeltLaunch({ ...options, projectRoot: home }, env).policy;
    assert.ok(!wholeHome.writable.includes(home), "with the home folder as the project, it stays read-only");
    assert.ok(!wholeHome.readable.includes(home));
  }
);

async function run(
  project: string,
  command: string,
  sideEffects: string[],
  extra: Record<string, unknown> = {},
  sandbox = DEFAULT_SANDBOX
) {
  return handleBashTool(
    { command, description: "test", sideEffects, ...extra },
    {
      sessionId: `seatbelt-${Math.random()}`,
      projectRoot: project,
      toolCall: { id: "1", type: "function", function: { name: "bash", arguments: "" } },
      sandbox,
    }
  );
}

test(
  "the folders holding a file the git config includes are pinned, so a rename cannot move it out",
  { skip: posixOnly },
  (t) => {
    const root = tempDir(t, "colmena-seatbelt-pin-");
    const project = path.join(root, "app");
    fs.mkdirSync(path.join(project, "cfg", "git"), { recursive: true });
    spawnSync("git", ["init", "-q"], { cwd: project });
    spawnSync("git", ["config", "include.path", "../cfg/git/extra"], { cwd: project });
    fs.writeFileSync(path.join(project, "cfg", "git", "extra"), "");
    const policy = buildSeatbeltLaunch(
      {
        projectRoot: project,
        network: false,
        allowWrite: [],
        home: path.join(root, "home"),
        stateDir: path.join(root, "state"),
      },
      { PATH: process.env.PATH }
    ).policy;
    assert.ok(policy.readOnly.includes(path.join(project, "cfg", "git", "extra")));
    assert.ok(policy.pinnedFolders?.includes(path.join(project, "cfg")));
    assert.ok(policy.pinnedFolders?.includes(path.join(project, "cfg", "git")));
    assert.ok(!policy.pinnedFolders?.includes(project), "the project itself is not writable anyway");
  }
);

test(
  "a file the git config includes that does not exist yet is created, so its folders can be pinned",
  { skip: posixOnly },
  (t) => {
    const root = tempDir(t, "colmena-seatbelt-missing-");
    const project = path.join(root, "app");
    fs.mkdirSync(project, { recursive: true });
    spawnSync("git", ["init", "-q"], { cwd: project });
    spawnSync("git", ["config", "include.path", "../later/git/extra"], { cwd: project });
    const policy = buildSeatbeltLaunch(
      {
        projectRoot: project,
        network: false,
        allowWrite: [],
        home: path.join(root, "home"),
        stateDir: path.join(root, "state"),
      },
      { PATH: process.env.PATH }
    ).policy;
    assert.equal(fs.readFileSync(path.join(project, "later", "git", "extra"), "utf8"), "");
    assert.ok(policy.readOnly.includes(path.join(project, "later", "git", "extra")));
    assert.ok(policy.pinnedFolders?.includes(path.join(project, "later")));
  }
);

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
  // Localhost is off too, unless the user allows it (sandbox.allowLocalhost).
  const server = `node -e "const s=require('net').createServer(c=>c.end()).on('error',e=>{console.log('local '+e.code);process.exit(0)}).listen(0,'127.0.0.1',()=>{require('net').connect(s.address().port,'127.0.0.1').on('connect',()=>{console.log('local ok');process.exit(0)}).on('error',e=>{console.log('local '+e.code);process.exit(0)})})"`;
  const closed = await run(project, server, ["read-in-cwd"]);
  assert.doesNotMatch(String(closed.output), /local ok/);
  const allowed = await run(project, server, ["read-in-cwd"], {}, { ...DEFAULT_SANDBOX, allowLocalhost: true });
  assert.match(String(allowed.output), /local ok/);
});

test(
  "in macOS's real sandbox protected names in subfolders and in any case, nested repositories and renames are covered",
  { skip: realSkip },
  async (t) => {
    const project = tempDir(t, "colmena-project-");
    fs.mkdirSync(path.join(project, "sub"));
    spawnSync("git", ["init", "-q"], { cwd: path.join(project, "sub") });
    fs.mkdirSync(path.join(project, "node_modules", "pkg"), { recursive: true });
    await run(project, "mkdir -p packages/app/.VSCODE; mkdir -p a/.Idea; mkdir node_modules/pkg/.vscode; true", [
      "write-in-cwd",
    ]);
    assert.equal(fs.existsSync(path.join(project, "packages", "app", ".VSCODE")), false, "any depth, any case");
    assert.equal(fs.existsSync(path.join(project, "a", ".Idea")), false);
    assert.ok(fs.existsSync(path.join(project, "node_modules", "pkg", ".vscode")), "packages keep their own");

    // Renaming the folder that holds a repository does not free its hooks.
    await run(
      project,
      "mv sub sub2; mkdir -p sub2/.git/hooks sub/.git/hooks; echo x > sub2/.git/hooks/pre-commit; echo x > sub/.git/hooks/pre-commit; true",
      ["write-in-cwd"]
    );
    assert.equal(fs.existsSync(path.join(project, "sub2", ".git", "hooks", "pre-commit")), false);
    assert.equal(fs.existsSync(path.join(project, "sub", ".git", "hooks", "pre-commit")), false);

    // A new repository cannot be created inside the project (it needs "sandbox": false).
    await run(project, "git init -q newrepo; true", ["write-in-cwd"]);
    assert.equal(fs.existsSync(path.join(project, "newrepo", ".git", "config")), false);
    const pointer = await run(
      project,
      "echo 'gitdir: /tmp/x' > fake/.git 2>/dev/null; mkdir -p fake && echo 'gitdir: /tmp/x' > fake/.git; true",
      ["write-in-cwd"]
    );
    assert.equal(fs.existsSync(path.join(project, "fake", ".git")), false, String(pointer.output));
  }
);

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
