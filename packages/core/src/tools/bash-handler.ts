import { bindProcessAbort } from "../common/process-abort";
import { spawn } from "child_process";
import { randomUUID } from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { DEFAULT_BASH_TIMEOUT_MS, clampBashTimeoutMs } from "../common/bash-timeout";
import { killProcessTree } from "../common/process-tree";
import {
  buildSandboxArgs,
  sandboxProcessEnv,
  detectSandboxSupport,
  inspectAfterCommand,
  sandboxFailureHint,
  snapshotProject,
} from "../common/sandbox";
import { parseBashSideEffects } from "../common/permissions";
import type { ProcessTimeoutControl, ProcessTimeoutInfo, ToolExecutionContext, ToolExecutionResult } from "./executor";
import {
  shellRcPath,
  buildDisableExtglobCommand,
  buildShellEnv,
  buildShellInitCommand,
  resolveShellPath,
  rewriteWindowsNullRedirect,
  toNativeCwd,
} from "../common/shell-utils";

// Long output keeps its head and tail: errors, stack traces and test summaries usually sit at the end.
const MAX_OUTPUT_CHARS = 16_000;
const OUTPUT_HEAD_CHARS = 6_000;
const OUTPUT_TAIL_CHARS = MAX_OUTPUT_CHARS - OUTPUT_HEAD_CHARS;
const MAX_CAPTURE_CHARS = 10 * 1024 * 1024;
const BACKGROUND_OUTPUT_DIR = path.join(os.tmpdir(), "colmena-background");
const FULL_OUTPUT_DIR = path.join(os.tmpdir(), "colmena-output");
const TRAILING_BACKGROUND_OPERATOR_PATTERN = /(^|[^\\&])\s*&\s*$/;
const MARKER_PREFIX = "__DEEPCODE_PWD__";
const MARKER_SUFFIX = "__";
const sessionWorkingDirs = new Map<string, string>();
// Process completion and output EOF are separate: descendants may retain pipes.
// Bound output draining after exit, and completion after a timeout kill attempt.
const IO_DRAIN_TIMEOUT_MS = 2_000;
const HELD_PIPE_NOTE =
  "[deepcode] Output streams did not close within the drain deadline; later output may not have been collected. Use run_in_background: true for detached work.";

export function clearSessionWorkingDir(sessionId: string): void {
  if (!sessionId) {
    return;
  }
  sessionWorkingDirs.delete(sessionId);
}

type ToolCommandResult = {
  ok: boolean;
  output: string;
  cwd: string | null;
  exitCode: number | null;
  signal: string | null;
  truncated: boolean;
  fullOutputPath?: string;
  shellPath?: string;
  startCwd?: string;
  timedOut?: boolean;
  timeoutMs?: number;
  deadlineAt?: string;
};

