/**
 * Verification gate: after the agent edits files, it may not end its turn until the project's own
 * checks (type check, lint, tests) have passed after its last edit.
 *
 * Colmena never runs these checks itself. The agent runs them with its bash tool, so the user's
 * permission rules still apply and a cloned project cannot make Colmena execute anything. The gate
 * only watches which commands ran, in what order, and whether they succeeded.
 */
import { readRegularFile } from "./safe-read";
import fs from "fs";
import path from "path";

export type VerificationGateConfig = {
  enabled?: boolean;
  /** Checks to require instead of the detected ones. Read from user settings only. */
  commands?: string[];
  /** Times per cycle the agent is sent back to run the checks; 0 only reports them. */
  maxRounds?: number;
  /** Ask once for a test when the agent changes code without touching any test file. */
  requireTests?: boolean;
  /** Type-check each TypeScript or JavaScript file right after the agent edits it. */
  checkOnEdit?: boolean;
};

export type ResolvedVerificationGate = {
  enabled: boolean;
  /** null: detect the checks from the project's files. */
  commands: string[] | null;
  maxRounds: number;
  requireTests: boolean;
  checkOnEdit: boolean;
};

export const DEFAULT_VERIFICATION_GATE: ResolvedVerificationGate = {
  enabled: true,
  commands: null,
  maxRounds: 2,
  requireTests: true,
  checkOnEdit: true,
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
    requireTests: typeof record.requireTests === "boolean" ? record.requireTests : undefined,
    checkOnEdit: typeof record.checkOnEdit === "boolean" ? record.checkOnEdit : undefined,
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
    requireTests: project.requireTests ?? user.requireTests ?? DEFAULT_VERIFICATION_GATE.requireTests,
    // Safe for a project to set: the check only reads files with Colmena's own compiler.
    checkOnEdit: project.checkOnEdit ?? user.checkOnEdit ?? DEFAULT_VERIFICATION_GATE.checkOnEdit,
  };
}

/** A check the agent must pass: the command it is asked to run, and the spellings that count as running it. */
export type VerificationCheck = {
  command: string;
  aliases: string[];
  /**
   * When set, an alias alone is not enough: one of these words must follow it, anywhere after the
   * options (`mvn -q test`, `./gradlew --offline check`), as build tools take them.
   */
  goals?: string[];
};

function customCheck(command: string): VerificationCheck {
  return { command, aliases: [command] };
}

