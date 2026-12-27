import { childProcessEnv } from "./child-env";
import { execFileSync, spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as pathWin32 from "path/win32";
import { resolveExecutable } from "./executable";

const WINDOWS_GIT_LOCATIONS = ["C:\\Program Files\\Git\\cmd\\git.exe", "C:\\Program Files (x86)\\Git\\cmd\\git.exe"];
const WINDOWS_BASH_LOCATIONS = ["C:\\Program Files\\Git\\bin\\bash.exe", "C:\\Program Files (x86)\\Git\\bin\\bash.exe"];

const NUL_REDIRECT_REGEX = /(\d?&?>+\s*)[Nn][Uu][Ll](?=\s|$|[|&;)\n])/g;
let cachedGitBashPath: string | null = null;

export type ShellKind = "bash" | "zsh" | "unknown";

type WindowsGitBashLookup = {
  findExecutableCandidates: (executable: string) => string[];
  findGitExecPath: () => string | null;
  existsSync: (candidate: string) => boolean;
};

export function setShellIfWindows(): void {
  if (process.platform !== "win32") {
    return;
  }
  process.env.SHELL = findGitBashPath();
}

export function findGitBashPath(): string {
  if (cachedGitBashPath) {
    return cachedGitBashPath;
  }

  const bashPath = resolveWindowsGitBashPath({
    findExecutableCandidates: findAllWindowsExecutableCandidates,
    findGitExecPath,
    existsSync: fs.existsSync,
  });
  if (bashPath) {
    cachedGitBashPath = bashPath;
    return bashPath;
  }

  throw new Error(
    "Colmena on Windows requires Git Bash. Install Git for Windows, or ensure Git's bash.exe is available in PATH."
  );
}

export function resolveWindowsGitBashPath(lookup: WindowsGitBashLookup): string | null {
  return firstExistingWindowsPath(
    [
      ...lookup.findExecutableCandidates("bash"),
      ...WINDOWS_BASH_LOCATIONS,
      ...gitExecPathToBashCandidates(lookup.findGitExecPath()),
      ...lookup.findExecutableCandidates("git").flatMap(gitExecutableToBashCandidates),
    ],
    lookup.existsSync
  );
}

export function resolveShellPath(): string {
  if (process.platform === "win32") {
    return findGitBashPath();
  }

  const envShell = process.env.SHELL;
  if (envShell && getShellKind(envShell) !== "unknown") {
    // A bare name ("bash") would be looked up on PATH, where a project folder could come first.
    return path.isAbsolute(envShell) ? envShell : resolveExecutable(envShell);
  }
  return "/bin/bash";
}

export function getShellKind(shellPath: string): ShellKind {
  const executable = shellPath.replace(/\\/g, "/").split("/").pop()?.toLowerCase() ?? "";
  if (executable === "bash" || executable === "bash.exe") {
    return "bash";
  }
  if (executable === "zsh" || executable === "zsh.exe") {
    return "zsh";
  }
  return "unknown";
}

const rcPathCache = new Map<string, string>();

/**
 * The PATH the user's shell rc file builds, computed outside the sandbox so the rc file itself (which
 * often exports keys) never has to be visible inside. Cached per shell, HOME and starting PATH; the
 * starting PATH is returned when the rc file cannot be read or takes too long.
 */
export function shellRcPath(shellPath: string, env: NodeJS.ProcessEnv): string {
  const startPath = env.PATH ?? "";
  const key = `${shellPath}\0${env.HOME ?? ""}\0${startPath}`;
  const cached = rcPathCache.get(key);
  if (cached !== undefined) return cached;
  const init = buildShellInitCommand(shellPath, { pathOnly: true });
  let result = startPath;
  if (init) {
    const marker = "__COLMENA_RC_PATH__";
    const probe = spawnSync(shellPath, ["-c", `${init}; printf '\\n${marker}%s' "$PATH"`], {
      // From the home folder: an rc file that reads files relative to where it starts must not read
      // the project's.
      cwd: env.HOME || os.homedir(),
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
    });
    const index = typeof probe.stdout === "string" ? probe.stdout.lastIndexOf(marker) : -1;
    if (probe.status === 0 && index !== -1) result = probe.stdout.slice(index + marker.length).trim() || startPath;
  }
  rcPathCache.set(key, result);
  return result;
}

/**
 * Loads the user's shell rc file before a command. With `pathOnly` (inside the sandbox) the rc runs
 * in a subshell and only the PATH it builds comes back: an rc that exports a token must not put it
 * back into a command the sandbox stripped of secrets.
 */
export function buildShellInitCommand(shellPath: string, options: { pathOnly?: boolean } = {}): string | null {
  const load = (variable: string, file: string) => {
    const ref = `"$${variable}"`;
    if (!options.pathOnly) return [`${variable}="${file}"`, `if [ -f ${ref} ]; then { . ${ref}; } >/dev/null 2>&1; fi`];
    return [
      `${variable}="${file}"`,
      `if [ -f ${ref} ]; then __COLMENA_PATH="$( { . ${ref}; } >/dev/null 2>&1 </dev/null; printf '%s' "$PATH" )" && export PATH="$__COLMENA_PATH"; unset __COLMENA_PATH; fi`,
    ];
  };
  switch (getShellKind(shellPath)) {
    case "zsh":
      return load("ZSHRC", "${ZDOTDIR:-$HOME}/.zshrc").join("; ");
    case "bash":
      return load("BASHRC", "${BASH_ENV:-$HOME/.bashrc}").join("; ");
    default:
      return null;
  }
}