export async function handleBashTool(
  args: Record<string, unknown>,
  context: ToolExecutionContext
): Promise<ToolExecutionResult> {
  context.signal?.throwIfAborted();
  const rawCommand = typeof args.command === "string" ? args.command : "";
  const runInBackground = isTrue(args.run_in_background);
  const command = runInBackground ? stripTrailingBackgroundOperator(rawCommand) : rawCommand;
  if (!command.trim()) {
    return {
      ok: false,
      name: "bash",
      error: 'Missing required "command" string.',
    };
  }

  const startCwd = getSessionCwd(context.sessionId, context.projectRoot);
  const { shellPath, shellArgs, marker } = buildShellCommand(command, willSandbox(args, context));
  const launch = planLaunch(shellPath, shellArgs, args, context, startCwd);

  if (runInBackground) {
    return startBackgroundShellCommand(shellPath, launch, startCwd, command, marker, context);
  }

  const before = launch.sandboxed ? snapshotProject(context.projectRoot) : null;
  const execution = await executeShellCommand(shellPath, launch, startCwd, command, context);
  const inspection = before ? inspectAfterCommand(context.projectRoot, before) : { notes: [], warnings: [] };
  // A background command still running may have created something before this command's snapshot,
  // which this inspection alone would take for the project's: check against its own snapshot too.
  if (before) {
    const background = inspectRunningBackground(context.projectRoot);
    inspection.notes.push(...background.notes);
    inspection.warnings.push(...background.warnings);
  }
  const sandboxNotes = inspection.notes;
  context.signal?.throwIfAborted();
  const result = buildToolCommandResult(
    execution.stdout,
    execution.stderr,
    marker,
    execution.exitCode,
    execution.signal,
    shellPath,
    startCwd,
    execution.timedOut,
    execution.timeoutMs,
    execution.deadlineAtMs
  );
  if (execution.outputDrainTimedOut) {
    result.output = `${result.output}${result.output && !result.output.endsWith("\n") ? "\n" : ""}${HELD_PIPE_NOTE}`;
  }
  updateSessionCwd(context.sessionId, startCwd, result.cwd);
  if (sandboxNotes.length > 0) {
    result.output = `${result.output}${result.output && !result.output.endsWith("\n") ? "\n" : ""}${sandboxNotes.join("\n")}`;
  }

  if (execution.timedOut || execution.error || result.exitCode !== 0 || result.signal !== null) {
    if (launch.sandboxed && !execution.timedOut) {
      result.output = `${result.output}${result.output && !result.output.endsWith("\n") ? "\n" : ""}${sandboxFailureHint(launch.network)}`;
    }
    const errorMessage = buildErrorMessage(result.exitCode, result.signal, execution.error, execution.timedOut);
    return withSandboxWarnings(formatResult({ ...result, ok: false }, "bash", errorMessage), inspection.warnings);
  }

  return withSandboxWarnings(formatResult(result, "bash"), inspection.warnings);
}

/** Paths a sandboxed command created that the user must hear about; the session shows them. */
function withSandboxWarnings(result: ToolExecutionResult, warnings: string[]): ToolExecutionResult {
  return warnings.length > 0 ? { ...result, metadata: { ...result.metadata, sandbox_warnings: warnings } } : result;
}

/** Background commands still running, so what they leave can be checked when Colmena closes. */
const unfinishedBackground = new Map<string, { projectRoot: string; before: ReturnType<typeof snapshotProject> }>();

/** Inspects what the background commands still running in a project have left so far. */
function inspectRunningBackground(projectRoot: string): { notes: string[]; warnings: string[] } {
  const notes: string[] = [];
  const warnings: string[] = [];
  for (const pending of unfinishedBackground.values()) {
    if (pending.projectRoot !== projectRoot) continue;
    const inspection = inspectAfterCommand(pending.projectRoot, pending.before);
    notes.push(...inspection.notes);
    for (const warning of inspection.warnings) if (!warnings.includes(warning)) warnings.push(warning);
  }
  return { notes, warnings };
}

/**
 * Checks what background commands that are still running have left so far, as their own close
 * handler would. Called when a session is disposed: the commands die with Colmena (bwrap's
 * --die-with-parent) and would otherwise never be inspected. Returns the paths to warn about.
 */
export function inspectUnfinishedBackgroundCommands(): string[] {
  const warnings: string[] = [];
  for (const [id, pending] of unfinishedBackground) {
    warnings.push(...inspectAfterCommand(pending.projectRoot, pending.before).warnings);
    unfinishedBackground.delete(id);
  }
  return warnings;
}

/** `env`, when set, replaces the shell environment: the filtered one bwrap must start with. */
type Launch = { file: string; args: string[]; sandboxed: boolean; network: boolean; env?: NodeJS.ProcessEnv };

/** Whether planLaunch will run the command in the sandbox. */
function willSandbox(args: Record<string, unknown>, context: ToolExecutionContext): boolean {
  const policy = context.sandbox;
  if (!policy?.enabled || args.sandbox === false || args.sandbox === "false") return false;
  return detectSandboxSupport().available;
}

/**
 * The program to start: the shell itself, or bwrap running the shell when the sandbox is on and
 * available. The command gets the network only when it declared "network" (or unknown effects)
 * in sideEffects; `"sandbox": false` runs it outside, which the permission check asks the user about.
 */