function readText(file: string): string | null {
  try {
    return readRegularFile(file);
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
/**
 * Java, Kotlin, C, C++ and .NET: the commands the build resolvers of Everything Claude Code run
 * (agents/java-build-resolver, kotlin-build-resolver, cpp-build-resolver, csharp-reviewer), with
 * the project's own wrapper first when it ships one.
 */
function detectCompiledChecks(root: string): VerificationCheck[] {
  const checks: VerificationCheck[] = [];
  if (exists(path.join(root, "pom.xml"))) {
    const wrapper = exists(path.join(root, "mvnw"));
    checks.push({
      command: wrapper ? "./mvnw test" : "mvn test",
      aliases: ["./mvnw", "mvnw", "mvn"],
      goals: ["test", "verify", "package", "install"],
    });
  } else if (
    ["build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts"].some((file) =>
      exists(path.join(root, file))
    )
  ) {
    const wrapper = exists(path.join(root, "gradlew"));
    checks.push({
      command: wrapper ? "./gradlew test" : "gradle test",
      aliases: ["./gradlew", "gradlew", "gradle"],
      goals: ["test", "check", "build"],
    });
  }
  const cmake = readText(path.join(root, "CMakeLists.txt"));
  if (cmake !== null && /\b(enable_testing|add_test|gtest_discover_tests|catch_discover_tests)\s*\(/i.test(cmake)) {
    checks.push({ command: "ctest --test-dir build", aliases: ["ctest"] });
  } else if (cmake === null) {
    const makefile = readText(path.join(root, "Makefile")) ?? readText(path.join(root, "makefile")) ?? "";
    const target = /^(test|check)\s*:/m.exec(makefile)?.[1];
    if (target) checks.push({ command: `make ${target}`, aliases: ["make"], goals: ["test", "check"] });
  }
  let entries: string[] = [];
  try {
    entries = fs.readdirSync(root);
  } catch {
    // Unreadable folder: no .NET project found.
  }
  if (entries.some((name) => /\.(sln|slnx|csproj|fsproj|vbproj)$/i.test(name))) {
    checks.push({ command: "dotnet test", aliases: ["dotnet test"] });
  }
  return checks;
}

export function detectVerificationChecks(root: string, configured: string[] | null): VerificationCheck[] {
  if (configured) return configured.map(customCheck);
  const checks = [...detectNodeChecks(root), ...detectPythonChecks(root)];
  if (exists(path.join(root, "Cargo.toml"))) checks.push({ command: "cargo test", aliases: ["cargo test"] });
  if (exists(path.join(root, "go.mod"))) checks.push({ command: "go test ./...", aliases: ["go test"] });
  checks.push(...detectCompiledChecks(root));
  return checks;
}

/** Edits to these files alone do not change behavior, so they need no checks. */
const DOCUMENT_EXTENSIONS = new Set([".md", ".mdx", ".markdown", ".txt", ".rst", ".adoc"]);

export function needsVerification(file: string): boolean {
  return !DOCUMENT_EXTENSIONS.has(path.extname(file).toLowerCase());
}

const CODE_EXTENSIONS = new Set([
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".vue",
  ".svelte",
  ".py",
  ".go",
  ".rs",
  ".java",
  ".kt",
  ".rb",
  ".php",
  ".cs",
  ".swift",
  ".c",
  ".cc",
  ".cpp",
  ".h",
  ".hpp",
]);
// Also .NET test projects (MyApp.Tests/, MyApp.UnitTests/) and Maven and Gradle's src/test/.
const TEST_DIRECTORY = /(^|\/)(tests?|__tests__|spec|specs|e2e|[^/]+\.(?:Unit|Integration)?Tests?)\//;
const TEST_NAME =
  /(\.(test|spec)\.[^/]+$)|(^|\/)test_[^/]+\.(py|c|cc|cpp)$|_test\.(py|go|c|cc|cpp)$|Tests?\.(java|kt|cs|fs|swift)$/;

/** A file holding tests, by the naming conventions of the common test runners. Paths use "/". */
export function isTestFile(file: string): boolean {
  return TEST_DIRECTORY.test(file) || TEST_NAME.test(file);
}

/** Code whose behavior tests can cover: not a test, not a type declaration, not a tool's config file. */
export function isSourceFile(file: string): boolean {
  const name = path.posix.basename(file);
  if (!CODE_EXTENSIONS.has(path.posix.extname(name).toLowerCase()) || isTestFile(file)) return false;
  return !/\.d\.[cm]?ts$/.test(name) && !/\.config\.[^.]+$/.test(name) && !name.startsWith(".");
}

/** Whether one of the checks runs the project's tests, so asking for a test makes sense. */
export function hasTestCheck(checks: readonly VerificationCheck[]): boolean {
  // `make check` runs the tests by convention; `ruff check` does not.
  return checks.some(
    (check) => /\b(test|pytest|jest|vitest|mocha|ctest)\b/.test(check.command) || check.command === "make check"
  );
}

const SEPARATOR = /(&&|\|\||;|\||&|\n)/;
// Redirections such as `2>&1` and `&> log` contain "&" but keep the command's exit status.
const REDIRECTION = /\d*>&\d+|&>>?|>&(?=\s*[^\s\d])/g;
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=\S*\s+/;
// Wrappers that run the command and return its exit status (timeout's own 124 is a failure too).
const WRAPPER =
  /^(?:time|command|nice(?:\s+-n\s*-?\d+)?|env|timeout(?:\s+-{1,2}[A-Za-z-]+(?:[= ]\S+)?)*\s+\d+(?:\.\d+)?[smhd]?)\s+/;

function startsWithAlias(segment: string, alias: string): boolean {
  let text = segment
    .trim()
    .replace(/^\(+\s*/, "")
    .replace(/\s*\)+$/, "");
  for (let previous = ""; previous !== text; ) {
    previous = text;
    text = text.replace(ENV_ASSIGNMENT, "").replace(WRAPPER, "");
  }
  return text === alias || (text.startsWith(alias) && /\s/.test(text.charAt(alias.length)));
}

/** Whether one of `goals` follows the alias as a word of its own (after any options). */
function hasGoal(segment: string, alias: string, goals: string[] | undefined): boolean {
  if (!goals) return true;
  const after = segment.slice(segment.indexOf(alias) + alias.length);
  return after.split(/\s+/).some((word) => goals.includes(word));
}

/**
 * How a shell command ran `check`: "reliable" when the command's exit status reflects the check's
 * (only `&&` follows it), "masked" when a pipe, `||`, `;` or `&` after it can hide a failure, and
 * null when the command does not run it.
 */
export function matchCheck(command: string, check: VerificationCheck): "reliable" | "masked" | null {
  const parts = command.replace(REDIRECTION, " ").split(SEPARATOR);
  let found: "reliable" | "masked" | null = null;
  for (let index = 0; index < parts.length; index += 2) {
    if (
      !check.aliases.some((alias) => startsWithAlias(parts[index], alias) && hasGoal(parts[index], alias, check.goals))
    )
      continue;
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
  /** Source and test files edited in this cycle, relative to the project with "/" separators. */
  sourceFiles: Set<string>;
  testFiles: Set<string>;
  testsRequested: boolean;
  /** A debugging subagent was already asked about a failing check in this cycle. */
  debugRequested: boolean;
  /** Times each check ran, for the quality report. */
  runs: Map<string, number>;
  /** Failed runs of each check in a row, counting only runs that followed a new edit. */
  failStreaks: Map<string, number>;
};

export function newVerificationCycle(): VerificationCycle {
  return {
    counter: 0,
    lastEdit: 0,
    results: new Map(),
    rounds: 0,
    sourceFiles: new Set(),
    testFiles: new Set(),
    testsRequested: false,
    debugRequested: false,
    runs: new Map(),
    failStreaks: new Map(),
  };
}

export function recordEdit(cycle: VerificationCycle, file?: string): void {
  cycle.counter += 1;
  cycle.lastEdit = cycle.counter;
  if (file && isTestFile(file)) cycle.testFiles.add(file);
  else if (file && isSourceFile(file)) cycle.sourceFiles.add(file);
}

/** Source files changed in a cycle that touched no test, when the project has tests to add to. */
export function untestedFiles(cycle: VerificationCycle, checks: readonly VerificationCheck[]): string[] {
  if (cycle.testFiles.size > 0 || !hasTestCheck(checks)) return [];
  return [...cycle.sourceFiles];
}

const MAX_FILES_LISTED = 5;

/** Up to a few file names for a notice, with how many more there are. */
export function listFiles(files: readonly string[]): string {
  const shown = files.slice(0, MAX_FILES_LISTED).join(", ");
  return files.length > MAX_FILES_LISTED ? `${shown} (+${files.length - MAX_FILES_LISTED})` : shown;
}

/** Message that asks the model for a test. Written for the model, so it stays in English. */
export function formatTestFeedback(files: readonly string[]): string {
  return [
    `Tests: you changed code (${listFiles(files)}) but no test file.`,
    "",
    "Add or update a test that fails without your change and passes with it, following the project's existing tests (the writing-tests skill explains how). Then run the project's checks. If the change needs no new test (for example a refactor the existing tests already cover, or a change to comments or formatting), say why in one sentence instead of adding one.",
  ].join("\n");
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
    if (match) cycle.runs.set(check.command, (cycle.runs.get(check.command) ?? 0) + 1);
    if (!match || (ok && match === "masked")) continue;
    const previous = cycle.results.get(check.command);
    if (ok) cycle.failStreaks.delete(check.command);
    else if (!previous || previous.ok || previous.order < cycle.lastEdit) {
      // A failure counts once per attempt: running the check again without an edit adds nothing.
      cycle.failStreaks.set(check.command, (cycle.failStreaks.get(check.command) ?? 0) + 1);
    }
    cycle.results.set(check.command, { order: cycle.counter, ok });
  }
}

export type PendingCheck = { command: string; reason: "not-run" | "failed" };

/** Failed attempts in a row after which a check counts as stuck. */
export const STUCK_FAILURES = 3;

/** Checks that failed STUCK_FAILURES times in a row, each time after the agent edited something. */
export function stuckChecks(cycle: VerificationCycle): PendingCheck[] {
  return [...cycle.failStreaks]
    .filter(([, failures]) => failures >= STUCK_FAILURES)
    .map(([command]) => ({ command, reason: "failed" as const }));
}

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
    "Run each one with the bash tool in the foreground, without piping its output into another command or adding anything after it that hides its exit status (use `&&` to chain). Fix the failures your changes caused and run the checks again. Do not say the work is done until all of them pass. If a check still fails only because of problems that were there before your change and are outside what the user asked for, do not fix them: show that your change adds no new failure (for example, the failing tests are the same ones that failed before) and tell the user plainly which failures were already there. If a check cannot run in this environment, say so plainly and explain why instead of claiming success.",
  ].join("\n");
}
