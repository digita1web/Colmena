/**
 * Sandbox for the agent's shell commands. On Linux each command runs inside bubblewrap (bwrap).
 *
 * The point is a prompt-injected agent: a README, a web page or a tool result that tells it to read
 * a key and send it somewhere, or to plant something that runs later outside the sandbox. So:
 *
 * - The system is read-only. The home folder is empty except for what tools need to run, read-only:
 *   the toolchains on PATH, shell and git configuration. Keys, tokens, browser profiles, shell
 *   history and every other file there stay out of sight, whether or not anyone thought to list them.
 * - The command writes only to the project, a private /tmp and package caches of its own. Those
 *   caches are not the user's: nothing written there is ever run by the user's tools outside.
 * - Variables that look like secrets are removed; other processes, the SSH agent, the keyring, the
 *   desktop session and the Docker socket are out of reach; the network is cut unless declared.
 * - .git stays read-only unless the command declares it changes Git history, and even then its
 *   config and hooks do not change. Editor and tool folders that run code when a folder opens
 *   cannot be changed, and any created by a command are removed after it (see inspectAfterCommand).
 *
 * Only the user can turn the sandbox off or widen it: a project's settings could otherwise switch
 * off the protection meant to contain that same project.
 */
import { spawnSync } from "child_process";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";

export type SandboxConfig = {
  enabled?: boolean;
  /** Extra folders commands may write to. Read from user settings only. */
  allowWrite?: string[];
  /** Extra files or folders in the home folder commands may read, such as ~/.npmrc. User settings only. */
  allowRead?: string[];
};

export type ResolvedSandbox = { enabled: boolean; allowWrite: string[]; allowRead?: string[] };

export const DEFAULT_SANDBOX: ResolvedSandbox = { enabled: true, allowWrite: [], allowRead: [] };

function paths(value: unknown): string[] | undefined {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.trim() !== "")
    : undefined;
}

function pick(config: unknown): SandboxConfig {
  if (!config || typeof config !== "object" || Array.isArray(config)) return {};
  const record = config as Record<string, unknown>;
  return {
    enabled: typeof record.enabled === "boolean" ? record.enabled : undefined,
    allowWrite: paths(record.allowWrite),
    allowRead: paths(record.allowRead),
  };
}

function absolutePaths(list: readonly string[] | undefined): string[] {
  return (list ?? [])
    .map((dir) => (dir.startsWith("~/") ? path.join(os.homedir(), dir.slice(2)) : dir))
    .filter((dir) => path.isAbsolute(dir));
}

/** A project may turn the sandbox on, never off, and cannot widen it. */
export function resolveSandbox(userConfig: unknown, projectConfig: unknown): ResolvedSandbox {
  const user = pick(userConfig);
  const project = pick(projectConfig);
  const enabled = (user.enabled ?? DEFAULT_SANDBOX.enabled) || project.enabled === true;
  return { enabled, allowWrite: absolutePaths(user.allowWrite), allowRead: absolutePaths(user.allowRead) };
}

export type SandboxSupport = { available: true; command: string } | { available: false; reason: string };

let cachedSupport: SandboxSupport | null = null;

/** Whether bubblewrap is installed and allowed to create namespaces here. Probed once per process. */
export function detectSandboxSupport(): SandboxSupport {
  if (cachedSupport) return cachedSupport;
  if (process.platform !== "linux") {
    cachedSupport = { available: false, reason: "platform" };
    return cachedSupport;
  }
  const probe = spawnSync(
    "bwrap",
    ["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--unshare-pid", "--unshare-net", "--", "true"],
    { stdio: "ignore", timeout: 10_000 }
  );
  if (probe.error && (probe.error as NodeJS.ErrnoException).code === "ENOENT") {
    cachedSupport = { available: false, reason: "missing" };
  } else if (probe.status !== 0) {
    // Installed but refused, usually because the system forbids unprivileged user namespaces.
    cachedSupport = { available: false, reason: "blocked" };
  } else {
    cachedSupport = { available: true, command: "bwrap" };
  }
  return cachedSupport;
}

/** Tests replace the probe result. */
export function setSandboxSupportForTests(support: SandboxSupport | null): void {
  cachedSupport = support;
}

