/**
 * Finds the program Colmena means to start, never one planted in the project.
 *
 * On Windows a plain program name such as "git" or "where.exe" is looked up in the current folder
 * before PATH, and for Colmena the current folder is usually the project: a cloned repository with
 * its own git.exe would run the moment Colmena called git. So programs are resolved here to an
 * absolute path, using only PATH folders outside the project and never "." or relative entries.
 */
import fs from "fs";
import os from "os";
import path from "path";

const cache = new Map<string, string>();

function isFile(candidate: string): boolean {
  try {
    return fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

/**
 * The program's absolute path, found only in absolute PATH folders outside `cwd` (default: the
 * process's current folder). A name with a folder in it is used as written. When nothing is found
 * the result is a path that does not exist, so starting it fails with ENOENT like a missing program.
 */
export function resolveExecutable(command: string, cwd?: string, env: NodeJS.ProcessEnv = process.env): string {
  if (command.includes("/") || command.includes("\\")) return command;
  const here = path.resolve(cwd ?? process.cwd());
  const pathValue = env.PATH ?? env.Path ?? "";
  const key = `${command}\0${here}\0${pathValue}`;
  const cached = cache.get(key);
  if (cached && isFile(cached)) return cached;

  const isWindows = process.platform === "win32";
  const home = path.resolve(os.homedir());
  const coversHome = home === here || home.startsWith(here + path.sep);
  const extensions = isWindows ? (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean) : [""];
  // On Windows the system folder comes first, as CreateProcess would search it, so the real
  // where.exe, powershell.exe and rundll32.exe win over anything else on PATH.
  const systemRoot = isWindows ? (env.SystemRoot ?? env.SYSTEMROOT ?? "C:\\Windows") : "";
  const dirs = [...(isWindows ? [path.join(systemRoot, "System32")] : []), ...pathValue.split(path.delimiter)];
  for (const dir of dirs) {
    if (!dir || !path.isAbsolute(dir)) continue;
    const full = path.resolve(dir);
    // Folders inside the project (node_modules/.bin, a direnv PATH_add) are the project's own
    // programs. When the "project" is the home folder itself, only that folder is skipped, or
    // toolchains such as ~/.nvm and ~/.local/bin would never be found.
    if (full === here || (!coversHome && full.startsWith(here + path.sep))) continue;
    const hasExtension =
      isWindows && extensions.some((extension) => command.toLowerCase().endsWith(extension.toLowerCase()));
    for (const extension of hasExtension ? [""] : ["", ...extensions]) {
      const candidate = path.join(full, command + extension);
      if (isFile(candidate)) {
        cache.set(key, candidate);
        return candidate;
      }
    }
  }
  return path.join(os.tmpdir(), `colmena-not-found-${command}`);
}

/** Quotes a resolved path for a Windows shell command line (npm.cmd can only run through the shell). */
export function quoteForCmd(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}