export function buildDisableExtglobCommand(shellPath: string): string | null {
  switch (getShellKind(shellPath)) {
    case "bash":
      return "shopt -u extglob 2>/dev/null || true";
    case "zsh":
      return "setopt NO_EXTENDED_GLOB 2>/dev/null || true";
    default:
      return null;
  }
}

export function rewriteWindowsNullRedirect(command: string): string {
  return command.replace(NUL_REDIRECT_REGEX, "$1/dev/null");
}

export function windowsPathToPosixPath(windowsPath: string): string {
  if (windowsPath.startsWith("\\\\")) {
    return windowsPath.replace(/\\/g, "/");
  }

  const driveMatch = windowsPath.match(/^([A-Za-z]):[/\\]/);
  if (driveMatch) {
    const driveLetter = driveMatch[1].toLowerCase();
    return `/${driveLetter}${windowsPath.slice(2).replace(/\\/g, "/")}`;
  }

  return windowsPath.replace(/\\/g, "/");
}

export function posixPathToWindowsPath(posixPath: string): string {
  if (posixPath.startsWith("//")) {
    return posixPath.replace(/\//g, "\\");
  }

  const cygdriveMatch = posixPath.match(/^\/cygdrive\/([A-Za-z])(\/|$)/);
  if (cygdriveMatch) {
    const driveLetter = cygdriveMatch[1].toUpperCase();
    const rest = posixPath.slice(`/cygdrive/${cygdriveMatch[1]}`.length);
    return `${driveLetter}:${(rest || "\\").replace(/\//g, "\\")}`;
  }

  const driveMatch = posixPath.match(/^\/([A-Za-z])(\/|$)/);
  if (driveMatch) {
    const driveLetter = driveMatch[1].toUpperCase();
    const rest = posixPath.slice(2);
    return `${driveLetter}:${(rest || "\\").replace(/\//g, "\\")}`;
  }

  return posixPath.replace(/\//g, "\\");
}

export function toNativeCwd(shellCwd: string): string {
  if (process.platform !== "win32") {
    return shellCwd;
  }
  return posixPathToWindowsPath(shellCwd);
}

export function buildShellEnv(shellPath: string, extraEnv: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...childProcessEnv(process.env, extraEnv),
    SHELL: shellPath,
    GIT_EDITOR: "true",
  };

  if (process.platform === "win32") {
    const tmpdir = windowsPathToPosixPath(os.tmpdir());
    env.TMPDIR = tmpdir;
    env.TMPPREFIX = path.posix.join(tmpdir, "zsh");
  }

  return env;
}

function findAllWindowsExecutableCandidates(executable: string): string[] {
  const extraCandidates =
    executable === "git" ? WINDOWS_GIT_LOCATIONS : executable === "bash" ? WINDOWS_BASH_LOCATIONS : [];

  try {
    const output = execFileSync(resolveExecutable("where.exe"), [executable], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });
    let whereResults = output
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (executable === "bash") {
      // Skip WSL's deprecated bash.exe launcher (C:\Windows\System32\bash.exe).
      // It would start commands inside the Linux distro instead of the Windows host,
      // breaking all path translations and tool invocations.
      whereResults = whereResults.filter((candidate) => !/system32[\\/]bash\.exe$/i.test(candidate));
    }
    return filterWindowsExecutableCandidates([...whereResults, ...extraCandidates]);
  } catch {
    return filterWindowsExecutableCandidates(extraCandidates);
  }
}

function findGitExecPath(): string | null {
  try {
    const output = execFileSync(resolveExecutable("git"), ["--exec-path"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    }).trim();
    return output || null;
  } catch {
    return null;
  }
}

function gitExecPathToBashCandidates(execPath: string | null): string[] {
  if (!execPath) {
    return [];
  }

  const normalized = execPath.replace(/\//g, "\\");
  return [
    pathWin32.join(normalized, "..", "..", "..", "bin", "bash.exe"),
    pathWin32.join(normalized, "..", "..", "bin", "bash.exe"),
  ];
}

function gitExecutableToBashCandidates(gitPath: string): string[] {
  return [pathWin32.join(gitPath, "..", "..", "bin", "bash.exe"), pathWin32.join(gitPath, "..", "bin", "bash.exe")];
}

function firstExistingWindowsPath(candidates: string[], existsSync: (candidate: string) => boolean): string | null {
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const normalized = pathWin32.resolve(candidate);
    const key = normalized.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    if (getShellKind(normalized) === "bash" && existsSync(normalized)) {
      return normalized;
    }
  }
  return null;
}

function filterWindowsExecutableCandidates(candidates: string[]): string[] {
  const cwd = process.cwd().toLowerCase();
  const seen = new Set<string>();
  const results: string[] = [];

  for (const candidate of candidates) {
    const normalized = path.resolve(candidate).toLowerCase();
    const candidateDir = path.dirname(normalized).toLowerCase();
    if (candidateDir === cwd || normalized.startsWith(`${cwd}${path.sep}`)) {
      continue;
    }
    if (!seen.has(normalized) && fs.existsSync(candidate)) {
      seen.add(normalized);
      results.push(candidate);
    }
  }

  return results;
}