/** Shell and git configuration, read-only: commands source the rc file, and git needs the user's name. */
const HOME_CONFIG_FILES = [
  ".bashrc",
  ".bash_profile",
  ".bash_aliases",
  ".profile",
  ".zshrc",
  ".zshenv",
  ".inputrc",
  ".gitconfig",
  ".gitignore_global",
  ".config/git/config",
  ".config/git/ignore",
  ".config/git/attributes",
  ".editorconfig",
];

/** Toolchain folders shell rc files and version managers expect, read-only. Credentials are never among them. */
const HOME_TOOLCHAINS = [
  ".nvm",
  ".volta",
  ".fnm",
  ".local/share/fnm",
  ".bun/bin",
  ".deno",
  ".cargo/bin",
  ".cargo/env",
  ".rustup",
  "go/bin",
  ".local/bin",
  ".local/lib",
  ".pyenv",
  ".rbenv",
  ".asdf",
  ".local/share/mise",
  ".sdkman",
  ".npm-global",
  ".yarn/bin",
  ".config/yarn/global",
  ".local/share/pnpm",
  ".dotnet",
  ".jdks",
  ".elan",
  ".ghcup",
  ".nix-profile",
  ".local/pipx",
  ".oh-my-zsh",
];

/** Never made visible, even when a PATH entry points inside them. */
const HOME_NEVER_VISIBLE = [
  ".ssh",
  ".gnupg",
  ".aws",
  ".azure",
  ".kube",
  ".docker",
  ".config/gh",
  ".config/hub",
  ".config/gcloud",
  ".local/share/keyrings",
  ".password-store",
  ".colmena",
  ".deepcode",
  ".claude",
  ".mozilla",
  ".cargo/credentials",
  ".cargo/credentials.toml",
];

/**
 * Package caches, each a folder of the sandbox's own mounted where the tool expects its cache.
 * Downloads are kept between commands, and nothing in them is ever run by the user's own tools.
 */
const SANDBOX_CACHES: Array<[name: string, homeRelative: string]> = [
  ["cache", ".cache"],
  ["npm", ".npm"],
  ["cargo-registry", ".cargo/registry"],
  ["cargo-git", ".cargo/git"],
  ["go-mod", "go/pkg/mod"],
  ["gradle", ".gradle"],
  ["m2", ".m2"],
  ["bun-cache", ".bun/install/cache"],
  ["pnpm-store", ".local/share/pnpm/store"],
  ["yarn-berry", ".yarn/berry"],
];

/** Sockets that hand out more than the sandbox allows: Docker and friends are root on the host. */
const HOST_SOCKETS = [
  "/var/run/docker.sock",
  "/run/docker.sock",
  "/run/containerd/containerd.sock",
  "/run/podman/podman.sock",
  "/var/run/libvirt/libvirt-sock",
  "/run/snapd.socket",
  "/run/snapd-snap.socket",
];

/** Project paths that run code when a folder opens or when git or a tool runs there. */
export const PROTECTED_PROJECT_PATHS = [
  ".colmena",
  ".deepcode",
  ".vscode",
  ".idea",
  ".claude",
  ".cursor",
  ".zed",
  ".devcontainer",
  ".husky",
  ".envrc",
  ".nvim.lua",
  ".exrc",
];

/** Variables passed to commands whose names look like credentials, removed in the sandbox. */
const SECRET_VARIABLE =
  /(TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|CREDENTIAL|COOKIE|SESSION|AUTH)/i;
const SECRET_PREFIX =
  /^(AWS_|AZURE_|GOOGLE_|GCLOUD_|GH_|GITHUB_|GITLAB_|NPM_|CLAUDE_CODE_|ANTHROPIC_|OPENAI_|DEEPSEEK_|VSCODE_IPC|GNOME_KEYRING|KDE_|SSH_|GPG_|DBUS_)/;
