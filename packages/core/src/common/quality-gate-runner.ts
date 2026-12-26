import fs from "fs";
import os from "os";
import path from "path";
import crossSpawn from "cross-spawn";
import { killProcessTree } from "./process-tree";
import { parseAislopReport, type QualityFinding } from "./quality-gate";

/** The JSON report of a scan is small; anything larger is not a report we can use. */
const MAX_REPORT_BYTES = 20 * 1024 * 1024;

export type QualityCheckResult =
  | { status: "ok"; findings: QualityFinding[] }
  /** The checker is not installed: the gate turns itself off quietly. */
  | { status: "unavailable" }
  | { status: "failed"; reason: string };

export type QualityCheckRequest = {
  command: string;
  projectRoot: string;
  /** Files to check, relative to projectRoot with "/" separators. */
  files: readonly string[];
  timeoutMs: number;
  signal?: AbortSignal;
};

/**
 * Starts the checker like child_process.spawn, but also on Windows, where npm installs it as a
 * .cmd shim that spawn without a shell cannot run; arguments are still escaped, never interpreted.
 */
/**
 * The checker's absolute path, found only in PATH folders outside the working directory. On Windows a
 * plain program name is otherwise looked up in the current folder first, which here is the project:
 * an `aislop.cmd` in a cloned repository would run. A name with a folder in it is used as written.
 * Returns a path that does not exist when nothing is found, so the spawn fails with ENOENT as before.
 */
export function resolveChecker(command: string, cwd: string | undefined, env: NodeJS.ProcessEnv = process.env): string {
  if (command.includes("/") || command.includes("\\")) return command;
  const here = path.resolve(cwd ?? process.cwd());
  const isWindows = process.platform === "win32";
  const extensions = isWindows ? (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean) : [""];
  for (const dir of (env.PATH ?? env.Path ?? "").split(path.delimiter)) {
    if (!dir || dir === ".") continue;
    const full = path.resolve(dir);
    if (full === here || full.startsWith(here + path.sep)) continue;
    for (const extension of ["", ...extensions]) {
      const candidate = path.join(full, command + extension);
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {
        // Not here.
      }
    }
  }
  return path.join(os.tmpdir(), `colmena-not-found-${command}`);
}

export const spawnChecker = ((command: string, args: string[], options: Parameters<typeof crossSpawn>[2] = {}) =>
  crossSpawn(resolveChecker(command, options?.cwd?.toString()), args, options)) as typeof crossSpawn;
export const spawnCheckerSync = ((
  command: string,
  args: string[],
  options: Parameters<typeof crossSpawn.sync>[2] = {}
) => crossSpawn.sync(resolveChecker(command, options?.cwd?.toString()), args, options)) as typeof crossSpawn.sync;

/** aislop arguments: JSON output, limited to the given files. */
export function buildAislopArgs(files: readonly string[]): string[] {
  return ["scan", ".", "--json", ...files.flatMap((file) => ["--include", file])];
}

/**
 * Runs the checker without a shell (arguments are never interpreted) and with its telemetry off:
 * Colmena must not send anything about the user's project to a third party.
 */
export function runQualityCheck(request: QualityCheckRequest): Promise<QualityCheckResult> {
  return new Promise((resolve) => {
    let settled = false;
    let stdout = "";
    let overflow = false;
    const finish = (result: QualityCheckResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      request.signal?.removeEventListener("abort", abort);
      resolve(result);
    };

    const child = spawnChecker(request.command, buildAislopArgs(request.files), {
      cwd: request.projectRoot,
      shell: false,
      stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env, AISLOP_NO_TELEMETRY: "1", DO_NOT_TRACK: "1", NO_COLOR: "1" },
    });
    const stop = () => {
      if (typeof child.pid === "number") killProcessTree(child.pid, "SIGTERM", { killGroupOnNonWindows: false });
      else child.kill();
    };
    const abort = () => {
      stop();
      finish({ status: "failed", reason: "cancelled" });
    };
    const timer = setTimeout(() => {
      stop();
      finish({ status: "failed", reason: `timed out after ${request.timeoutMs} ms` });
    }, request.timeoutMs);
    request.signal?.addEventListener("abort", abort, { once: true });

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      if (stdout.length + chunk.length > MAX_REPORT_BYTES) {
        overflow = true;
        stop();
        return;
      }
      stdout += chunk;
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      finish(error.code === "ENOENT" ? { status: "unavailable" } : { status: "failed", reason: error.message });
    });
    child.on("close", () => {
      if (overflow) {
        finish({ status: "failed", reason: "report too large" });
        return;
      }
      // aislop exits non-zero when it finds problems, so the report, not the exit code, decides.
      try {
        finish({ status: "ok", findings: parseAislopReport(JSON.parse(stdout)) });
      } catch {
        finish({ status: "failed", reason: "output was not a JSON report" });
      }
    });
  });
}
