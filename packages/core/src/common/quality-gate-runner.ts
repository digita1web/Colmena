import { spawn } from "child_process";
import fs from "fs";
import crossSpawn from "cross-spawn";
import { childProcessEnv } from "./child-env";
import { resolveExecutable } from "./executable";
import { buildSandboxLaunch, detectSandboxSupport, sandboxProcessEnv, type ResolvedSandbox } from "./sandbox";
import { killProcessTree } from "./process-tree";
import { parseAislopReport, type QualityFinding } from "./quality-gate";

/** The JSON report of a scan is small; anything larger is not a report we can use. */
const MAX_REPORT_BYTES = 20 * 1024 * 1024;

export type QualityCheckResult =
  | { status: "ok"; findings: QualityFinding[] }
  /** The checker is not installed: the gate cannot review, and the session tells the user once. */
  | { status: "unavailable" }
  | { status: "failed"; reason: string };

export type QualityCheckRequest = {
  command: string;
  projectRoot: string;
  /** Files to check, relative to projectRoot with "/" separators. */
  files: readonly string[];
  timeoutMs: number;
  signal?: AbortSignal;
  /** When on and available, the checker runs in the sandbox: no network, the project read-only. */
  sandbox?: ResolvedSandbox;
};

/**
 * Starts the checker like child_process.spawn, but also on Windows, where npm installs it as a
 * .cmd shim that spawn without a shell cannot run; arguments are still escaped, never interpreted.
 */
/** The checker's absolute path, never one planted in the project (see resolveExecutable). */
export function resolveChecker(command: string, cwd: string | undefined, env: NodeJS.ProcessEnv = process.env): string {
  return resolveExecutable(command, cwd, env);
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

    // The checker reads the project's files and may read its configuration, so it gets no secrets
    // and, where the sandbox runs, no network and no way to change anything.
    const env: NodeJS.ProcessEnv = {
      ...sandboxProcessEnv(childProcessEnv(process.env)),
      AISLOP_NO_TELEMETRY: "1",
      DO_NOT_TRACK: "1",
      NO_COLOR: "1",
    };
    const support = request.sandbox?.enabled ? detectSandboxSupport() : null;
    const checker = resolveChecker(request.command, request.projectRoot, env);
    const launch =
      support?.available && fs.existsSync(checker)
        ? buildSandboxLaunch(
            {
              projectRoot: request.projectRoot,
              network: false,
              readOnlyProject: true,
              cwd: request.projectRoot,
              allowWrite: [],
              allowRead: request.sandbox?.allowRead,
              envNames: Object.keys(env),
              env,
              pathValue: env.PATH ?? "",
            },
            checker,
            buildAislopArgs(request.files),
            env
          )
        : null;
    const child = launch
      ? spawn(launch.file, launch.args, {
          cwd: request.projectRoot,
          stdio: ["ignore", "pipe", "ignore"],
          env: launch.env,
          detached: process.platform !== "win32",
        })
      : spawnChecker(request.command, buildAislopArgs(request.files), {
          cwd: request.projectRoot,
          shell: false,
          stdio: ["ignore", "pipe", "ignore"],
          env,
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
