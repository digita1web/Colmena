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
import { resolveExecutable } from "./executable";
import { buildSeatbeltProfile, regexPath, type SeatbeltPolicy } from "./seatbelt";

export type SandboxConfig = {
  enabled?: boolean;
  /** Extra folders commands may write to. Read from user settings only. */
  allowWrite?: string[];
  /** Extra files or folders in the home folder commands may read, such as ~/.npmrc. User settings only. */
  allowRead?: string[];
  /**
   * macOS: commands without the network may still use localhost (tests that start a server). Off by
   * default, since localhost also reaches the user's own services. User settings only.
   */
  allowLocalhost?: boolean;
};

export type ResolvedSandbox = {
  enabled: boolean;
  allowWrite: string[];
  allowRead?: string[];
  allowLocalhost?: boolean;
  /** The project itself is read-only too: a background subagent must not change anything. */
  readOnlyProject?: boolean;
};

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
    allowLocalhost: typeof record.allowLocalhost === "boolean" ? record.allowLocalhost : undefined,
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
  return {
    enabled,
    allowWrite: absolutePaths(user.allowWrite),
    allowRead: absolutePaths(user.allowRead),
    // A project cannot open it: only the user's own settings count.
    ...(user.allowLocalhost === true ? { allowLocalhost: true } : {}),
  };
}

/**
 * `kind` says which sandbox runs: bubblewrap on Linux (the default when absent), Seatbelt
 * (sandbox-exec) on macOS.
 */
export type SandboxSupport =
  | { available: true; command: string; kind?: "bubblewrap" | "seatbelt" }
  | { available: false; reason: string };

let cachedSupport: SandboxSupport | null = null;

/** Where distributions install bubblewrap; checked before PATH. */
const SYSTEM_BWRAP = ["/usr/bin/bwrap", "/bin/bwrap", "/usr/local/bin/bwrap"];

/**
 * bwrap's absolute path. Found by name on PATH, a folder of the project there (node_modules/.bin, a
 * direnv PATH_add) could hold a "bwrap" a sandboxed command wrote, which the next command would then
 * run outside the sandbox. So the system folders come first, and PATH only outside the project.
 */
function locateBwrap(): string {
  return SYSTEM_BWRAP.find((candidate) => exists(candidate)?.isFile()) ?? resolveExecutable("bwrap");
}

/** Whether bubblewrap is installed and allowed to create namespaces here. Probed once per process. */
export function detectSandboxSupport(): SandboxSupport {
  if (cachedSupport) return cachedSupport;
  if (process.platform === "darwin") {
    cachedSupport = detectSeatbelt();
    return cachedSupport;
  }
  if (process.platform !== "linux") {
    cachedSupport = { available: false, reason: "platform" };
    return cachedSupport;
  }
  const bwrap = locateBwrap();
  const probe = spawnSync(
    bwrap,
    ["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--unshare-pid", "--unshare-net", "--", "true"],
    { stdio: "ignore", timeout: 10_000 }
  );
  if (probe.error && (probe.error as NodeJS.ErrnoException).code === "ENOENT") {
    cachedSupport = { available: false, reason: "missing" };
  } else if (probe.status !== 0) {
    // Installed but refused, usually because the system forbids unprivileged user namespaces.
    cachedSupport = { available: false, reason: "blocked" };
  } else {
    cachedSupport = { available: true, command: bwrap };
  }
  return cachedSupport;
}

/** sandbox-exec ships with macOS; always this path, never one found on PATH. */
const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

/**
 * Whether sandbox-exec runs here with a profile like the real one. A profile the system refuses
 * would make every command fail; this way the user is told the sandbox is off instead.
 */
function detectSeatbelt(): SandboxSupport {
  if (!exists(SANDBOX_EXEC)?.isFile()) return { available: false, reason: "missing" };
  const probe = spawnSync(
    SANDBOX_EXEC,
    [
      "-p",
      buildSeatbeltProfile({
        network: false,
        writable: [os.tmpdir()],
        readOnly: [path.join(os.tmpdir(), ".colmena-probe")],
        readOnlyPatterns: [`^${regexPath(os.tmpdir())}/[^/]+\\.code-workspace$`],
        readOnlyUnless: [
          { pattern: `^${regexPath(os.tmpdir())}/(.+/)?(\\.vscode|\\.idea)(/|$)`, except: "/node_modules/" },
        ],
        pinnedFolders: [path.join(os.tmpdir(), ".colmena-probe-pinned")],
        hidden: [os.homedir()],
        readable: [path.join(os.homedir(), ".nvm")],
        neverVisible: [path.join(os.homedir(), ".ssh")],
        socketDirs: [os.tmpdir()],
      }),
      "/usr/bin/true",
    ],
    { stdio: "ignore", timeout: 10_000 }
  );
  // Inside another sandbox (an app's terminal), macOS refuses to apply a second one.
  return probe.status === 0
    ? { available: true, command: SANDBOX_EXEC, kind: "seatbelt" }
    : { available: false, reason: "seatbeltBlocked" };
}

/**
 * A command with the network shares the host's network namespace, and with it the abstract Unix
 * sockets of the desktop: X11 (@/tmp/.X11-unix/X0) lets it read windows and type into them. Landlock
 * (Linux 6.12 and later) can forbid connecting to abstract sockets created outside the sandbox; this
 * small program applies that and then runs the shell. Python's ctypes is the only dependency, and
 * python3 lives in the read-only system, outside anything a command can change.
 */
const LANDLOCK_SCOPE_PROGRAM = [
  "import ctypes, os, sys",
  "libc = ctypes.CDLL(None, use_errno=True)",
  "class A(ctypes.Structure): _fields_ = [('fs', ctypes.c_uint64), ('net', ctypes.c_uint64), ('scoped', ctypes.c_uint64)]",
  "a = A(0, 0, 3)",
  "fd = libc.syscall(444, ctypes.byref(a), ctypes.sizeof(a), 0)",
  "if fd < 0 or libc.prctl(38, 1, 0, 0, 0) != 0 or libc.syscall(446, fd, 0) != 0: sys.exit(126)",
  "os.chdir(sys.argv[1])",
  "os.execv(sys.argv[2], sys.argv[2:])",
].join("\n");

let cachedLandlock: string | null | undefined;

/** The python3 that applies Landlock scoping, when this kernel supports it (ABI 6); probed once. */
function landlockScoper(): string | null {
  if (cachedLandlock !== undefined) return cachedLandlock;
  cachedLandlock = null;
  if (process.platform !== "linux") return null;
  const python = ["/usr/bin/python3", "/bin/python3"].find((candidate) => exists(candidate)?.isFile());
  if (!python) return null;
  const probe = spawnSync(
    python,
    ["-I", "-S", "-c", "import ctypes; print(ctypes.CDLL(None).syscall(444, None, 0, 1))"],
    {
      encoding: "utf8",
      timeout: 5000,
    }
  );
  if (probe.status === 0 && Number(probe.stdout.trim()) >= 6) cachedLandlock = python;
  return cachedLandlock;
}

/** Whether networked commands are kept off the desktop's abstract sockets here (Landlock). */
export function abstractSocketsScoped(): boolean {
  return landlockScoper() !== null;
}

/** Tests replace the probe result. */
export function setSandboxSupportForTests(support: SandboxSupport | null): void {
  cachedSupport = support;
}

/**
 * Configuration files that come back read-only. Shell rc files do not: they often export API keys, so
 * the PATH they build is computed outside and passed in (see shellRcPath). Git's config comes back as
 * a copy without credentials (see sanitizedGitConfig).
 */
const HOME_CONFIG_FILES = [
  ".inputrc",
  ".gitignore_global",
  ".config/git/ignore",
  ".config/git/attributes",
  ".editorconfig",
];

/** The user's git configuration files, mounted inside as sanitized copies. */
const HOME_GIT_CONFIG_FILES = [".gitconfig", ".config/git/config"];

