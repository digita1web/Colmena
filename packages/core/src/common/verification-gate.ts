/**
 * Verification gate: after the agent edits files, it may not end its turn until the project's own
 * checks (type check, lint, tests) have passed after its last edit.
 *
 * Colmena never runs these checks itself. The agent runs them with its bash tool, so the user's
 * permission rules still apply and a cloned project cannot make Colmena execute anything. The gate
 * only watches which commands ran, in what order, and whether they succeeded.
 */
import fs from "fs";
import path from "path";

export type VerificationGateConfig = {
  enabled?: boolean;
  /** Checks to require instead of the detected ones. Read from user settings only. */
  commands?: string[];
  /** Times per cycle the agent is sent back to run the checks; 0 only reports them. */
  maxRounds?: number;
};

export type ResolvedVerificationGate = {
  enabled: boolean;
  /** null: detect the checks from the project's files. */
  commands: string[] | null;
  maxRounds: number;
};

export const DEFAULT_VERIFICATION_GATE: ResolvedVerificationGate = {
  enabled: true,
  commands: null,
  maxRounds: 2,
};

const MAX_COMMANDS = 10;
const MAX_COMMAND_LENGTH = 200;

function pick(config: unknown): VerificationGateConfig {
  if (!config || typeof config !== "object" || Array.isArray(config)) return {};
  const record = config as Record<string, unknown>;
  const commands = Array.isArray(record.commands)
    ? record.commands
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter((item) => item && item.length <= MAX_COMMAND_LENGTH && !/[\r\n]/.test(item))
        .slice(0, MAX_COMMANDS)
    : undefined;
  const maxRounds = record.maxRounds;
  return {
    enabled: typeof record.enabled === "boolean" ? record.enabled : undefined,
    commands: commands && commands.length > 0 ? commands : undefined,
    maxRounds:
      typeof maxRounds === "number" && Number.isInteger(maxRounds) && maxRounds >= 0 && maxRounds <= 5
        ? maxRounds
        : undefined,
  };
}

/**
 * Project values win over user values field by field, except `commands`: the gate tells the model
 * to run them, so a project could otherwise steer the agent into running any program.
 */
export function resolveVerificationGate(userConfig: unknown, projectConfig: unknown): ResolvedVerificationGate {
  const user = pick(userConfig);
  const project = pick(projectConfig);
  return {
    enabled: project.enabled ?? user.enabled ?? DEFAULT_VERIFICATION_GATE.enabled,
    commands: user.commands ?? DEFAULT_VERIFICATION_GATE.commands,
    maxRounds: project.maxRounds ?? user.maxRounds ?? DEFAULT_VERIFICATION_GATE.maxRounds,
  };
}

/** A check the agent must pass: the command it is asked to run, and the spellings that count as running it. */
export type VerificationCheck = { command: string; aliases: string[] };

function customCheck(command: string): VerificationCheck {
  return { command, aliases: [command] };
}