const ALWAYS_UNSET = ["DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "XDG_RUNTIME_DIR"];

export function secretVariableNames(names: Iterable<string>): string[] {
  return [...names].filter((name) => SECRET_VARIABLE.test(name) || SECRET_PREFIX.test(name));
}

function exists(target: string): fs.Stats | null {
  try {
    return fs.statSync(target);
  } catch {
    return null;
  }
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function realOrSelf(target: string): string {
  try {
    return fs.realpathSync(target);
  } catch {
    return path.resolve(target);
  }
}

export type SandboxCommand = {
  projectRoot: string;
  /** Run with network access: the command declared it (or its effects are unknown). */
  network: boolean;
  /** The command declared it changes Git history, so .git is writable (except config and hooks). */
  gitWrite?: boolean;
  allowWrite: readonly string[];
  allowRead?: readonly string[];
  /** Names of the variables the command would get; those that look like secrets are removed. */
  envNames?: Iterable<string>;
  home?: string;
  /** Where the sandbox's own caches and private /tmp folders live on the host. */
  stateDir?: string;
  pathValue?: string;
};

/** Folder holding the sandbox's caches and private /tmp folders on the host. */
export function defaultStateDir(home: string = os.homedir()): string {
  return path.join(home, ".cache", "colmena-sandbox");
}

/**
 * Read-only roots for the PATH entries inside the home folder, so the toolchains the user runs keep
 * working: the top folder under home (~/.nvm for ~/.nvm/versions/node/v22/bin), or the entry itself
 * under folders that also hold other things (~/.local, ~/.config, ~/.cargo).
 */
function pathToolchainRoots(home: string, pathValue: string): string[] {
  const roots = new Set<string>();
  for (const entry of pathValue.split(path.delimiter)) {
    if (!entry || !path.isAbsolute(entry)) continue;
    const resolved = path.resolve(entry);
    if (!isInside(home, resolved) || resolved === home) continue;
    const parts = path.relative(home, resolved).split(path.sep);
    // A hidden toolchain folder (~/.nvm, ~/.pyenv) comes back whole, since its bin needs its lib.
    // Anything else (~/bin, ~/dev/tools/bin, ~/.local/bin) only as the entry itself, so a PATH entry
    // inside a folder of projects does not expose the rest of it.
    const shared = [".local", ".config", ".cargo"].includes(parts[0]);
    const root = parts[0].startsWith(".") && !shared && parts.length > 1 ? path.join(home, parts[0]) : resolved;
    if (shared && parts.length < 2) continue;
    roots.add(root);
  }
  return [...roots];
}

function neverVisible(home: string, target: string): boolean {
  return HOME_NEVER_VISIBLE.some((relative) => isInside(path.join(home, relative), target));
}

/** core.hooksPath from the repository config when it points inside the project (husky and similar). */
function projectHooksPath(projectRoot: string): string | null {
  let config: string;
  try {
    config = fs.readFileSync(path.join(projectRoot, ".git", "config"), "utf8");
  } catch {
    return null;
  }
  const match = /^\s*hooksPath\s*=\s*(.+?)\s*$/im.exec(config);
  if (!match) return null;
  const hooks = path.resolve(projectRoot, match[1].replace(/^"(.*)"$/, "$1"));
  return isInside(projectRoot, hooks) ? hooks : null;
}

/** bwrap arguments that run `shellPath shellArgs` in the sandbox. Mount order matters: later mounts cover earlier ones. */
export function buildSandboxArgs(options: SandboxCommand, shellPath: string, shellArgs: readonly string[]): string[] {
  const home = path.resolve(options.home ?? os.homedir());
  const project = path.resolve(options.projectRoot);
  const stateDir = options.stateDir ?? defaultStateDir(home);
  const args = [
    "--die-with-parent",
    "--new-session",
    "--unshare-pid",
    "--ro-bind",
    "/",
    "/",
    "--dev",
    "/dev",
    "--proc",
    "/proc",
  ];
  if (!options.network) args.push("--unshare-net");

  // The home folder starts empty; what tools need comes back read-only.
  const projectCoversHome = isInside(project, home);
  args.push("--tmpfs", home);
  const readable = new Set<string>([
    ...HOME_CONFIG_FILES.map((relative) => path.join(home, relative)),
    ...HOME_TOOLCHAINS.map((relative) => path.join(home, relative)),
    ...pathToolchainRoots(home, options.pathValue ?? process.env.PATH ?? ""),
  ]);
  const readOnlyRoots: string[] = [];
  for (const target of readable) {
    if (neverVisible(home, target) || !exists(target)) continue;
    args.push("--ro-bind", target, target);
    readOnlyRoots.push(target);
  }
  // What the user chose to show (an ~/.npmrc for a private registry), read-only.
  for (const target of options.allowRead ?? []) {
    if (exists(target)) args.push("--ro-bind", target, target);
  }

  // Caches of the sandbox's own, mounted where tools expect them. A cache inside a read-only
  // toolchain folder can only be mounted where that folder already has the directory.
  for (const [name, relative] of SANDBOX_CACHES) {
    const target = path.join(home, relative);
    const insideReadOnly = readOnlyRoots.some((root) => isInside(root, target) && root !== target);
    if (insideReadOnly && !exists(target)) continue;
    const source = path.join(stateDir, name);
    fs.mkdirSync(source, { recursive: true, mode: 0o700 });
    args.push("--bind", source, target);
  }

  seedCorepack(home, stateDir);

  // A private /tmp per project, kept between commands: host programs' files and sockets stay out.
  const tmp = path.join(stateDir, "tmp", crypto.createHash("sha256").update(project).digest("hex").slice(0, 16));
  fs.mkdirSync(tmp, { recursive: true, mode: 0o700 });
  args.push("--bind", tmp, "/tmp", "--setenv", "TMPDIR", "/tmp");

  // The user's runtime folder holds the keyring, the session bus and the Wayland socket.
  const runtimeDir = process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.() ?? ""}`;
  if (runtimeDir && exists(runtimeDir)?.isDirectory()) args.push("--tmpfs", runtimeDir);
  for (const socket of HOST_SOCKETS) if (exists(socket)) args.push("--ro-bind", "/dev/null", socket);

  // The project, writable. When the "project" is the home folder (or above it), it stays read-only:
  // otherwise shell rc files, autostart entries and every hidden file would be writable.
  if (!projectCoversHome) args.push("--bind", project, project);
  for (const dir of options.allowWrite) if (exists(dir)) args.push("--bind", dir, dir);

  protectGit(args, project, options.gitWrite === true);
  for (const relative of PROTECTED_PROJECT_PATHS) {
    const target = path.join(project, relative);
    if (exists(target)) args.push("--ro-bind", target, target);
  }
  for (const entry of safeReaddir(project)) {
    if (entry.endsWith(".code-workspace")) args.push("--ro-bind", path.join(project, entry), path.join(project, entry));
  }

  const unset = new Set([...ALWAYS_UNSET, ...secretVariableNames(options.envNames ?? Object.keys(process.env))]);
  for (const variable of unset) args.push("--unsetenv", variable);
  args.push("--", shellPath, ...shellArgs);
  return args;
}

/**
 * pnpm and yarn usually run through corepack, which keeps the package managers it downloaded in
 * ~/.cache/node/corepack. The sandbox has a cache of its own, so the user's is copied into it once:
 * pnpm works without the network, and whatever a command changes in the copy never reaches the
 * user's corepack, which runs those files outside the sandbox.
 */
function seedCorepack(home: string, stateDir: string): void {
  const source = path.join(home, ".cache", "node", "corepack");
  const target = path.join(stateDir, "cache", "node", "corepack");
  if (exists(target) || !exists(source)?.isDirectory()) return;
  try {
    fs.cpSync(source, target, { recursive: true, dereference: false });
  } catch {
    // Without the copy, corepack downloads the package manager when the command has the network.
  }
}

/**
 * .git read-only, or, for a command that declared it changes Git history, writable except what
 * makes git run programs: config, hooks and a hooks folder inside the project. Mounting .git onto
 * itself also makes it a mount point, so it cannot be renamed and replaced by a planted copy.
 */
function protectGit(args: string[], project: string, gitWrite: boolean): void {
  const gitPath = path.join(project, ".git");
  const stats = exists(gitPath);
  if (!stats) return;
  if (stats.isFile() || !gitWrite) {
    // A .git file (a linked worktree) points at the real repository; it must not be redirected.
    args.push("--ro-bind", gitPath, gitPath);
    const hooks = projectHooksPath(project);
    if (hooks && exists(hooks)) args.push("--ro-bind", hooks, hooks);
    return;
  }
  const hooksDir = path.join(gitPath, "hooks");
  if (!exists(hooksDir)) {
    try {
      fs.mkdirSync(hooksDir);
    } catch {
      // Without a hooks folder to protect, the check after the command still looks for changes.
    }
  }
  args.push("--bind", gitPath, gitPath);
  for (const name of ["config", "hooks", "config.worktree", "info"]) {
    const target = path.join(gitPath, name);
    if (exists(target)) args.push("--ro-bind", target, target);
  }
  const hooks = projectHooksPath(project);
  if (hooks && exists(hooks)) args.push("--ro-bind", hooks, hooks);
}

function safeReaddir(dir: string): string[] {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

/** What inspectAfterCommand compares against: the state of the paths a command must not create. */
export type ProjectSnapshot = { existing: Set<string>; gitInode: number | null; repositories: Set<string> };

const SCAN_SKIP = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "out",
  "target",
  "vendor",
  ".venv",
  "venv",
  "__pycache__",
]);
const SCAN_MAX_DEPTH = 4;
const SCAN_MAX_ENTRIES = 20_000;

/** Git repositories inside the project other than its own: a nested one runs its own config. */
function nestedRepositories(project: string): Set<string> {
  const found = new Set<string>();
  let visited = 0;
  const walk = (dir: string, depth: number) => {
    if (depth > SCAN_MAX_DEPTH || visited > SCAN_MAX_ENTRIES) return;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      visited += 1;
      if (entry.name === ".git" && dir !== project) found.add(path.relative(project, dir));
      if (entry.isDirectory() && !SCAN_SKIP.has(entry.name) && !entry.isSymbolicLink())
        walk(path.join(dir, entry.name), depth + 1);
    }
  };
  walk(project, 0);
  return found;
}

export function snapshotProject(projectRoot: string): ProjectSnapshot {
  const project = path.resolve(projectRoot);
  const existing = new Set<string>();
  for (const relative of [...PROTECTED_PROJECT_PATHS, ".git/commondir", ".git/config.worktree"]) {
    if (fs.existsSync(path.join(project, relative))) existing.add(relative);
  }
  return {
    existing,
    gitInode: exists(path.join(project, ".git"))?.ino ?? null,
    repositories: nestedRepositories(project),
  };
}

/**
 * After a sandboxed command: removes protected paths it created (a .vscode task that runs on
 * folder open, a .git/commondir that points git at another config) and reports repositories it
 * initialized inside the project. Returns notes for the model, empty when nothing changed.
 * Written for the model, so they stay in English.
 */
export function inspectAfterCommand(projectRoot: string, before: ProjectSnapshot): string[] {
  const project = path.resolve(projectRoot);
  const notes: string[] = [];
  const removed: string[] = [];
  for (const relative of [...PROTECTED_PROJECT_PATHS, ".git/commondir", ".git/config.worktree"]) {
    const target = path.join(project, relative);
    if (before.existing.has(relative) || !fs.existsSync(target)) continue;
    try {
      fs.rmSync(target, { recursive: true, force: true });
      removed.push(relative);
    } catch {
      notes.push(`[colmena] ${relative} was created by this command and could not be removed; tell the user.`);
    }
  }
  if (removed.length > 0) {
    notes.push(
      `[colmena] Removed ${removed.join(", ")}: sandboxed commands may not create these, because they can run programs outside the sandbox. If the user asked for one, create it with the write tool instead.`
    );
  }
  const inode = exists(path.join(project, ".git"))?.ino ?? null;
  if (before.gitInode !== null && inode !== before.gitInode) {
    notes.push(
      "[colmena] The project's .git was replaced during this command. Tell the user to check it before running git."
    );
  }
  const added = [...nestedRepositories(project)].filter((repository) => !before.repositories.has(repository));
  if (added.length > 0) {
    notes.push(
      `[colmena] This command created Git repositories inside the project (${added.slice(0, 5).join(", ")}). Their config can run programs when the user runs git there; tell the user so they can check it.`
    );
  }
  return notes;
}

/** Added to a failed sandboxed command's output. Written for the model, so it stays in English. */
export function sandboxFailureHint(network: boolean): string {
  return [
    "[colmena] This command ran in the sandbox: it can write only inside the project, a private /tmp and package caches of its own; ",
    "the home folder shows only toolchains and shell and git settings, read-only, so keys and tokens are not there",
    network ? "." : ', and the network is off because sideEffects did not include "network".',
    ' If it failed for one of these reasons, run it again with "network" in sideEffects (or "mutate-git-log" to change Git history), or, only if it truly needs files',
    ' outside the sandbox (for example git push with SSH keys), with "sandbox": false, which asks the user first.',
  ].join("");
}

/** Hidden home credentials, for tests and the doctor: every one of these must stay out of sight. */
export function credentialPaths(home: string): string[] {
  return [
    ".ssh",
    ".gnupg",
    ".aws",
    ".config/gh",
    ".colmena",
    ".claude",
    ".mozilla",
    ".netrc",
    ".git-credentials",
    ".npmrc",
    ".bash_history",
  ].map((relative) => path.join(home, relative));
}

/** For tests: the real path of the home folder as the sandbox uses it. */
export function sandboxHome(home: string = os.homedir()): string {
  return realOrSelf(home);
}