/**
 * Git keys the copy keeps: who the user is and how git looks and behaves. Everything else is dropped,
 * since tools store tokens under keys of their own (sendemail.smtppass, hub.oauthtoken,
 * gitlab.<host>.privatetoken, url rewrites, http headers, credential helpers...) and no list of them
 * is ever complete. Aliases are kept only when they are git subcommands, not shell commands ("!...").
 */
const KEPT_GIT_KEY =
  /^(user\.(name|email|signingkey|usecfgonly)|init\.defaultbranch|color\.[\w.-]+|core\.(autocrlf|eol|safecrlf|quotepath|whitespace|ignorecase|precomposeunicode|excludesfile|attributesfile)|pull\.(rebase|ff)|push\.(default|autosetupremote|followtags)|fetch\.(prune|prunetags)|merge\.(conflictstyle|ff)|rebase\.(autosquash|autostash|updaterefs)|diff\.(algorithm|renames|colormoved|mnemonicprefix)|branch\.(sort|autosetuprebase)|tag\.sort|log\.(date|decorate)|status\.(short|branch)|advice\.[\w-]+|alias\.[\w-]+|safe\.directory|commit\.(verbose|gpgsign))$/i;

/** A copy of a git config file without secrets, in the sandbox's state folder; null if unreadable. */
function sanitizedGitConfig(source: string, stateDir: string): string | null {
  const listed = spawnSync(resolveExecutable("git"), ["config", "--file", source, "--null", "--list"], {
    encoding: "utf8",
    timeout: 5000,
  });
  if (listed.status !== 0 || typeof listed.stdout !== "string") return null;
  const target = path.join(
    stateDir,
    "gitconfig",
    crypto.createHash("sha256").update(source).digest("hex").slice(0, 16)
  );
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  const temporary = `${target}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporary, "", { mode: 0o600 });
    for (const entry of listed.stdout.split("\0").filter(Boolean)) {
      const newline = entry.indexOf("\n");
      const key = newline === -1 ? entry : entry.slice(0, newline);
      const value = newline === -1 ? "" : entry.slice(newline + 1);
      if (!KEPT_GIT_KEY.test(key) || CREDENTIALS_IN_URL.test(value) || SECRET_VALUE.test(value)) continue;
      // An alias stays only as a plain git command line: no shell (!), no -c or --config that could
      // carry a header, and nothing that looks like a URL with a token or a credential.
      if (
        /^alias\./i.test(key) &&
        (value.trim().startsWith("!") ||
          /:\/\/|@|(^|\s)-c(\s|$)|--config|header|token|bearer|auth|key|pass|secret/i.test(value))
      )
        continue;
      spawnSync(resolveExecutable("git"), ["config", "--file", temporary, "--add", key, value], { timeout: 5000 });
    }
    fs.renameSync(temporary, target);
    return target;
  } catch {
    fs.rmSync(temporary, { force: true });
    return null;
  }
}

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
  ".dotnet/corefx",
  ".fly",
  ".pulumi",
  ".rd",
  ".orbstack",
  ".terraform.d",
  ".vault-token",
  ".netrc",
  ".npmrc",
  ".pypirc",
  ".git-credentials",
  ".config/git/credentials",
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
  ".devcontainer.json",
  ".pre-commit-config.yaml",
  ".yarnrc.yml",
  ".mcp.json",
  ".gemini",
  ".agents",
];

/** Variables passed to commands whose names look like credentials, removed in the sandbox. */
const SECRET_VARIABLE =
  /(TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|CREDENTIAL|COOKIE|SESSION|AUTH|KEY$|_KEY_|_PASS$|_PASS_|^(?!OLD)\w*PWD$|DSN|WEBHOOK|LICENSE|LOGIN|SIGNING|_SK$|^SK_|MASTER|KUBECONFIG|DOCKER_HOST|VAULT_|JWT|_PAT$|^PAT_|MNEMONIC|SEED|SALT|CONNECTION_?STRING)/i;
/** user:password@ inside a URL (DATABASE_URL, REDIS_URL, a proxy with credentials). */
const CREDENTIALS_IN_URL = /:\/\/[^\s@/]*:[^\s@]+@/;
/** Secrets carried in a value whatever the name: query passwords, Azure account keys, JWTs. */
const SECRET_VALUE =
  /((^|[?&;\s])(password|passwd|pwd|secret|token|key|sig)=)|AccountKey=|SharedAccessKey=|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.|\b(sk_live_|sk_test_|rk_live_|xox[abpr]-|ghp_|gho_|ghs_|github_pat_|glpat-|sk-or-|sk-ant-|AKIA[0-9A-Z]{12}|hf_[A-Za-z]{10})|-----BEGIN [A-Z ]*PRIVATE KEY|^(Basic|Bearer) /i;
const SECRET_PREFIX =
  /^(AWS_|AZURE_|GOOGLE_|GCLOUD_|GH_|GITHUB_|GITLAB_|NPM_|CLAUDE_CODE_|ANTHROPIC_|OPENAI_|DEEPSEEK_|VSCODE_IPC|GNOME_KEYRING|KDE_|SSH_|GPG_|DBUS_)/;
const ALWAYS_UNSET = ["DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "XDG_RUNTIME_DIR"];

/** Names of the variables to remove: secret-looking names, and any whose value carries a password in a URL. */
export function secretVariableNames(names: Iterable<string>, env: NodeJS.ProcessEnv = {}): string[] {
  return [...names].filter(
    (name) =>
      name !== "PWD" &&
      (SECRET_VARIABLE.test(name) ||
        SECRET_PREFIX.test(name) ||
        CREDENTIALS_IN_URL.test(env[name] ?? "") ||
        SECRET_VALUE.test(env[name] ?? ""))
  );
}

/**
 * The environment to start bwrap with. `--unsetenv` only cleans the command's environment: bwrap
 * itself stays inside as PID 1, and anything in the sandbox can read its /proc/1/environ. So the
 * secrets never reach bwrap in the first place.
 */
export function sandboxProcessEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  // BASH_ENV and ENV name files the shell sources on its own at start: an export there would put a
  // token back. The rc file is still read, in a subshell that only hands back PATH (shell-utils.ts).
  const removed = new Set([...ALWAYS_UNSET, "BASH_ENV", "ENV", ...secretVariableNames(Object.keys(env), env)]);
  return Object.fromEntries(Object.entries(env).filter(([name]) => !removed.has(name)));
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
  return relative === "" || (!/^\.\.(?:[\\/]|$)/.test(relative) && !path.isAbsolute(relative));
}

/**
 * Where a path really leads, following every symlink along it, dangling ones included (realpath
 * only resolves what exists, so a link to a file not created yet would look like it stays put).
 * Components after the first missing one cannot be links, so they are kept as written.
 */
export function resolvePathFully(target: string): string {
  let current = path.resolve(target);
  for (let hops = 0; hops < 40; hops += 1) {
    const root = path.parse(current).root;
    const segments = path.relative(root, current).split(path.sep).filter(Boolean);
    let resolved = root;
    let followed = false;
    for (let index = 0; index < segments.length; index += 1) {
      const next = path.join(resolved, segments[index]);
      let stats: fs.Stats;
      try {
        stats = fs.lstatSync(next);
      } catch {
        return path.join(next, ...segments.slice(index + 1));
      }
      if (stats.isSymbolicLink()) {
        current = path.resolve(resolved, fs.readlinkSync(next), ...segments.slice(index + 1));
        followed = true;
        break;
      }
      resolved = next;
    }
    if (!followed) return resolved;
  }
  // A symlink loop: treat the path as leading nowhere safe.
  return path.join(path.parse(current).root, "colmena-symlink-loop");
}

/**
 * Checked again by the write and edit tools right before they write. The permission check looked at
 * the path a moment earlier; a command running in the background could have swapped a folder or the
 * file for a symlink since. A path inside the project must still lead inside it, and must not lead
 * into .git or a protected name unless it names one itself (then the user was asked).
 */
export function sandboxWriteViolation(projectRoot: string, filePath: string): string | null {
  const lexicalProject = path.resolve(projectRoot);
  const realProject = realOrSelf(lexicalProject);
  const lexical = path.resolve(filePath);
  if (!isInside(lexicalProject, lexical) && !isInside(realProject, lexical)) return null;
  const real = resolvePathFully(lexical);
  if (!isInside(realProject, real) && !isInside(lexicalProject, real)) {
    return "the path leads outside the project through a symlink";
  }
  const guarded = (root: string, target: string) => {
    const parts = path.relative(root, target).split(path.sep);
    return parts.includes(".git") || PROTECTED_PROJECT_PATHS.includes(parts[0]) || /\.code-workspace$/.test(parts[0]);
  };
  const names = isInside(lexicalProject, lexical) ? guarded(lexicalProject, lexical) : guarded(realProject, lexical);
  const leads = isInside(realProject, real) ? guarded(realProject, real) : guarded(lexicalProject, real);
  if (leads && !names) return "the path leads into .git or a protected folder through a symlink";
  return null;
}

/** Whether the path exists itself, even as a dangling symlink. */
function lexists(target: string): boolean {
  try {
    fs.lstatSync(target);
    return true;
  } catch {
    return false;
  }
}

function lexistsStats(target: string): fs.Stats | null {
  try {
    return fs.lstatSync(target);
  } catch {
    return null;
  }
}

function isSymlink(target: string): boolean {
  try {
    return fs.lstatSync(target).isSymbolicLink();
  } catch {
    return false;
  }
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
  /** Nothing in the project is writable (background subagents). */
  readOnlyProject?: boolean;
  /** Folder the command starts in, entered inside the sandbox (see the --chdir below). */
  cwd?: string;
  allowWrite: readonly string[];
  allowRead?: readonly string[];
  /** macOS: localhost stays reachable without the network (sandbox.allowLocalhost). */
  allowLocalhost?: boolean;
  /** Names of the variables the command would get; those that look like secrets are removed. */
  envNames?: Iterable<string>;
  /** Their values, to catch passwords inside URLs. */
  env?: NodeJS.ProcessEnv;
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
    // A known toolchain folder (HOME_TOOLCHAINS) is bound whole elsewhere. For any other entry, the
    // folder around a bin/ comes too when it is deep enough to belong to that tool alone
    // (~/.nvm/versions/node/v22 for its bin), never a folder directly under home (~/.fly holds a token).
    const shared = [".local", ".config", ".cargo"].includes(parts[0]);
    if (shared && parts.length < 2) continue;
    const root =
      parts[0].startsWith(".") && path.basename(resolved) === "bin" && parts.length >= 3
        ? path.dirname(resolved)
        : resolved;
    roots.add(root);
  }
  return [...roots];
}

/**
 * The user's skill folders: a skill may ship scripts its instructions run with commands, so they
 * are shown read-only, even inside ~/.claude or ~/.colmena, which stay hidden otherwise (they hold
 * credentials). A folder that is a symlink is left out: it could point anywhere.
 */
const HOME_SKILL_FOLDERS = [".agents/skills", ".claude/skills", ".colmena/skills", ".deepcode/skills"];

export function userSkillFolders(home: string): string[] {
  return HOME_SKILL_FOLDERS.map((relative) => path.join(home, relative)).filter((target) => {
    if (!exists(target)?.isDirectory()) return false;
    // Every step from the home folder must be a real folder, not a symlink to somewhere else.
    const parts = path.relative(home, target).split(path.sep);
    return parts.every((_, index) => !isSymlink(path.join(home, ...parts.slice(0, index + 1))));
  });
}

function neverVisible(home: string, target: string): boolean {
  return HOME_NEVER_VISIBLE.some((relative) => isInside(path.join(home, relative), target));
}

/** bwrap arguments that run `shellPath shellArgs` in the sandbox. Mount order matters: later mounts cover earlier ones. */
export function buildSandboxArgs(options: SandboxCommand, shellPath: string, shellArgs: readonly string[]): string[] {
  const home = path.resolve(options.home ?? os.homedir());
  const project = path.resolve(options.projectRoot);
  // Each project has its own caches and /tmp: a command in one project must not plant something a
  // command in another project then runs (a Gradle init script, an npx package, the pnpm copy).
  const stateDir = path.join(
    options.stateDir ?? defaultStateDir(home),
    "projects",
    crypto.createHash("sha256").update(project).digest("hex").slice(0, 16)
  );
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

  // /run holds the system bus (NetworkManager hands out Wi-Fi passwords, logind powers off),
  // resolved's socket (DNS lookups leave even without the network), databases and the user's
  // runtime folder. Only the resolver configuration comes back, for commands with the network.
  args.push("--tmpfs", "/run");
  if (exists("/var/run")?.isDirectory() && !isSymlink("/var/run")) args.push("--tmpfs", "/var/run");
  const resolvConf = realOrSelf("/etc/resolv.conf");
  if (options.network && resolvConf.startsWith("/run/") && exists(resolvConf))
    args.push("--ro-bind", resolvConf, resolvConf);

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
  // Credential stores inside a folder that came back (a token in a toolchain folder) are covered again.
  for (const relative of HOME_NEVER_VISIBLE) {
    const target = path.join(home, relative);
    const stats = exists(target);
    if (!stats || !readOnlyRoots.some((root) => isInside(root, target))) continue;
    if (stats.isDirectory()) args.push("--tmpfs", target);
    else args.push("--ro-bind", "/dev/null", target);
  }
  // The user's skill folders, read-only, so a skill's scripts run (after the covers above).
  for (const target of userSkillFolders(home)) args.push("--ro-bind", target, target);
  // Git still knows the user's name and settings, from a copy without credentials.
  for (const relative of HOME_GIT_CONFIG_FILES) {
    const source = path.join(home, relative);
    if (!exists(source)?.isFile()) continue;
    const copy = sanitizedGitConfig(source, stateDir);
    if (copy) args.push("--ro-bind", copy, source);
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
  const tmp = path.join(stateDir, "tmp");
  fs.mkdirSync(tmp, { recursive: true, mode: 0o700 });
  args.push("--bind", tmp, "/tmp", "--setenv", "TMPDIR", "/tmp");

  // Sockets outside /run that hand out more than the sandbox allows.
  for (const socket of HOST_SOCKETS)
    if (!socket.startsWith("/run/") && !socket.startsWith("/var/run/") && exists(socket))
      args.push("--ro-bind", "/dev/null", socket);

  // The project, writable. When the "project" is the home folder (or above it), it stays read-only:
  // otherwise shell rc files, autostart entries and every hidden file would be writable.
  if (!projectCoversHome) args.push(options.readOnlyProject ? "--ro-bind" : "--bind", project, project);
  for (const dir of options.allowWrite) if (exists(dir)) args.push("--bind", dir, dir);

  // When the project covers the home folder it is not mounted at all, so there is nothing to protect
  // inside it. Mounting every .git and .vscode found under the home folder would instead show them
  // inside the sandbox, and their number passes bwrap's limit of 9000 arguments.
  if (!projectCoversHome) protectProjectContents(args, project, options);

  const unset = new Set([
    ...ALWAYS_UNSET,
    ...secretVariableNames(options.envNames ?? Object.keys(process.env), options.env ?? process.env),
  ]);
  for (const variable of unset) args.push("--unsetenv", variable);
  // Enter the starting folder inside the sandbox. Without this the shell keeps its folder from
  // outside, and relative writes would reach the real folder even where the sandbox made it read-only.
  const startDir = path.resolve(options.cwd ?? project);
  const scoper = options.network ? landlockScoper() : null;
  // The scoper starts in "/" and enters the folder only after the restriction: started in the
  // project, an empty or relative LD_LIBRARY_PATH entry would let a library there load into python
  // before the restriction applies.
  args.push("--chdir", scoper ? "/" : startDir);
  // -I (isolated) and -S: no current folder on sys.path, no PYTHON* variables, no site packages, so
  // a ctypes.py a command left in the project cannot replace the real one and skip the restriction.
  if (scoper) args.push("--", scoper, "-I", "-S", "-c", LANDLOCK_SCOPE_PROGRAM, startDir, shellPath, ...shellArgs);
  else args.push("--", shellPath, ...shellArgs);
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
  // The cache folder is writable from inside: a command could leave a symlink there to make this copy
  // land anywhere on the host. Every step must be a real folder or not exist yet.
  if ([path.join(stateDir, "cache"), path.join(stateDir, "cache", "node"), target].some(isSymlink)) return;
  if (exists(target) || !exists(source)?.isDirectory()) return;
  try {
    fs.cpSync(source, target, { recursive: true, dereference: false });
  } catch {
    // Without the copy, corepack downloads the package manager when the command has the network.
  }
}

/** The program, arguments and environment that run a shell command in the sandbox of this system. */
export type SandboxLaunch = { file: string; args: string[]; env: NodeJS.ProcessEnv };

/**
 * How to start `shellPath shellArgs` in the sandbox: bubblewrap on Linux, sandbox-exec on macOS.
 * `env` is the environment the command would get; secrets are removed from it either way.
 */
export function buildSandboxLaunch(
  options: SandboxCommand,
  shellPath: string,
  shellArgs: readonly string[],
  env: NodeJS.ProcessEnv
): SandboxLaunch {
  const support = detectSandboxSupport();
  if (support.available && support.kind === "seatbelt") {
    const seatbelt = buildSeatbeltLaunch(options, env);
    return { file: support.command, args: [...seatbelt.args, shellPath, ...shellArgs], env: seatbelt.env };
  }
  // The absolute path found when the sandbox was probed, never a "bwrap" looked up on PATH now.
  return {
    file: support.available ? support.command : "bwrap",
    args: buildSandboxArgs(options, shellPath, shellArgs),
    env: sandboxProcessEnv(env),
  };
}

/** Variables that send package caches to the sandbox's own folders, as the mounts do on Linux. */
const SEATBELT_CACHE_VARIABLES: Array<[variable: string, cache: string]> = [
  ["XDG_CACHE_HOME", "cache"],
  ["npm_config_cache", "npm"],
  ["npm_config_store_dir", "pnpm-store"],
  ["YARN_CACHE_FOLDER", "yarn-berry"],
  ["BUN_INSTALL_CACHE_DIR", "bun-cache"],
  ["GOMODCACHE", "go-mod"],
  ["GRADLE_USER_HOME", "gradle"],
];

/**
 * The sandbox-exec arguments (up to the program to run) and environment for one command on macOS,
 * with the same rules as buildSandboxArgs: see seatbelt.ts for how they become a profile.
 */
export function buildSeatbeltLaunch(
  options: SandboxCommand,
  env: NodeJS.ProcessEnv
): { args: string[]; env: NodeJS.ProcessEnv; policy: SeatbeltPolicy } {
  const home = realOrSelf(path.resolve(options.home ?? os.homedir()));
  const project = realOrSelf(path.resolve(options.projectRoot));
  const stateDir = path.join(
    options.stateDir ?? defaultStateDir(home),
    "projects",
    crypto.createHash("sha256").update(path.resolve(options.projectRoot)).digest("hex").slice(0, 16)
  );
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const state = realOrSelf(stateDir);
  const projectCoversHome = isInside(project, home);

  // The sandbox's caches and private temporary folder, writable; the rest of its folder (the
  // sanitized git config) only readable.
  const caches = SANDBOX_CACHES.map(([name]) => path.join(state, name));
  const tmp = path.join(state, "tmp");
  for (const dir of [...caches, tmp]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  seedCorepack(home, stateDir);

  const writable = [...caches, tmp, ...options.allowWrite.filter((dir) => exists(dir)).map(realOrSelf)];
  if (!projectCoversHome && !options.readOnlyProject) writable.push(project);
  // The user's own temporary folder (/var/folders/.../T and its cache sibling): system tools such as
  // xcrun and clang keep files there whatever TMPDIR says.
  const userTemp = realOrSelf(os.tmpdir());
  if (userTemp.startsWith("/private/var/folders/")) writable.push(path.dirname(userTemp));

  const readable = new Set<string>([
    ...HOME_CONFIG_FILES.map((relative) => path.join(home, relative)),
    ...HOME_TOOLCHAINS.map((relative) => path.join(home, relative)),
    ...pathToolchainRoots(home, options.pathValue ?? env.PATH ?? "").map(realOrSelf),
    ...(options.allowRead ?? []).map(realOrSelf),
    state,
  ]);
  if (!projectCoversHome) readable.add(project);

  const git = seatbeltGitReadOnly(project, options.gitWrite === true && !options.readOnlyProject);
  const readOnly = [...PROTECTED_PROJECT_PATHS.map((relative) => path.join(project, relative)), ...git.paths];
  // A read-only project is denied outright: it may sit inside a folder that is writable for other
  // reasons (the user's temporary folder under /var/folders, a folder in allowWrite).
  if (options.readOnlyProject && !projectCoversHome) readOnly.push(project);

  const policy: SeatbeltPolicy = {
    network: options.network,
    writable,
    readOnly,
    readOnlyPatterns: [
      `^${regexPath(project)}/[^/]+\\.code-workspace$`,
      // A node_modules inside a protected folder is not an exception: `.vscode/node_modules/x` would
      // otherwise slip past the rule below (review round, 0.9.7).
      `^${regexPath(project)}/(.+/)?(${PROTECTED_PROJECT_PATHS.map(regexPath).join("|")})/(.+/)?node_modules(/|$)`,
      ...git.patterns,
    ],
    // The protected names at any depth, outside node_modules (packages ship a .vscode or .idea of their own).
    readOnlyUnless: [
      {
        pattern: `^${regexPath(project)}/(.+/)?(${PROTECTED_PROJECT_PATHS.map(regexPath).join("|")})(/|$)`,
        except: `^${regexPath(project)}/(.+/)?node_modules/`,
      },
    ],
    pinnedFolders: git.pinned,
    allowLocalhost: options.allowLocalhost === true,
    hidden: [home, "/private/tmp", "/private/var/tmp"],
    readable: [...readable].filter((target) => !neverVisible(home, target)),
    neverVisible: HOME_NEVER_VISIBLE.map((relative) => path.join(home, relative)),
    skillFolders: userSkillFolders(home),
    socketDirs: [tmp, ...(options.readOnlyProject || projectCoversHome ? [] : [project])],
  };

  const variables: NodeJS.ProcessEnv = { ...sandboxProcessEnv(env), TMPDIR: tmp };
  for (const [variable, cache] of SEATBELT_CACHE_VARIABLES) variables[variable] = path.join(state, cache);
  variables.COREPACK_HOME = path.join(state, "cache", "node", "corepack");
  // Git still knows the user's name and settings, from a copy without credentials.
  const gitConfig = HOME_GIT_CONFIG_FILES.map((relative) => path.join(home, relative)).find((source) =>
    exists(source)?.isFile()
  );
  variables.GIT_CONFIG_GLOBAL = (gitConfig && sanitizedGitConfig(gitConfig, stateDir)) || "/dev/null";
  return { args: ["-p", buildSeatbeltProfile(policy)], env: variables, policy };
}

/**
 * What stays read-only of git on macOS, as protectGit mounts it on Linux: the whole .git, or with
 * `gitWrite` its config, hooks and info (and those of every submodule) and the .git entry itself, so
 * it cannot be renamed and replaced. Every other .git in the tree, the files its config includes and
 * the hooks folder it names are read-only too.
 */
function seatbeltGitReadOnly(
  project: string,
  gitWrite: boolean
): { paths: string[]; patterns: string[]; pinned: string[] } {
  const gitPath = path.join(project, ".git");
  const targets: string[] = [];
  // Any .git entry in the tree (a folder, or a file pointing elsewhere) cannot be created, renamed
  // or replaced, nor the hooks, config and info of any repository or submodule, at any depth: a
  // repository a command creates could otherwise make the user's git run programs. This also means
  // `git init` and `git clone` inside the project need "sandbox": false, as in sandbox-runtime.
  const patterns: string[] = [
    `^${regexPath(project)}/(.+/)?\\.git(/((modules|worktrees)/.+/)?(hooks|config|config\\.worktree|info|commondir)(/|$)|$)`,
  ];
  // Files the config includes and the hooks folder it names are read-only by their fixed path, so
  // the folders holding them cannot be renamed (which would move them out of the rule).
  const pinned: string[] = [];
  const stats = exists(gitPath);
  if (!stats || stats.isFile() || !gitWrite) {
    targets.push(gitPath);
  } else {
    patterns.push(`^${regexPath(gitPath)}$`);
    for (const name of GIT_RUNNING_PARTS) targets.push(path.join(gitPath, name));
    targets.push(...submoduleGitFiles(gitPath));
  }
  for (const relative of gitEntries(project).paths) {
    if (relative !== ".git") targets.push(path.join(project, ...relative.split("/")));
  }
  const { includes, hooks } = gitConfigTargets(project);
  for (const [target, isFolder] of [
    ...includes.map((item) => [item, false] as const),
    ...hooks.map((item) => [item, true] as const),
  ]) {
    const real = resolvePathFully(target);
    if (!isInside(project, real) || real === path.join(gitPath, "config")) continue;
    // A missing target is created (an empty include file, an empty hooks folder), as on Linux: its
    // folders then exist and can be pinned, so a command cannot create them with something inside.
    if (!exists(real)) {
      try {
        if (isFolder) fs.mkdirSync(real, { recursive: true });
        else {
          fs.mkdirSync(path.dirname(real), { recursive: true });
          fs.writeFileSync(real, "", { flag: "wx" });
        }
      } catch {
        // Still read-only by its path: creating it is then denied, whatever the folders above.
      }
    }
    targets.push(real);
    for (let dir = path.dirname(real); dir !== project && isInside(project, dir); dir = path.dirname(dir))
      pinned.push(dir);
  }
  return { paths: targets, patterns, pinned };
}

/** Folders a walk of the project never enters: dependencies git ignores, and git's own folders. */
/**
 * git's own folders are not entered; node_modules is, since a command could leave a repository there
 * that the user's git (or a shell prompt that runs git) would obey.
 */
const WALK_SKIP = new Set([".git"]);
const WALK_MAX_DEPTH = 32;
const WALK_MAX_ENTRIES = 400_000;

/** Added to a command's warnings when the project was too large to check for new repositories. */
export const SANDBOX_WALK_INCOMPLETE = "(colmena: not every folder could be checked)";

/** Every .git (folder or file) in the project, by a bounded walk that follows no symlink. */
/**
 * Protected names looked for in subfolders too, whatever their case: a subfolder can be opened as a
 * project of its own (a package of a monorepo), and on a disk that ignores case `.VSCODE` is `.vscode`.
 */
const NESTED_PROTECTED_NAMES = new Set(PROTECTED_PROJECT_PATHS.map((name) => name.toLowerCase()));

/**
 * Every .git (folder or file) in the project, by a bounded walk that follows no symlink, and the
 * protected names below the project's top folder (`names`). Inside node_modules only .git counts:
 * packages often ship a .vscode or .idea of their own, and nothing opens them as a project.
 */
function gitEntries(project: string): { paths: Set<string>; names: Set<string>; complete: boolean } {
  const paths = new Set<string>();
  const names = new Set<string>();
  // node_modules has a budget of its own: a large one must not hide the rest of the project from
  // the check (review round, 0.9.7).
  const visited = { project: 0, dependencies: 0 };
  let complete = true;
  const walk = (dir: string, depth: number, inDependencies: boolean) => {
    const budget = inDependencies ? "dependencies" : "project";
    if (depth > WALK_MAX_DEPTH || visited[budget] > WALK_MAX_ENTRIES) {
      complete = false;
      return;
    }
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      visited[budget] += 1;
      // "/" on every system: these paths go into notes and warnings, and compare across snapshots.
      const relative = () => path.relative(project, path.join(dir, entry.name)).split(path.sep).join("/");
      if (entry.name === ".git") paths.add(relative());
      else if (depth > 0 && !inDependencies && NESTED_PROTECTED_NAMES.has(entry.name.toLowerCase()))
        names.add(relative());
      if (entry.isDirectory() && !WALK_SKIP.has(entry.name))
        walk(path.join(dir, entry.name), depth + 1, inDependencies || entry.name === "node_modules");
    }
  };
  walk(project, 0, false);
  return { paths, names, complete };
}

/**
 * Files inside the project that the repository's git config reads (include.path, includeIf) and
 * hooks folders it points at (core.hooksPath, as husky sets). Asked to git itself, so includes are
 * followed as git follows them. Reading config runs nothing: no status, no fsmonitor, no transport.
 */
function gitConfigTargets(project: string): { includes: string[]; hooks: string[] } {
  if (!exists(path.join(project, ".git"))) return { includes: [], hooks: [] };
  const result = spawnSync(
    resolveExecutable("git", project),
    [
      "-C",
      project,
      "-c",
      "core.fsmonitor=false",
      "-c",
      "protocol.allow=never",
      "config",
      "--list",
      "--show-origin",
      "--includes",
    ],
    { encoding: "utf8", timeout: 5000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }
  );
  if (result.status !== 0 || typeof result.stdout !== "string") return { includes: [], hooks: [] };
  const includes = new Set<string>();
  const hooks = new Set<string>();
  for (const line of result.stdout.split("\n")) {
    const tab = line.indexOf("\t");
    if (!line.startsWith("file:") || tab === -1) continue;
    const origin = path.resolve(project, line.slice(5, tab));
    if (isInside(project, origin)) includes.add(origin);
    const [key, ...rest] = line.slice(tab + 1).split("=");
    const lowerKey = key.toLowerCase();
    // An included file counts even when it is empty today: a command could fill it.
    if (lowerKey === "include.path" || (lowerKey.startsWith("includeif.") && lowerKey.endsWith(".path"))) {
      const value = rest.join("=").trim();
      const included = value.startsWith("~/")
        ? path.join(os.homedir(), value.slice(2))
        : path.resolve(path.dirname(origin), value);
      if (isInside(project, included)) includes.add(included);
    }
    if (lowerKey === "core.hookspath") {
      const value = rest.join("=").trim();
      const target = path.resolve(project, value.startsWith("~/") ? path.join(os.homedir(), value.slice(2)) : value);
      if (isInside(project, target)) hooks.add(target);
    }
  }
  return { includes: [...includes], hooks: [...hooks] };
}

/** config and hooks of every submodule under .git/modules, at any depth. */
/**
 * The parts of a git directory that make the user's git run programs, or point it at a directory
 * that does: config and config.worktree (core.fsmonitor, core.hooksPath, aliases...), hooks, info,
 * and commondir, which names another directory whose config git then reads (review round, 0.9.7).
 */
const GIT_RUNNING_PARTS = ["config", "hooks", "config.worktree", "info", "commondir"];

function submoduleGitFiles(gitDir: string): string[] {
  const found: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 6) return;
    for (const entry of safeReaddir(dir)) {
      const module = path.join(dir, entry);
      if (!exists(module)?.isDirectory()) continue;
      for (const name of GIT_RUNNING_PARTS) {
        if (exists(path.join(module, name))) found.push(path.join(module, name));
      }
      walk(path.join(module, "modules"), depth + 1);
    }
  };
  walk(path.join(gitDir, "modules"), 0);
  // Linked worktrees keep the same parts under .git/worktrees/<name>.
  for (const entry of safeReaddir(path.join(gitDir, "worktrees"))) {
    const worktree = path.join(gitDir, "worktrees", entry);
    if (!exists(worktree)?.isDirectory()) continue;
    for (const name of GIT_RUNNING_PARTS) if (exists(path.join(worktree, name))) found.push(path.join(worktree, name));
  }
  return found;
}

/** .git, the protected names and the workspace files of a mounted project, all read-only. */
function protectProjectContents(
  args: string[],
  project: string,
  options: { gitWrite?: boolean; readOnlyProject?: boolean }
): void {
  // One walk of the project serves both the nested repositories and the protected names below.
  const entries = gitEntries(project);
  // A read-only project means .git too, whatever the command declared.
  protectGit(args, project, options.gitWrite === true && !options.readOnlyProject, entries.paths);
  for (const relative of PROTECTED_PROJECT_PATHS) {
    const target = path.join(project, relative);
    // bwrap cannot mount onto a symlink, and trying would make every command fail; a symlinked
    // name is left to the write guard, which follows it.
    if (exists(target) && !isSymlink(target)) args.push("--ro-bind", target, target);
  }
  // The protected names that already exist in subfolders (outside node_modules) are read-only too: a
  // package of a monorepo with its own .vscode or .claude must not be changed either (review round,
  // 0.9.7). A mount point also cannot be removed and created again.
  for (const relative of entries.names) {
    const target = path.join(project, ...relative.split("/"));
    if (exists(target) && !isSymlink(target)) args.push("--ro-bind", target, target);
  }
  for (const entry of safeReaddir(project)) {
    if (entry.endsWith(".code-workspace")) args.push("--ro-bind", path.join(project, entry), path.join(project, entry));
  }
}

/**
 * Git in the project, protected so nothing a command does makes git run a program later.
 *
 * The project's .git is read-only, or, for a command that declared it changes Git history, writable
 * except config, hooks and the same parts of every submodule. Mounting it onto itself also makes it
 * a mount point, so it cannot be renamed and replaced by a planted copy. Every other .git in the tree
 * (nested repositories, submodule .git files) is read-only, as are files the config includes and
 * hooks folders it names. A missing hooks folder is created first so it can be protected.
 */
function protectGit(args: string[], project: string, gitWrite: boolean, nested: Set<string>): void {
  const gitPath = path.join(project, ".git");
  const stats = exists(gitPath);
  if (stats) {
    if (stats.isFile() || !gitWrite) {
      args.push("--ro-bind", gitPath, gitPath);
    } else {
      const hooksDir = path.join(gitPath, "hooks");
      if (!exists(hooksDir)) {
        try {
          fs.mkdirSync(hooksDir);
        } catch {
          // The check after the command still compares the repository.
        }
      }
      args.push("--bind", gitPath, gitPath);
      // A mount point cannot be renamed, so .git/modules cannot be swapped for a planted copy.
      const modules = path.join(gitPath, "modules");
      if (exists(modules)?.isDirectory() && !isSymlink(modules)) args.push("--bind", modules, modules);
      for (const name of GIT_RUNNING_PARTS) {
        const target = path.join(gitPath, name);
        if (exists(target)) args.push("--ro-bind", target, target);
      }
      for (const target of submoduleGitFiles(gitPath)) args.push("--ro-bind", target, target);
    }
  }
  for (const relative of nested) {
    if (relative === ".git") continue;
    const target = path.join(project, ...relative.split("/"));
    args.push("--ro-bind", target, target);
  }
  const { includes, hooks } = gitConfigTargets(project);
  const realProject = realOrSelf(project);
  // Only targets that really are inside the project, reached without a symlink: otherwise creating
  // them would write outside it, and a symlink mount point would make every command fail.
  const safe = (target: string) => {
    let existing = target;
    while (!fs.existsSync(existing) && path.dirname(existing) !== existing) existing = path.dirname(existing);
    return isInside(realProject, realOrSelf(existing)) && !isSymlink(target);
  };
  for (const target of includes) {
    if (target === path.join(gitPath, "config") || !safe(target)) continue;
    // A missing included file is created empty so it can be protected; git treats both the same.
    if (!exists(target)) {
      try {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, "", { flag: "wx" });
      } catch {
        continue;
      }
    }
    args.push("--ro-bind", target, target);
  }
  for (const target of hooks) {
    if (!safe(target)) continue;
    if (!exists(target)) {
      try {
        fs.mkdirSync(target, { recursive: true });
      } catch {
        continue;
      }
    }
    args.push("--ro-bind", target, target);
  }
}

function safeReaddir(dir: string): string[] {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

/** Paths the write and edit tools created, with when: the user approved those, so they are not removed. */
const fileToolWrites = new Map<string, number>();

export function noteFileToolWrite(filePath: string): void {
  fileToolWrites.set(path.resolve(filePath), Date.now());
  if (fileToolWrites.size > 1000) fileToolWrites.delete(fileToolWrites.keys().next().value as string);
}

function writtenByFileTool(target: string, since: number): boolean {
  for (const [written, at] of fileToolWrites) {
    if (at >= since && isInside(target, written)) return true;
  }
  return false;
}

/** What inspectAfterCommand compares against: paths a command must not create, and the repositories in the tree. */
export type ProjectSnapshot = {
  takenAt: number;
  existing: Set<string>;
  gitInode: number | null;
  repositories: Set<string>;
  complete: boolean;
};

function protectedNamesPresent(project: string): Set<string> {
  const present = new Set<string>();
  for (const relative of [...PROTECTED_PROJECT_PATHS, ".git/commondir", ".git/config.worktree"]) {
    if (lexists(path.join(project, relative))) present.add(relative);
  }
  for (const entry of safeReaddir(project)) if (entry.endsWith(".code-workspace")) present.add(entry);
  return present;
}

export function snapshotProject(projectRoot: string): ProjectSnapshot {
  const project = path.resolve(projectRoot);
  const repositories = gitEntries(project);
  return {
    takenAt: Date.now(),
    existing: new Set([...protectedNamesPresent(project), ...repositories.names]),
    gitInode: exists(path.join(project, ".git"))?.ino ?? null,
    repositories: repositories.paths,
    complete: repositories.complete,
  };
}

/** What a command left behind: notes for the model, and warnings the user must see. */
export type CommandInspection = { notes: string[]; warnings: string[] };

/**
 * Where "work" subagents in the background get their worktrees: the sandbox's state folder, outside
 * the project and outside ~/.colmena (which file tools never write to without asking).
 */
export function subagentWorktreesDir(projectRoot: string, home: string = os.homedir()): string {
  return path.join(projectStateDir(path.resolve(projectRoot), home), "worktrees");
}

/** The sandbox's state folder for one project, where its caches, /tmp and quarantine live. */
function projectStateDir(project: string, home: string = os.homedir()): string {
  return path.join(
    defaultStateDir(home),
    "projects",
    crypto.createHash("sha256").update(project).digest("hex").slice(0, 16)
  );
}

/**
 * Everything below changes files a sandboxed command may still be touching (a background command
 * keeps running): it could swap a folder for a symlink between a check and a use. So, on Linux,
 * nothing is done by path. Each folder is opened component by component with O_NOFOLLOW from the
 * project's own descriptor, and every rename, read and write goes through /proc/self/fd/N/<name>,
 * which names that opened folder and nothing else.
 *
 * macOS has no /proc. There a folder is a path whose every component was checked with lstat to be a
 * real folder and not a symlink. A command still running could swap one in between the check and the
 * rename; that narrow window is accepted, since leaving the entry in place is the worse outcome (a
 * .vscode task or a git hook would run outside the sandbox the next time the user opens the folder).
 */
const DIR_FLAGS = fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW;
let hasProcFd = process.platform === "linux";

/** Tests only: runs the cleanup after a command as on macOS (by checked paths), or back (null). */
export function useProcFdForTests(value: boolean | null): void {
  hasProcFd = value ?? process.platform === "linux";
}

/** An opened folder: a descriptor on Linux, a checked path elsewhere. */
type DirRef = number | string;

/** A real subfolder `name` of an opened folder, never through a symlink; null otherwise. */
function openSubdir(dir: DirRef, name: string): DirRef | null {
  if (typeof dir === "number") {
    try {
      return fs.openSync(inDir(dir, name), DIR_FLAGS);
    } catch {
      return null;
    }
  }
  const next = path.join(dir, name);
  try {
    return fs.lstatSync(next).isDirectory() ? next : null;
  } catch {
    return null;
  }
}

function closeDir(dir: DirRef): void {
  if (typeof dir === "number") fs.closeSync(dir);
}

/** An open folder of the project, reached without following any symlink; null if one is in the way. */
function openProjectDir(project: string, relativeDir: string): DirRef | null {
  let dir: DirRef;
  if (hasProcFd) {
    try {
      dir = fs.openSync(project, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
    } catch {
      return null;
    }
  } else {
    try {
      dir = fs.realpathSync.native(project);
      if (!fs.statSync(dir).isDirectory()) return null;
    } catch {
      return null;
    }
  }
  for (const part of relativeDir.split(/[\\/]/).filter((item) => item && item !== ".")) {
    if (part === "..") {
      closeDir(dir);
      return null;
    }
    const next = openSubdir(dir, part);
    closeDir(dir);
    if (next === null) return null;
    dir = next;
  }
  return dir;
}

function inDir(dir: DirRef, name: string): string {
  return typeof dir === "number" ? `/proc/self/fd/${dir}/${name}` : path.join(dir, name);
}

function lstatIn(fd: DirRef, name: string): fs.Stats | null {
  try {
    return fs.lstatSync(inDir(fd, name));
  } catch {
    return null;
  }
}

function randomName(prefix: string): string {
  return `${prefix}${crypto.randomBytes(12).toString("hex")}`;
}

/**
 * Moves the entry `name` of an opened folder into the quarantine of the sandbox's own, keeping
 * `relative` as its path there. rename moves the entry itself, a link as a link. When the quarantine
 * is on another file system, the entry is renamed in place instead, under a name nothing reads:
 * nothing is copied and deleted, which a swap during the copy could turn against the user's files.
 * Returns where it went, or null when it could not be moved.
 */
function quarantineIn(project: string, fd: DirRef, name: string, relative: string, batch: string): string | null {
  const target = path.join(projectStateDir(project), "quarantine", batch, relative);
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    if (fs.existsSync(target)) return null;
    fs.renameSync(inDir(fd, name), target);
    return target;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") return null;
    try {
      const aside = randomName(".colmena-quarantined-");
      fs.renameSync(inDir(fd, name), inDir(fd, aside));
      return path.join(path.dirname(path.join(project, relative)), aside);
    } catch {
      return null;
    }
  }
}

/** Moves `relative` (a file or folder of the project) into quarantine. */
function quarantine(project: string, relative: string, batch: string): string | null {
  const fd = openProjectDir(project, path.dirname(relative));
  if (fd === null) return null;
  try {
    return quarantineIn(project, fd, path.basename(relative), relative, batch);
  } finally {
    closeDir(fd);
  }
}

/**
 * Git config keys that run nothing: what `git init` and `git clone` write. Everything else in a
 * repository a sandboxed command created is dropped, since git runs programs named in its config
 * (core.fsmonitor, core.hooksPath, core.sshCommand, aliases with "!", filter and diff drivers,
 * credential helpers...) the next time the user's own git touches that folder, outside the sandbox.
 */
const SAFE_GIT_CONFIG_KEYS = [
  /^core\.(repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks|autocrlf|eol|safecrlf)$/,
  /^remote\..+\.(url|pushurl|fetch|push|tagopt|prune)$/,
  /^branch\..+\.(remote|merge|rebase|pushremote)$/,
  /^user\.(name|email)$/,
  /^init\.defaultbranch$/,
  /^extensions\.(objectformat|refstorage)$/,
];

const MINIMAL_GIT_CONFIG = "[core]\n\trepositoryformatversion = 0\n\tbare = false\n";

/** Writes `content` as `name` in an opened folder: a new random name with O_EXCL, renamed over it. */
function replaceIn(fd: DirRef, name: string, content: string): void {
  const temporary = randomName(".colmena-");
  try {
    fs.writeFileSync(inDir(fd, temporary), content, { flag: "wx", mode: 0o644 });
    fs.renameSync(inDir(fd, temporary), inDir(fd, name));
  } finally {
    fs.rmSync(inDir(fd, temporary), { force: true });
  }
}

/** The text of a regular file of an opened folder, without following a link or waiting on a FIFO. */
function readRegularIn(fd: DirRef, name: string, maxBytes = 1_000_000): string | null {
  let file: number | undefined;
  try {
    file = fs.openSync(inDir(fd, name), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const stats = fs.fstatSync(file);
    if (!stats.isFile() || stats.size > maxBytes) return null;
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  } finally {
    if (file !== undefined) fs.closeSync(file);
  }
}

/** Rewrites a new repository's config keeping only SAFE_GIT_CONFIG_KEYS. Returns the dropped keys. */
function neutralizeGitConfig(project: string, gitFd: DirRef, relative: string, batch: string): string[] | null {
  const stats = lstatIn(gitFd, "config");
  if (!stats) return [];
  const text = stats.isFile() ? readRegularIn(gitFd, "config") : null;
  // A config that is a link, a FIFO or anything but a plain file is not read: it goes aside and the
  // repository gets the minimal config.
  if (text === null) {
    if (!quarantineIn(project, gitFd, "config", `${relative}/config`, batch)) return null;
    try {
      replaceIn(gitFd, "config", MINIMAL_GIT_CONFIG);
      return ["config (not a readable regular file)"];
    } catch {
      return null;
    }
  }
  // The copy is parsed and rebuilt in a folder of Colmena's own, which no sandboxed command reaches.
  let workDir: string | null = null;
  try {
    const stateDir = projectStateDir(project);
    fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    workDir = fs.mkdtempSync(path.join(stateDir, "git-config-"));
    const original = path.join(workDir, "original");
    const rewritten = path.join(workDir, "config");
    fs.writeFileSync(original, text, { flag: "wx", mode: 0o600 });
    const git = resolveExecutable("git", project);
    // Reading a config file with --file runs nothing and follows no include.
    const listed = spawnSync(git, ["config", "--file", original, "--null", "--list"], {
      encoding: "utf8",
      timeout: 5000,
    });
    if (listed.status !== 0 || typeof listed.stdout !== "string") return null;
    const entries = listed.stdout
      .split("\0")
      .filter(Boolean)
      .map((entry) => {
        const newline = entry.indexOf("\n");
        return newline === -1 ? [entry, ""] : [entry.slice(0, newline), entry.slice(newline + 1)];
      });
    const dropped = entries
      .filter(([key]) => !SAFE_GIT_CONFIG_KEYS.some((pattern) => pattern.test(key)))
      .map(([key]) => key);
    if (dropped.length === 0) return [];
    fs.writeFileSync(rewritten, "", { flag: "wx", mode: 0o600 });
    for (const [key, value] of entries) {
      if (!SAFE_GIT_CONFIG_KEYS.some((pattern) => pattern.test(key))) continue;
      const added = spawnSync(git, ["config", "--file", rewritten, "--add", key, value], { timeout: 5000 });
      if (added.status !== 0) return null;
    }
    const content = fs.readFileSync(rewritten, "utf8");
    if (!quarantineIn(project, gitFd, "config", `${relative}/config`, batch)) return null;
    replaceIn(gitFd, "config", content);
    return dropped;
  } catch {
    return null;
  } finally {
    if (workDir) fs.rmSync(workDir, { recursive: true, force: true });
  }
}

/**
 * Makes a repository a sandboxed command created harmless for the user's git: a .git file (which
 * points git at another folder) and the hooks, commondir and config.worktree of a .git folder go to
 * quarantine, and its config keeps only keys that run nothing. Objects and refs stay: the history is
 * the user's to keep. Returns what changed, or null when something could not be made safe.
 */
function neutralizeNewRepository(project: string, relative: string, batch: string): string[] | null {
  const parentFd = openProjectDir(project, path.dirname(relative));
  if (parentFd === null) return null;
  try {
    const name = path.basename(relative);
    const stats = lstatIn(parentFd, name);
    if (!stats) return [];
    if (!stats.isDirectory()) return quarantineIn(project, parentFd, name, relative, batch) ? [relative] : null;
    const gitFd = openSubdir(parentFd, name);
    if (gitFd === null) return null;
    try {
      const changed: string[] = [];
      let failed = false;
      const hooks = lstatIn(gitFd, "hooks");
      if (hooks && !hooks.isDirectory()) {
        // A hooks "folder" that is a link is moved as the link: its target is never entered.
        if (quarantineIn(project, gitFd, "hooks", `${relative}/hooks`, batch)) changed.push(`${relative}/hooks`);
        else failed = true;
      } else if (hooks) {
        let hooksFd: DirRef | null = null;
        try {
          hooksFd = openSubdir(gitFd, "hooks");
          if (hooksFd === null) throw new Error("hooks");
          for (const entry of fs.readdirSync(inDir(hooksFd, "."))) {
            if (entry.endsWith(".sample")) continue;
            if (quarantineIn(project, hooksFd, entry, `${relative}/hooks/${entry}`, batch))
              changed.push(`${relative}/hooks/${entry}`);
            else failed = true;
          }
        } catch {
          failed = true;
        } finally {
          if (hooksFd !== null) closeDir(hooksFd);
        }
      }
      for (const entry of ["commondir", "config.worktree"]) {
        if (!lstatIn(gitFd, entry)) continue;
        if (quarantineIn(project, gitFd, entry, `${relative}/${entry}`, batch)) changed.push(`${relative}/${entry}`);
        else failed = true;
      }
      const dropped = neutralizeGitConfig(project, gitFd, relative, batch);
      if (dropped === null) failed = true;
      else changed.push(...dropped.map((key) => `${relative}/config: ${key}`));
      return failed ? null : changed;
    } finally {
      closeDir(gitFd);
    }
  } catch {
    return null;
  } finally {
    closeDir(parentFd);
  }
}

/**
 * After a sandboxed command, foreground or background. Protected folders and files it created at the
 * project root (a .vscode task that runs on folder open, a .git/commondir that points git at another
 * config, a .code-workspace) are moved to quarantine: they did not exist before, so nothing of the
 * user's is lost. New Git repositories are never deleted, since one could hold real history; what in
 * them would run programs goes to quarantine, and they are reported to the user. It never throws: a
 * failure on one repository is reported and the next one is still checked. Notes are for the model.
 */
export function inspectAfterCommand(projectRoot: string, before: ProjectSnapshot): CommandInspection {
  const project = path.resolve(projectRoot);
  const notes: string[] = [];
  const warnings: string[] = [];
  const removed: string[] = [];
  const batch = `${new Date().toISOString().replace(/[:.]/g, "-")}-${crypto.randomBytes(4).toString("hex")}`;
  const quarantineDir = path.join(projectStateDir(project), "quarantine", batch);
  let after: { paths: Set<string>; names: Set<string>; complete: boolean };
  try {
    after = gitEntries(project);
  } catch {
    after = { paths: new Set(), names: new Set(), complete: false };
  }
  try {
    // Shallowest first: a name inside a folder that is moved aside goes with it.
    const present = [...new Set([...protectedNamesPresent(project), ...after.names])].sort(
      (a, b) => a.split("/").length - b.split("/").length
    );
    for (const relative of present) {
      // Inside a folder already moved aside in this pass: gone with it.
      if (removed.some((moved) => relative.startsWith(`${moved}/`))) continue;
      if (before.existing.has(relative) || writtenByFileTool(path.join(project, relative), before.takenAt)) continue;
      // A name in a subfolder counts as new only if it was created or moved during the command: its
      // change time (which a command cannot set back) is after the snapshot. Otherwise a snapshot cut
      // short in a large project could take the user's own folder for a new one (review round).
      if (relative.includes("/")) {
        const changed = lexistsStats(path.join(project, ...relative.split("/")))?.ctimeMs ?? Number.POSITIVE_INFINITY;
        if (changed < before.takenAt - 1000) continue;
      }
      if (quarantine(project, relative, batch)) removed.push(relative);
      else warnings.push(relative);
    }
  } catch {
    warnings.push("(colmena: protected folders could not all be checked)");
  }
  if (removed.length > 0) {
    notes.push(
      `[colmena] Removed ${removed.join(", ")} from the project (kept in ${quarantineDir}; renamed in place as .colmena-quarantined-* when that folder is on another disk): sandboxed commands may not create these, because git, editors or other tools would run programs from them outside the sandbox. If the user asked for one, create it with the write tool, which asks the user first.`
    );
  }
  if (!before.complete || !after.complete) {
    // A repository created past the limits would go unnoticed: say so instead of implying all is well.
    warnings.push(SANDBOX_WALK_INCOMPLETE);
    notes.push(
      "[colmena] The project is too large to check every folder for Git metadata this command may have created. The user has been told."
    );
  }
  const added = [...after.paths].filter((relative) => !before.repositories.has(relative));
  for (const relative of added) {
    let changed: string[] | null;
    try {
      changed = neutralizeNewRepository(project, relative, batch);
    } catch {
      changed = null;
    }
    // Reported whether or not anything was dropped: the user's git will work in this repository.
    warnings.push(relative);
    if (changed === null) {
      notes.push(
        `[colmena] This command created Git metadata at ${relative} that could not be made safe. The user has been warned not to run git there until they check it.`
      );
    } else if (changed.length > 0) {
      notes.push(
        `[colmena] This command created Git metadata at ${relative}. Settings and hooks that would run programs in the user's git were moved aside (${quarantineDir}): ${changed.slice(0, 8).join(", ")}.`
      );
    } else {
      notes.push(
        `[colmena] This command created Git metadata at ${relative}. The user has been told; explain why it was needed.`
      );
    }
  }
  const inode = exists(path.join(project, ".git"))?.ino ?? null;
  if (before.gitInode !== null && inode !== before.gitInode) {
    warnings.push(".git");
    notes.push("[colmena] The project's .git was replaced during this command. The user has been warned.");
  }
  return { notes, warnings };
}

/** Added to a failed sandboxed command's output. Written for the model, so it stays in English. */
export function sandboxFailureHint(network: boolean): string {
  const support = detectSandboxSupport();
  const seatbelt = support.available && support.kind === "seatbelt";
  return [
    "[colmena] This command ran in the sandbox: it can write only inside the project, a private /tmp and package caches of its own; ",
    "the home folder shows only toolchains and shell and git settings, read-only, so keys and tokens are not there",
    network ? "." : ', and the network is off because sideEffects did not include "network".',
    ' If it failed for one of these reasons, run it again with "network" in sideEffects (or "mutate-git-log" to change Git history), or, only if it truly needs files',
    ' outside the sandbox (for example git push with SSH keys), with "sandbox": false, which asks the user first.',
    ...(seatbelt
      ? [
          " On macOS the sandbox also keeps .git entries, hooks and config of any repository read-only, so git init and git clone inside the project need",
          ' "sandbox": false; and without "network" localhost is off too: if tests fail because they cannot reach a local server, tell the user that',
          ' setting "sandbox": { "allowLocalhost": true } in their user settings allows it.',
        ]
      : []),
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
