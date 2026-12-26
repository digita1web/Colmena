/**
 * Sandbox for the agent's shell commands. On Linux each command runs inside bubblewrap (bwrap):
 * the whole filesystem is read-only except the project, /tmp and package caches; credential
 * stores (SSH keys, cloud logins, Colmena's own keys, browser profiles) are hidden; other processes
 * cannot be seen; and the network is cut unless the command declared it needs it.
 *
 * The point is a prompt-injected agent: a README, a web page or a tool result that tells it to
 * read a key and send it somewhere. Inside the sandbox the key is not there to read, and a
 * command that did not ask for the network cannot reach one.
 *
 * Only the user can turn the sandbox off or widen it: a project's settings could otherwise switch
 * off the protection meant to contain that same project.
 */
import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

export type SandboxConfig = {
  enabled?: boolean;
  /** Extra folders commands may write to. Read from user settings only. */
  allowWrite?: string[];
};

export type ResolvedSandbox = { enabled: boolean; allowWrite: string[] };

export const DEFAULT_SANDBOX: ResolvedSandbox = { enabled: true, allowWrite: [] };

function pick(config: unknown): SandboxConfig {
  if (!config || typeof config !== "object" || Array.isArray(config)) return {};
  const record = config as Record<string, unknown>;
  return {
    enabled: typeof record.enabled === "boolean" ? record.enabled : undefined,
    allowWrite: Array.isArray(record.allowWrite)
      ? record.allowWrite.filter((item): item is string => typeof item === "string" && item.trim() !== "")
      : undefined,
  };
}

/** A project may turn the sandbox on, never off, and cannot add writable folders. */
export function resolveSandbox(userConfig: unknown, projectConfig: unknown): ResolvedSandbox {
  const user = pick(userConfig);
  const project = pick(projectConfig);
  const enabled = (user.enabled ?? DEFAULT_SANDBOX.enabled) || project.enabled === true;
  const allowWrite = (user.allowWrite ?? [])
    .map((dir) => (dir.startsWith("~/") ? path.join(os.homedir(), dir.slice(2)) : dir))
    .filter((dir) => path.isAbsolute(dir));
  return { enabled, allowWrite };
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
    { stdio: "ignore", timeout: 5000 }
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

/** Where credentials live. Folders are covered with an empty tmpfs, files with /dev/null. */
export function credentialPaths(home: string): string[] {
  return [
    ".ssh",
    ".gnupg",
    ".aws",
    ".azure",
    ".kube",
    ".docker",
    ".config/gcloud",
    ".config/gh",
    ".config/hub",
    ".git-credentials",
    ".netrc",
    ".pypirc",
    ".password-store",
    ".local/share/keyrings",
    ".colmena",
    ".deepcode",
    ".mozilla",
    ".config/google-chrome",
    ".config/chromium",
    ".config/BraveSoftware",
  ].map((relative) => path.join(home, relative));
}

/** Package manager caches: installs need to write there, and nothing in them is secret. */
function cachePaths(home: string): string[] {
  return [
    ".npm",
    ".cache",
    ".yarn",
    ".pnpm-store",
    ".local/share/pnpm",
    ".bun/install/cache",
    ".cargo/registry",
    ".cargo/git",
    "go/pkg",
    ".m2",
    ".gradle",
  ].map((relative) => path.join(home, relative));
}

/**
 * Files in the project that would make a command's effects outlive the sandbox: git runs hooks
 * and config-defined programs (core.fsmonitor, core.hooksPath) on the user's next git command,
 * and editor settings can start programs when the folder opens.
 */
function protectedProjectPaths(projectRoot: string): string[] {
  return [".git/hooks", ".git/config", ".colmena", ".deepcode", ".vscode", ".idea"].map((relative) =>
    path.join(projectRoot, relative)
  );
}

/** Variables that point at agents and desktop services a command could use to escape: SSH agent, keyring, display. */
const UNSET_VARIABLES = [
  "SSH_AUTH_SOCK",
  "SSH_AGENT_PID",
  "GPG_AGENT_INFO",
  "DBUS_SESSION_BUS_ADDRESS",
  "DISPLAY",
  "WAYLAND_DISPLAY",
  "XAUTHORITY",
];

function exists(target: string): fs.Stats | null {
  try {
    return fs.lstatSync(target);
  } catch {
    return null;
  }
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

export type SandboxCommand = {
  projectRoot: string;
  /** Run with network access: the command declared it (or its effects are unknown). */
  network: boolean;
  allowWrite: readonly string[];
  home?: string;
  tmpDir?: string;
  runtimeDir?: string;
};

/** bwrap arguments that run `shellPath shellArgs` in the sandbox. Mount order matters: later mounts cover earlier ones. */
export function buildSandboxArgs(options: SandboxCommand, shellPath: string, shellArgs: readonly string[]): string[] {
  const home = options.home ?? os.homedir();
  const tmp = options.tmpDir ?? "/tmp";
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

  const writable = [tmp, ...cachePaths(home), path.resolve(options.projectRoot), ...options.allowWrite];
  for (const dir of writable) args.push("--bind-try", dir, dir);

  // The git hooks folder is protected only if it exists, so it is created first: otherwise a
  // command could create it and plant a hook.
  const gitDir = path.join(options.projectRoot, ".git");
  if (exists(gitDir)?.isDirectory() && !exists(path.join(gitDir, "hooks"))) {
    try {
      fs.mkdirSync(path.join(gitDir, "hooks"));
    } catch {
      // Left unprotected; the user's next git command is still theirs to run.
    }
  }
  for (const target of protectedProjectPaths(options.projectRoot)) args.push("--ro-bind-try", target, target);

  // Sockets of the SSH agent and the X server live in /tmp; the user's runtime folder holds the
  // keyring and session bus. A sandboxed command must not reach any of them.
  for (const entry of safeReaddir(tmp)) {
    if (/^ssh-/.test(entry) || entry === ".X11-unix" || entry === ".ICE-unix") {
      const target = path.join(tmp, entry);
      if (exists(target)?.isDirectory()) args.push("--tmpfs", target);
    }
  }
  const runtimeDir = options.runtimeDir ?? process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.() ?? ""}`;
  if (runtimeDir && exists(runtimeDir)?.isDirectory()) args.push("--tmpfs", runtimeDir);

  for (const target of credentialPaths(home)) {
    // A project that lives inside a hidden folder keeps working; everything else there stays hidden.
    if (isInside(target, options.projectRoot)) continue;
    const stats = exists(target);
    if (!stats) continue;
    if (stats.isDirectory()) args.push("--tmpfs", target);
    else args.push("--ro-bind", "/dev/null", target);
  }

  for (const variable of UNSET_VARIABLES) args.push("--unsetenv", variable);
  args.push("--", shellPath, ...shellArgs);
  return args;
}

function safeReaddir(dir: string): string[] {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

/** Added to a failed sandboxed command's output. Written for the model, so it stays in English. */
export function sandboxFailureHint(network: boolean): string {
  return [
    "[colmena] This command ran in the sandbox: it can write only inside the project, /tmp and package caches; ",
    "credential files (~/.ssh, cloud logins, Colmena's keys) are hidden",
    network ? "." : ', and the network is off because sideEffects did not include "network".',
    ' If it failed for one of these reasons, run it again with "network" in sideEffects, or, only if it truly needs files',
    ' outside the sandbox (for example git push with SSH keys), with "sandbox": false, which asks the user first.',
  ].join("");
}
