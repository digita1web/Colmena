/**
 * Hooks: the user's own commands that run at fixed moments of a turn, in the format Claude Code uses so
 * the same scripts work in both.
 *
 * - `PreToolUse` runs before a tool, after its permission was granted. Exit code 2 blocks the tool and
 *   hands what the hook wrote to stderr to the model.
 * - `PostToolUse` runs after a tool. Exit code 2 hands stderr to the model next to the tool's result.
 * - `UserPromptSubmit` runs when a prompt is about to reach the model. Exit code 2 drops the prompt and
 *   shows stderr to the user; with exit code 0, what it printed is added as context for the model.
 * - `Stop` runs when the agent is about to finish. Exit code 2 sends stderr to the model, which keeps
 *   working; a few times per turn at most, so a hook cannot keep a turn alive forever.
 *
 * Every hook receives a JSON object on stdin and nothing is ever written into the command line, so a
 * tool's arguments cannot inject shell code. Hooks run as the user, outside the sandbox, with the
 * environment the agent's commands get minus Colmena's API keys. A project's hooks apply only once the
 * user trusts the project (see project-trust.ts): until then the whole `hooks` field is held.
 */
import { spawn, type ChildProcess } from "child_process";
import { killProcessTree } from "./process-tree";
import { childProcessEnv } from "./child-env";
import { findGitBashPath } from "./shell-utils";

export const HOOK_EVENTS = ["PreToolUse", "PostToolUse", "UserPromptSubmit", "Stop"] as const;
export type HookEvent = (typeof HOOK_EVENTS)[number];

export type HookCommand = { type: "command"; command: string; timeout?: number };
export type HookMatcher = { matcher?: string; hooks: HookCommand[] };
export type HooksConfig = Partial<Record<HookEvent, HookMatcher[]>>;

/** Seconds a hook may run when it sets no timeout, and the most it may ask for. */
export const DEFAULT_HOOK_TIMEOUT_SECONDS = 60;
const MAX_HOOK_TIMEOUT_SECONDS = 600;
/** Output kept from each stream; the rest is dropped so a chatty hook cannot fill the context. */
const MAX_HOOK_OUTPUT_CHARS = 16_000;
/** Times per turn a Stop hook may send the agent back to work. */
export const MAX_STOP_HOOK_BLOCKS = 3;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Keeps the well-formed entries of a `hooks` setting; anything else is dropped. */
export function parseHooksConfig(value: unknown): HooksConfig {
  if (!isRecord(value)) return {};
  const config: HooksConfig = {};
  for (const event of HOOK_EVENTS) {
    const matchers = value[event];
    if (!Array.isArray(matchers)) continue;
    const kept: HookMatcher[] = [];
    for (const entry of matchers) {
      if (!isRecord(entry) || !Array.isArray(entry.hooks)) continue;
      const hooks: HookCommand[] = [];
      for (const hook of entry.hooks) {
        if (!isRecord(hook) || hook.type !== "command" || typeof hook.command !== "string" || !hook.command.trim())
          continue;
        const timeout =
          typeof hook.timeout === "number" && Number.isFinite(hook.timeout) && hook.timeout > 0
            ? Math.min(hook.timeout, MAX_HOOK_TIMEOUT_SECONDS)
            : undefined;
        hooks.push({ type: "command", command: hook.command, ...(timeout !== undefined ? { timeout } : {}) });
      }
      if (hooks.length === 0) continue;
      const matcher = typeof entry.matcher === "string" && entry.matcher.trim() ? entry.matcher.trim() : undefined;
      kept.push({ ...(matcher !== undefined ? { matcher } : {}), hooks });
    }
    if (kept.length > 0) config[event] = kept;
  }
  return config;
}

/** The user's hooks first, then the project's: both run, as in Claude Code. */
export function mergeHooksConfigs(...configs: HooksConfig[]): HooksConfig {
  const merged: HooksConfig = {};
  for (const event of HOOK_EVENTS) {
    const all = configs.flatMap((config) => config[event] ?? []);
    if (all.length > 0) merged[event] = all;
  }
  return merged;
}