function planLaunch(
  shellPath: string,
  shellArgs: string[],
  args: Record<string, unknown>,
  context: ToolExecutionContext,
  cwd: string
): Launch {
  const policy = context.sandbox;
  const outside = { file: shellPath, args: shellArgs, sandboxed: false, network: true };
  if (!policy || !willSandbox(args, context)) return outside;
  const declared = parseBashSideEffects(args.sideEffects);
  const network = declared.includes("network") || declared.includes("unknown");
  const gitWrite = declared.includes("mutate-git-log") || declared.includes("unknown");
  const env = buildShellEnv(shellPath, context.createOpenAIClient?.().env ?? {});
  // The rc file is not visible inside; the PATH it builds (nvm, pyenv...) is computed outside.
  env.PATH = shellRcPath(shellPath, env);
  const sandboxArgs = buildSandboxArgs(
    {
      projectRoot: context.projectRoot,
      network,
      gitWrite,
      readOnlyProject: policy.readOnlyProject,
      cwd,
      allowWrite: policy.readOnlyProject ? [] : policy.allowWrite,
      allowRead: policy.allowRead,
      envNames: Object.keys(env),
      env,
      pathValue: env.PATH ?? "",
    },
    shellPath,
    shellArgs
  );
  const support = detectSandboxSupport();
  // The absolute path found when the sandbox was probed, never a "bwrap" looked up on PATH now.
  const bwrap = support.available ? support.command : "bwrap";
  return { file: bwrap, args: sandboxArgs, sandboxed: true, network, env: sandboxProcessEnv(env) };
}

function isTrue(value: unknown): boolean {
  return value === true || value === "true";
}

function stripTrailingBackgroundOperator(command: string): string {
  return command.replace(TRAILING_BACKGROUND_OPERATOR_PATTERN, "$1").trimEnd();
}

function getSessionCwd(sessionId: string, fallback: string): string {
  const stored = sessionWorkingDirs.get(sessionId);
  if (stored && isUsableCwd(stored)) {
    return stored;
  }
  // If the stored cwd is no longer valid (e.g. Git Bash's virtual /tmp path does not exist after Windows conversion),
  // fall back to projectRoot and clear the stale entry to prevent spawn ENOENT errors from breaking the bash tool.
  if (stored) {
    sessionWorkingDirs.delete(sessionId);
  }
  return fallback;
}

function updateSessionCwd(sessionId: string, fallback: string, cwd: string | null): void {
  const nextCwd = cwd ?? fallback;
  // Only store valid directories; an invalid cwd (e.g. Git Bash's /tmp converted to \tmp) would cause the next spawn to fail.
  if (isUsableCwd(nextCwd)) {
    sessionWorkingDirs.set(sessionId, nextCwd);
  } else {
    sessionWorkingDirs.delete(sessionId);
  }
}

function isUsableCwd(cwd: string): boolean {
  if (!cwd) {
    return false;
  }
  try {
    return fs.statSync(cwd).isDirectory();
  } catch {
    return false;
  }
}

function buildShellCommand(
  command: string,
  sandboxed = false
): {
  shellPath: string;
  shellArgs: string[];
  marker: string;
} {
  const shellPath = resolveShellPath();
  const { marker, token } = buildMarker();
  // Inside the sandbox the rc file is not mounted: its PATH arrives already computed (shellRcPath).
  const initCommand = sandboxed ? null : buildShellInitCommand(shellPath);
  const disableExtglobCommand = buildDisableExtglobCommand(shellPath);
  const normalizedCommand = rewriteWindowsNullRedirect(command);
  // Git Bash mounts such as /tmp and /usr cannot be mapped by replacing
  // separators or drive prefixes. Ask Bash for the native path while it is alive.
  const cwdExpression = process.platform === "win32" ? '"$(builtin pwd -W)"' : '"$PWD"';
  const wrappedParts = [];
  if (initCommand) {
    wrappedParts.push(initCommand);
  }
  if (disableExtglobCommand) {
    wrappedParts.push(disableExtglobCommand);
  }
  wrappedParts.push(
    normalizedCommand,
    "__DEEPCODE_STATUS__=$?",
    // The token is passed as a separate argument so the full marker never appears in the command text (argv, `set -x`).
    `printf '${MARKER_PREFIX}%s${MARKER_SUFFIX}%s\\n' "${token}" ${cwdExpression}`,
    "exit $__DEEPCODE_STATUS__"
  );
  const wrappedCommand = `{ ${wrappedParts.join("; ")}; } < /dev/null`;
  return { shellPath, shellArgs: ["-c", wrappedCommand], marker };
}