function readText(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function exists(file: string): boolean {
  return fs.existsSync(file);
}

type PackageManager = "npm" | "pnpm" | "yarn" | "bun";

function detectPackageManager(root: string, packageManagerField: unknown): PackageManager {
  if (typeof packageManagerField === "string") {
    const name = packageManagerField.split("@")[0];
    if (name === "npm" || name === "pnpm" || name === "yarn" || name === "bun") return name;
  }
  if (exists(path.join(root, "pnpm-lock.yaml"))) return "pnpm";
  if (exists(path.join(root, "yarn.lock"))) return "yarn";
  if (exists(path.join(root, "bun.lock")) || exists(path.join(root, "bun.lockb"))) return "bun";
  return "npm";
}

function scriptCheck(manager: PackageManager, script: string): VerificationCheck {
  if (manager === "npm") {
    return script === "test"
      ? { command: "npm test", aliases: ["npm test", "npm run test", "npm t", "npm run-script test"] }
      : { command: `npm run ${script}`, aliases: [`npm run ${script}`, `npm run-script ${script}`] };
  }
  // `bun test` starts Bun's own test runner, not the package script, so only `bun run` counts.
  const aliases = manager === "bun" ? [`bun run ${script}`] : [`${manager} run ${script}`, `${manager} ${script}`];
  return { command: `${manager} run ${script}`, aliases };
}

/** Type check first, then lint, then tests: the cheapest checks find the most common mistakes. */
const PACKAGE_SCRIPTS = [["typecheck", "type-check", "check-types"], ["lint"], ["test"]];

function detectNodeChecks(root: string): VerificationCheck[] {
  const text = readText(path.join(root, "package.json"));
  if (text === null) return [];
  let manifest: { scripts?: unknown; packageManager?: unknown };
  try {
    manifest = JSON.parse(text);
  } catch {
    return [];
  }
  const scripts =
    manifest.scripts && typeof manifest.scripts === "object" ? (manifest.scripts as Record<string, unknown>) : {};
  const manager = detectPackageManager(root, manifest.packageManager);
  const checks: VerificationCheck[] = [];
  for (const names of PACKAGE_SCRIPTS) {
    const script = names.find((name) => typeof scripts[name] === "string" && (scripts[name] as string).trim());
    if (!script) continue;
    // npm init's placeholder only prints an error; requiring it would block every turn.
    if (script === "test" && /no test specified/.test(scripts[script] as string)) continue;
    checks.push(scriptCheck(manager, script));
  }
  return checks;
}

function detectPythonChecks(root: string): VerificationCheck[] {
  const pyproject = readText(path.join(root, "pyproject.toml")) ?? "";
  const checks: VerificationCheck[] = [];
  if (
    pyproject.includes("[tool.ruff") ||
    exists(path.join(root, "ruff.toml")) ||
    exists(path.join(root, ".ruff.toml"))
  ) {
    checks.push({ command: "ruff check", aliases: ["ruff check", "uv run ruff check", "python -m ruff check"] });
  }
  if (
    pyproject.includes("[tool.pytest") ||
    exists(path.join(root, "pytest.ini")) ||
    exists(path.join(root, "conftest.py"))
  ) {
    checks.push({
      command: "pytest",
      aliases: ["pytest", "python -m pytest", "python3 -m pytest", "uv run pytest"],
    });
  }
  return checks;
}

/** Checks for the project at `root`: the configured commands, or the ones its files declare. */
export function detectVerificationChecks(root: string, configured: string[] | null): VerificationCheck[] {
  if (configured) return configured.map(customCheck);
  const checks = [...detectNodeChecks(root), ...detectPythonChecks(root)];
  if (exists(path.join(root, "Cargo.toml"))) checks.push({ command: "cargo test", aliases: ["cargo test"] });
  if (exists(path.join(root, "go.mod"))) checks.push({ command: "go test ./...", aliases: ["go test"] });
  return checks;
}

/** Edits to these files alone do not change behavior, so they need no checks. */
const DOCUMENT_EXTENSIONS = new Set([".md", ".mdx", ".markdown", ".txt", ".rst", ".adoc"]);

export function needsVerification(file: string): boolean {
  return !DOCUMENT_EXTENSIONS.has(path.extname(file).toLowerCase());
}

const SEPARATOR = /(&&|\|\||;|\||&|\n)/;
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=\S*\s+/;

function startsWithAlias(segment: string, alias: string): boolean {
  let text = segment.trim();
  while (ENV_ASSIGNMENT.test(text)) text = text.replace(ENV_ASSIGNMENT, "");
  return text === alias || (text.startsWith(alias) && /\s/.test(text.charAt(alias.length)));
}

/**
 * How a shell command ran `check`: "reliable" when the command's exit status reflects the check's
 * (only `&&` follows it), "masked" when a pipe, `||`, `;` or `&` after it can hide a failure, and
 * null when the command does not run it.
 */
export function matchCheck(command: string, check: VerificationCheck): "reliable" | "masked" | null {
  const parts = command.split(SEPARATOR);
  let found: "reliable" | "masked" | null = null;
  for (let index = 0; index < parts.length; index += 2) {
    if (!check.aliases.some((alias) => startsWithAlias(parts[index], alias))) continue;
    const later = parts.filter((_part, position) => position > index && position % 2 === 1);
    const reliable = later.every((separator) => separator === "&&");
    if (reliable) return "reliable";
    found = "masked";
  }
  return found;
}

export type CheckResult = { order: number; ok: boolean };

/** Order of events in one verification cycle: edits and check runs share one counter. */
export type VerificationCycle = {
  counter: number;
  lastEdit: number;
  results: Map<string, CheckResult>;
  rounds: number;
};

export function newVerificationCycle(): VerificationCycle {
  return { counter: 0, lastEdit: 0, results: new Map(), rounds: 0 };
}

export function recordEdit(cycle: VerificationCycle): void {
  cycle.counter += 1;
  cycle.lastEdit = cycle.counter;
}

/**
 * Records a finished foreground shell command. A failure counts against every check it ran;
 * success counts only for checks whose exit status could not be hidden.
 */
export function recordCommand(
  cycle: VerificationCycle,
  checks: readonly VerificationCheck[],
  command: string,
  ok: boolean
): void {
  cycle.counter += 1;
  for (const check of checks) {
    const match = matchCheck(command, check);
    if (!match || (ok && match === "masked")) continue;
    cycle.results.set(check.command, { order: cycle.counter, ok });
  }
}

export type PendingCheck = { command: string; reason: "not-run" | "failed" };

/** Checks that have not passed since the last edit. */
export function pendingChecks(cycle: VerificationCycle, checks: readonly VerificationCheck[]): PendingCheck[] {
  const pending: PendingCheck[] = [];
  for (const check of checks) {
    const result = cycle.results.get(check.command);
    if (!result || result.order < cycle.lastEdit) pending.push({ command: check.command, reason: "not-run" });
    else if (!result.ok) pending.push({ command: check.command, reason: "failed" });
  }
  return pending;
}

/** Message that sends the pending checks back to the model. Written for the model, so it stays in English. */
export function formatVerificationFeedback(pending: readonly PendingCheck[], round: number, maxRounds: number): string {
  const lines = pending.map(
    (item) =>
      `- \`${item.command}\`: ${item.reason === "failed" ? "failed on its last run" : "not run since your last edit"}`
  );
  return [
    `Verification (round ${round} of ${maxRounds}): you changed files, but these project checks have not passed since your last edit:`,
    "",
    ...lines,
    "",
    "Run each one with the bash tool in the foreground, without piping its output into another command or adding anything after it that hides its exit status (use `&&` to chain). Fix the failures in your own changes and run the checks again. Do not say the work is done until all of them pass. If a check cannot run in this environment, say so plainly and explain why instead of claiming success.",
  ].join("\n");
}