/** Claude Code's names for Colmena's tools, so a matcher written for one works in the other. */
const TOOL_NAME_ALIASES: Readonly<Record<string, string>> = {
  bash: "Bash",
  read: "Read",
  write: "Write",
  edit: "Edit",
  skill: "Skill",
  Agent: "Task",
};

/**
 * The name the executor runs a tool under: it accepts Claude Code's capitalized names for the four
 * file and shell tools (tools/executor.ts, BUILT_IN_TOOL_NAME_ALIASES). Matching always starts from
 * this name, so a model that calls `Write` cannot slip past a hook written for `write`.
 */
const EXECUTOR_TOOL_ALIASES: Readonly<Record<string, string>> = {
  Bash: "bash",
  Read: "read",
  Write: "write",
  Edit: "edit",
};

export function canonicalToolName(toolName: string): string {
  return EXECUTOR_TOOL_ALIASES[toolName] ?? toolName;
}

/**
 * Whether a matcher covers a tool. No matcher, "" or "*" match every tool. Otherwise the matcher is a
 * regular expression that has to match the whole name, Colmena's or Claude Code's (`bash` or `Bash`);
 * an invalid expression matches only a tool with exactly that name.
 */
export function hookMatchesTool(matcher: string | undefined, toolName: string): boolean {
  if (matcher === undefined || matcher === "" || matcher === "*") return true;
  const canonical = canonicalToolName(toolName);
  const names = [canonical, TOOL_NAME_ALIASES[canonical]].filter((name): name is string => Boolean(name));
  let pattern: RegExp;
  try {
    pattern = new RegExp(`^(?:${matcher})$`);
  } catch {
    return names.includes(matcher);
  }
  return names.some((name) => pattern.test(name));
}

/** The hooks that run for an event, in order. Tool events filter by the tool's name. */
export function selectHooks(config: HooksConfig, event: HookEvent, toolName?: string): HookCommand[] {
  return (config[event] ?? [])
    .filter((entry) => toolName === undefined || hookMatchesTool(entry.matcher, toolName))
    .flatMap((entry) => entry.hooks);
}

export type HookRun = {
  command: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** The hook could not start (no shell, for instance). */
  error?: string;
};

export type HookOutcome = {
  /** A hook exited with code 2. */
  blocked: boolean;
  /** What blocking hooks wrote to stderr (or stdout when stderr was empty). */
  feedback: string;
  /** What hooks that exited with 0 printed. */
  output: string;
  /** Hooks that failed without blocking: another exit code, a timeout, or no way to start. */
  failures: HookRun[];
};

export type HookRunOptions = {
  cwd: string;
  /** The `env` settings, added to the process environment. */
  env?: Record<string, string>;
  signal?: AbortSignal;
  /** Replaces the real process launch in tests. */
  runCommand?: (hook: HookCommand, input: string, options: HookRunOptions) => Promise<HookRun>;
};

function appendCapped(current: string, chunk: string): string {
  if (current.length >= MAX_HOOK_OUTPUT_CHARS) return current;
  return (current + chunk).slice(0, MAX_HOOK_OUTPUT_CHARS);
}

/** Time the pipes get to drain after the shell exits, before they are closed and the hook returns. */
const PIPE_GRACE_MS = 250;
/** After a kill, the hook returns at most this late even if something still holds its pipes. */
const KILL_GRACE_MS = 1000;

/** Process groups (POSIX) or pids (Windows) of hooks still running, ended if Colmena exits first. */
const runningHooks = new Set<number>();
let exitHandlerInstalled = false;

function killHookTree(pid: number): void {
  // On POSIX the hook leads its own process group; on Windows taskkill /T ends the tree, since Git
  // Bash does not exec and the real program would otherwise outlive bash.exe.
  killProcessTree(pid, "SIGKILL");
}

function trackRunningHook(pid: number): void {
  runningHooks.add(pid);
  if (exitHandlerInstalled) return;
  exitHandlerInstalled = true;
  process.once("exit", () => {
    for (const running of runningHooks) killHookTree(running);
  });
}

/**
 * Starts one hook through the shell, writes `input` to its stdin and waits for it. The result comes
 * from the shell's own exit: a hook that leaves a background program holding its output (`cmd &`, a
 * daemon) still returns as soon as the shell ends, with its exit code. Timeouts and interruptions
 * end the whole process tree and return within a second whatever is left behind.
 */