async function executeShellCommand(
  shellPath: string,
  launch: Launch,
  cwd: string,
  command: string,
  context: ToolExecutionContext
): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: string | null;
  error?: string;
  timedOut: boolean;
  timeoutMs: number;
  deadlineAtMs: number;
  outputDrainTimedOut: boolean;
}> {
  context.signal?.throwIfAborted();
  return new Promise((resolve) => {
    const detached = process.platform !== "win32";
    const configuredEnv = context.createOpenAIClient?.().env ?? {};
    const minTimeoutMs = context.bashMinTimeoutMs;
    const initialTimeoutMs = clampBashTimeoutMs(context.bashTimeoutMs ?? DEFAULT_BASH_TIMEOUT_MS, minTimeoutMs);
    const startedAtMs = Date.now();
    let timeoutMs = initialTimeoutMs;
    let deadlineAtMs = startedAtMs + timeoutMs;
    let timedOut = false;
    let settled = false;
    let childExit: { code: number | null; signal: string | null } | null = null;
    let stdout = "";
    let stderr = "";
    let error: string | undefined;
    let timeoutControlRegistered = false;
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
    const child = spawn(launch.file, launch.args, {
      cwd,
      env: launch.env ?? buildShellEnv(shellPath, configuredEnv),
      detached,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    bindProcessAbort(child, context.signal);
    const pid = child.pid;

    const getTimeoutInfo = (): ProcessTimeoutInfo => ({
      timeoutMs,
      startedAtMs,
      deadlineAtMs,
      timedOut,
    });
    const stopTimeoutTimer = () => {
      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
    };
    let forceSettleTimer: ReturnType<typeof setTimeout> | null = null;
    const cancelForceSettleTimer = () => {
      if (forceSettleTimer) {
        clearTimeout(forceSettleTimer);
        forceSettleTimer = null;
      }
    };
    const unregisterTimeoutControl = () => {
      if (timeoutControlRegistered && typeof pid === "number") {
        timeoutControlRegistered = false;
        context.onProcessTimeoutControl?.(pid, null);
      }
    };
    const finish = (outputDrainTimedOut = false) => {
      if (settled) {
        return;
      }
      settled = true;
      cancelForceSettleTimer();
      stopTimeoutTimer();
      child.stdout?.destroy();
      child.stderr?.destroy();
      unregisterTimeoutControl();
      if (typeof pid === "number") {
        context.onProcessExit?.(pid);
      }
      resolve({
        stdout,
        stderr,
        exitCode: timedOut ? null : (childExit?.code ?? null),
        signal: timedOut ? null : (childExit?.signal ?? null),
        error,
        timedOut,
        timeoutMs,
        deadlineAtMs,
        outputDrainTimedOut,
      });
    };
    const startDrainTimer = () => {
      // An exit after timeout must not extend the original completion deadline.
      if (!forceSettleTimer) {
        forceSettleTimer = setTimeout(
          () =>
            finish(
              Boolean((child.stdout && !child.stdout.readableEnded) || (child.stderr && !child.stderr.readableEnded))
            ),
          IO_DRAIN_TIMEOUT_MS
        );
      }
    };
    const triggerTimeout = () => {
      if (settled || timedOut || childExit || typeof pid !== "number") {
        return;
      }
      timedOut = true;
      stopTimeoutTimer();
      startDrainTimer();
      unregisterTimeoutControl();
      // Unix process groups can outlive their leader. Regardless of kill success,
      // completion must not depend on either exit or pipe EOF arriving.
      killProcessTree(pid, "SIGKILL");
    };
    child.on("exit", (code, signal) => {
      if (settled || childExit) {
        return;
      }
      childExit = { code, signal };
      stopTimeoutTimer();
      startDrainTimer();
      unregisterTimeoutControl();
    });
    const scheduleTimeout = () => {
      stopTimeoutTimer();
      if (settled || timedOut || childExit) {
        return;
      }
      const remainingMs = Math.max(0, deadlineAtMs - Date.now());
      timeoutTimer = setTimeout(triggerTimeout, remainingMs);
    };
    const timeoutControl: ProcessTimeoutControl = {
      getInfo: getTimeoutInfo,
      setTimeoutMs: (nextTimeoutMs) => {
        if (settled || timedOut || childExit) {
          return getTimeoutInfo();
        }
        timeoutMs = clampBashTimeoutMs(nextTimeoutMs, minTimeoutMs);
        deadlineAtMs = startedAtMs + timeoutMs;
        if (deadlineAtMs <= Date.now()) {
          triggerTimeout();
        } else {
          scheduleTimeout();
        }
        return getTimeoutInfo();
      },
    };

    child.stdout?.on("data", (chunk: string | Buffer) => {
      if (settled) return;
      stdout = appendChunk(stdout, chunk);
      const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      context.onProcessStdout?.(pid as number, text);
    });
    child.stderr?.on("data", (chunk: string | Buffer) => {
      if (settled) return;
      stderr = appendChunk(stderr, chunk);
      const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      context.onProcessStdout?.(pid as number, text);
    });

    child.on("error", (spawnError) => {
      if (settled) return;
      error = spawnError.message;
      finish();
    });

    child.on("close", (code, signal) => {
      if (settled) return;
      childExit ??= { code, signal };
      finish();
    });

    if (typeof pid === "number") {
      context.onProcessStart?.(pid, command);
      timeoutControlRegistered = true;
      context.onProcessTimeoutControl?.(pid, timeoutControl);
      scheduleTimeout();
    }
  });
}

function startBackgroundShellCommand(
  shellPath: string,
  launch: Launch,
  cwd: string,
  command: string,
  marker: string,
  context: ToolExecutionContext
): ToolExecutionResult {
  context.signal?.throwIfAborted();
  fs.mkdirSync(BACKGROUND_OUTPUT_DIR, { recursive: true });
  const taskId = `bash-${randomUUID()}`;
  const outputPath = path.join(BACKGROUND_OUTPUT_DIR, `${taskId}.log`);
  const startedAtMs = Date.now();
  const detached = process.platform !== "win32";
  const configuredEnv = context.createOpenAIClient?.().env ?? {};
  const before = launch.sandboxed ? snapshotProject(context.projectRoot) : null;
  if (before) unfinishedBackground.set(taskId, { projectRoot: context.projectRoot, before });
  const child = spawn(launch.file, launch.args, {
    cwd,
    env: buildShellEnv(shellPath, configuredEnv),
    detached,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  bindProcessAbort(child, context.signal);
  const pid = child.pid;
  const processId = typeof pid === "number" ? pid : -1;
  const stopCommand = typeof pid === "number" ? buildStopBackgroundProcessCommand(pid) : null;

  let stdout = "";
  let stderr = "";
  let error: string | undefined;

  const appendOutputFile = (chunk: string | Buffer) => {
    try {
      fs.appendFileSync(outputPath, chunk);
    } catch {
      // Keep the background process running even if temp-file writes fail.
    }
  };

  if (typeof pid === "number") {
    context.onProcessStart?.(pid, command);
  }

  child.stdout?.on("data", (chunk: string | Buffer) => {
    stdout = appendChunk(stdout, chunk);
    appendOutputFile(chunk);
    const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
    if (typeof pid === "number") {
      context.onProcessStdout?.(pid, text);
    }
  });
  child.stderr?.on("data", (chunk: string | Buffer) => {
    stderr = appendChunk(stderr, chunk);
    appendOutputFile(chunk);
    const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
    if (typeof pid === "number") {
      context.onProcessStdout?.(pid, text);
    }
  });

  child.on("error", (spawnError) => {
    error = spawnError.message;
  });

  child.on("close", (code, signal) => {
    const markerResult = stripMarker(stdout, marker);
    unfinishedBackground.delete(taskId);
    const inspection = before ? inspectAfterCommand(context.projectRoot, before) : { notes: [], warnings: [] };
    const finalOutput = [joinOutput(markerResult.output, stderr), ...inspection.notes].filter(Boolean).join("\n");
    const result = buildToolCommandResult(
      stdout,
      stderr,
      marker,
      typeof code === "number" ? code : null,
      signal ?? null,
      shellPath,
      cwd
    );
    if (!context.signal?.aborted) updateSessionCwd(context.sessionId, cwd, result.cwd);
    writeFinalBackgroundOutput(outputPath, finalOutput);
    if (typeof pid === "number") {
      context.onProcessExit?.(pid);
    }
    const ok = !error && result.exitCode === 0 && result.signal === null;
    context.onBackgroundProcessComplete?.({
      taskId,
      processId,
      command,
      outputPath,
      ok,
      exitCode: result.exitCode,
      signal: result.signal,
      error: ok ? undefined : buildErrorMessage(result.exitCode, result.signal, error),
      cwd: result.cwd,
      shellPath,
      startedAtMs,
      completedAtMs: Date.now(),
      ...(inspection.warnings.length > 0 ? { sandboxWarnings: inspection.warnings } : {}),
    });
  });

  return {
    ok: true,
    name: "bash",
    output: buildBackgroundStartMessage(taskId, outputPath, stopCommand),
    metadata: {
      backgroundTaskId: taskId,
      processId: typeof pid === "number" ? pid : null,
      outputPath,
      stopCommand,
      cwd,
      shellPath,
      startCwd: cwd,
      runInBackground: true,
    },
  };
}

function buildBackgroundStartMessage(taskId: string, outputPath: string, stopCommand: string | null): string {
  const parts = [`Command running in background with ID: ${taskId}.`];
  if (stopCommand) {
    parts.push(`Stop it with: ${stopCommand}`);
  }
  parts.push(`Output is being written to: ${outputPath}`);
  return parts.join(" ");
}

function buildStopBackgroundProcessCommand(processId: number): string {
  if (process.platform === "win32") {
    return `cmd.exe /c "taskkill /PID ${processId} /T /F"`;
  }
  return `kill -- -${processId}`;
}

function writeFinalBackgroundOutput(outputPath: string, output: string | undefined): void {
  try {
    fs.writeFileSync(outputPath, output ?? "", "utf8");
  } catch {
    // Ignore notification/output persistence failures; the tool result already returned.
  }
}

function appendChunk(existing: string, chunk: string | Buffer): string {
  if (existing.length >= MAX_CAPTURE_CHARS) {
    return existing;
  }
  const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
  const remaining = MAX_CAPTURE_CHARS - existing.length;
  return `${existing}${text.slice(0, remaining)}`;
}

function buildMarker(): { marker: string; token: string } {
  const token = Math.random().toString(36).slice(2);
  return { marker: `${MARKER_PREFIX}${token}${MARKER_SUFFIX}`, token };
}

function buildToolCommandResult(
  stdout: string,
  stderr: string,
  marker: string,
  exitCode: number | null,
  signal: string | null,
  shellPath: string,
  startCwd: string,
  timedOut: boolean = false,
  timeoutMs?: number,
  deadlineAtMs?: number
): ToolCommandResult {
  const { output: cleanedStdout, cwd } = stripMarker(stdout, marker);
  const combined = joinOutput(cleanedStdout, stderr);
  const fullOutputPath = combined.length > MAX_OUTPUT_CHARS ? saveFullOutput(combined) : undefined;
  const { text, truncated } = truncateOutput(combined, fullOutputPath);
  return {
    ok: !timedOut && exitCode === 0 && signal === null,
    output: text,
    cwd,
    exitCode,
    signal,
    truncated,
    fullOutputPath,
    shellPath,
    startCwd,
    timedOut,
    timeoutMs,
    deadlineAt: typeof deadlineAtMs === "number" ? new Date(deadlineAtMs).toISOString() : undefined,
  };
}

function stripMarker(stdout: string, marker: string): { output: string; cwd: string | null } {
  if (!stdout) {
    return { output: "", cwd: null };
  }

  const lines = stdout.split(/\r?\n/);
  let markerIndex = -1;
  let markerAt = -1;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    // The marker is not at the start of its line when the command output has no trailing newline.
    const at = lines[i].lastIndexOf(marker);
    if (at !== -1) {
      markerIndex = i;
      markerAt = at;
      break;
    }
  }

  if (markerIndex === -1) {
    return { output: stdout, cwd: null };
  }

  const markerLine = lines[markerIndex];
  const shellCwd = markerLine.slice(markerAt + marker.length).trim();
  const cwd = shellCwd ? toNativeCwd(shellCwd) : null;
  const leadingText = markerLine.slice(0, markerAt);
  if (leadingText) {
    // Keep the unterminated output as the command printed it, without the marker's own line break.
    lines[markerIndex] = leadingText;
    if (markerIndex === lines.length - 2 && lines[lines.length - 1] === "") {
      lines.pop();
    }
  } else {
    lines.splice(markerIndex, 1);
  }
  return { output: lines.join("\n"), cwd };
}

function joinOutput(stdout: string, stderr: string): string {
  const trimmedStdout = stdout ?? "";
  const trimmedStderr = stderr ?? "";
  if (trimmedStdout && trimmedStderr) {
    return `${trimmedStdout}\n${trimmedStderr}`;
  }
  return trimmedStdout || trimmedStderr;
}

export function truncateOutput(output: string, fullOutputPath?: string): { text: string; truncated: boolean } {
  if (output.length <= MAX_OUTPUT_CHARS) {
    return { text: output, truncated: false };
  }
  const omitted = output.length - OUTPUT_HEAD_CHARS - OUTPUT_TAIL_CHARS;
  const where = fullOutputPath ? ` Full output saved to ${fullOutputPath}; read or grep it for the omitted part.` : "";
  const notice = `\n\n[deepcode] ... ${omitted} characters omitted from the middle.${where} ...\n\n`;
  return {
    text: `${output.slice(0, OUTPUT_HEAD_CHARS)}${notice}${output.slice(-OUTPUT_TAIL_CHARS)}`,
    truncated: true,
  };
}

/** Saves untruncated output to a private temp file. Returns undefined when it cannot be written. */
function saveFullOutput(output: string): string | undefined {
  try {
    fs.mkdirSync(FULL_OUTPUT_DIR, { recursive: true, mode: 0o700 });
    const filePath = path.join(FULL_OUTPUT_DIR, `${randomUUID()}.log`);
    fs.writeFileSync(filePath, output, { encoding: "utf8", mode: 0o600 });
    return filePath;
  } catch {
    return undefined;
  }
}

function buildErrorMessage(exitCode: number | null, signal: string | null, error?: string, timedOut = false): string {
  if (timedOut) {
    return "Command timed out.";
  }
  if (error) {
    return error;
  }
  if (signal) {
    return `Command terminated by signal ${signal}.`;
  }
  if (exitCode !== null) {
    return `Command failed with exit code ${exitCode}.`;
  }
  return "Command failed.";
}

function formatResult(result: ToolCommandResult, name: string, errorMessage?: string): ToolExecutionResult {
  const metadata: Record<string, unknown> = {
    exitCode: result.exitCode,
    signal: result.signal,
    cwd: result.cwd,
    truncated: result.truncated,
    shellPath: result.shellPath,
    ...(result.fullOutputPath ? { fullOutputPath: result.fullOutputPath } : {}),
    startCwd: result.startCwd,
  };
  if (typeof result.timedOut === "boolean") {
    metadata.timedOut = result.timedOut;
  }
  if (typeof result.timeoutMs === "number") {
    metadata.timeoutMs = result.timeoutMs;
  }
  if (result.deadlineAt) {
    metadata.deadlineAt = result.deadlineAt;
  }

  const outputValue = result.output ? result.output : undefined;

  return {
    ok: result.ok,
    name,
    output: outputValue,
    error: errorMessage,
    metadata,
  };
}