export function runHookCommand(hook: HookCommand, input: string, options: HookRunOptions): Promise<HookRun> {
  return new Promise((resolve) => {
    const isWindows = process.platform === "win32";
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    const result = (run: Partial<HookRun>): HookRun => ({
      command: hook.command,
      exitCode: null,
      stdout,
      stderr,
      timedOut,
      ...run,
    });
    let child: ChildProcess;
    try {
      const shell = isWindows ? findGitBashPath() : "/bin/sh";
      const env = childProcessEnv(process.env, {
        ...options.env,
        COLMENA_PROJECT_DIR: options.cwd,
        // Scripts written for Claude Code read this one.
        CLAUDE_PROJECT_DIR: options.cwd,
      });
      child = spawn(shell, ["-c", hook.command], {
        cwd: options.cwd,
        env,
        stdio: ["pipe", "pipe", "pipe"],
        // Its own process group on POSIX, so a timeout stops whatever the hook started too.
        detached: !isWindows,
        windowsHide: true,
      });
    } catch (error) {
      // No shell, or a value spawn refuses (a NUL byte in the command or in an env value).
      resolve(result({ error: error instanceof Error ? error.message : String(error) }));
      return;
    }
    const pid = child.pid;
    if (pid !== undefined) trackRunningHook(pid);
    const timers: NodeJS.Timeout[] = [];
    const closePipes = () => {
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.stdin?.destroy();
    };
    const finish = (run: Partial<HookRun>) => {
      if (settled) return;
      settled = true;
      for (const timer of timers) clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      if (pid !== undefined) runningHooks.delete(pid);
      closePipes();
      resolve(result(run));
    };
    const kill = () => {
      if (pid !== undefined) killHookTree(pid);
      else child.kill("SIGKILL");
      // Returns even if a program that escaped the group still holds the pipes.
      timers.push(setTimeout(() => finish({ exitCode: null }), KILL_GRACE_MS));
    };
    timers.push(
      setTimeout(
        () => {
          timedOut = true;
          kill();
        },
        (hook.timeout ?? DEFAULT_HOOK_TIMEOUT_SECONDS) * 1000
      )
    );
    const onAbort = () => kill();
    if (options.signal?.aborted) onAbort();
    else options.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => (stdout = appendCapped(stdout, chunk)));
    child.stderr?.on("data", (chunk: string) => (stderr = appendCapped(stderr, chunk)));
    child.stdout?.on("error", () => undefined);
    child.stderr?.on("error", () => undefined);
    child.once("error", (error) => finish({ error: error.message }));
    child.once("exit", (code) => {
      if (timedOut) return;
      // What the hook printed right before exiting may still be in the pipes.
      timers.push(setTimeout(() => finish({ exitCode: code }), PIPE_GRACE_MS));
    });
    child.once("close", (code) => finish({ exitCode: timedOut ? null : code }));
    // A hook that does not read its input closes stdin early; that is not an error.
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(input);
  });
}

/**
 * Runs `hooks` one after another with the same input. The first one that blocks stops the rest:
 * once a tool is refused, nothing later should act as if it ran.
 */
export async function runHooks(
  hooks: HookCommand[],
  input: Record<string, unknown>,
  options: HookRunOptions
): Promise<HookOutcome> {
  const outcome: HookOutcome = { blocked: false, feedback: "", output: "", failures: [] };
  const payload = JSON.stringify(input);
  const run = options.runCommand ?? runHookCommand;
  for (const hook of hooks) {
    if (options.signal?.aborted) break;
    const result = await run(hook, payload, options);
    if (result.exitCode === 2) {
      outcome.blocked = true;
      outcome.feedback = (result.stderr.trim() || result.stdout.trim()).slice(0, MAX_HOOK_OUTPUT_CHARS);
      break;
    }
    if (result.exitCode === 0) {
      const printed = result.stdout.trim();
      if (printed) outcome.output = outcome.output ? `${outcome.output}\n${printed}` : printed;
      continue;
    }
    outcome.failures.push(result);
  }
  return outcome;
}
