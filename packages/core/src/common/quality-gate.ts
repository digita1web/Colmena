/**
 * Quality gate: after the agent finishes a turn, a static checker (aislop) reviews the files the
 * agent edited, and findings on the lines it changed go back to the model for one more pass.
 *
 * Only changed lines count. A file the agent touched may already contain old problems; asking the
 * model to fix those would widen the change and spend tokens on work nobody requested.
 */

export type QualityGateConfig = {
  enabled?: boolean;
  /** Executable to run. Read from user settings only: a project could otherwise make Colmena run any program. */
  command?: string;
  /** Review rounds per cycle; 0 reviews without sending findings back. */
  maxRounds?: number;
  timeoutMs?: number;
};

export type ResolvedQualityGate = Required<QualityGateConfig>;

export const DEFAULT_QUALITY_GATE: ResolvedQualityGate = {
  enabled: true,
  command: "aislop",
  maxRounds: 2,
  timeoutMs: 60_000,
};

function integerIn(value: unknown, min: number, max: number): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : undefined;
}

function pick(config: unknown): QualityGateConfig {
  if (!config || typeof config !== "object" || Array.isArray(config)) return {};
  const record = config as Record<string, unknown>;
  return {
    enabled: typeof record.enabled === "boolean" ? record.enabled : undefined,
    command: typeof record.command === "string" && record.command.trim() ? record.command.trim() : undefined,
    maxRounds: integerIn(record.maxRounds, 0, 5),
    timeoutMs: integerIn(record.timeoutMs, 5_000, 600_000),
  };
}

/** Project values win over user values field by field, except `command`, which only the user may set. */
export function resolveQualityGate(userConfig: unknown, projectConfig: unknown): ResolvedQualityGate {
  const user = pick(userConfig);
  const project = pick(projectConfig);
  return {
    enabled: project.enabled ?? user.enabled ?? DEFAULT_QUALITY_GATE.enabled,
    command: user.command ?? DEFAULT_QUALITY_GATE.command,
    maxRounds: project.maxRounds ?? user.maxRounds ?? DEFAULT_QUALITY_GATE.maxRounds,
    timeoutMs: project.timeoutMs ?? user.timeoutMs ?? DEFAULT_QUALITY_GATE.timeoutMs,
  };
}

/** Above this many cells the line diff stops matching and marks the whole differing region as changed. */
const MAX_DIFF_CELLS = 4_000_000;

function splitLines(text: string): string[] {
  const lines = text.split(/\r?\n/);
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/**
 * 1-based line numbers of `after` that are new or modified compared with `before`.
 * A null `before` means the file was created, so every line is new.
 */
export function changedLines(before: string | null, after: string): Set<number> {
  const next = splitLines(after);
  const changed = new Set<number>();
  if (before === null) {
    next.forEach((_line, index) => changed.add(index + 1));
    return changed;
  }
  const previous = splitLines(before);

  let start = 0;
  while (start < previous.length && start < next.length && previous[start] === next[start]) start += 1;
  let previousEnd = previous.length;
  let nextEnd = next.length;
  while (previousEnd > start && nextEnd > start && previous[previousEnd - 1] === next[nextEnd - 1]) {
    previousEnd -= 1;
    nextEnd -= 1;
  }

  const oldMiddle = previous.slice(start, previousEnd);
  const newMiddle = next.slice(start, nextEnd);
  if (newMiddle.length === 0) return changed;
  if (oldMiddle.length === 0 || oldMiddle.length * newMiddle.length > MAX_DIFF_CELLS) {
    for (let line = start + 1; line <= nextEnd; line += 1) changed.add(line);
    return changed;
  }

  // Longest common subsequence over the differing region; new lines outside it are changes.
  const rows = oldMiddle.length + 1;
  const columns = newMiddle.length + 1;
  const table = new Uint32Array(rows * columns);
  for (let i = oldMiddle.length - 1; i >= 0; i -= 1) {
    for (let j = newMiddle.length - 1; j >= 0; j -= 1) {
      table[i * columns + j] =
        oldMiddle[i] === newMiddle[j]
          ? table[(i + 1) * columns + j + 1] + 1
          : Math.max(table[(i + 1) * columns + j], table[i * columns + j + 1]);
    }
  }
  let i = 0;
  let j = 0;
  while (j < newMiddle.length) {
    if (i < oldMiddle.length && oldMiddle[i] === newMiddle[j]) {
      i += 1;
      j += 1;
    } else if (i < oldMiddle.length && table[(i + 1) * columns + j] >= table[i * columns + j + 1]) {
      i += 1;
    } else {
      changed.add(start + j + 1);
      j += 1;
    }
  }
  return changed;
}

export type QualitySeverity = "error" | "warning" | "info";

export type QualityFinding = {
  /** Path relative to the project root, with "/" separators. */
  file: string;
  /** 1-based line; 0 means the finding concerns the whole file. */
  line: number;
  rule: string;
  severity: QualitySeverity;
  message: string;
  help?: string;
};

/** Reads the diagnostics of an `aislop scan --json` report, skipping malformed entries. */
export function parseAislopReport(report: unknown): QualityFinding[] {
  const diagnostics = (report as { diagnostics?: unknown } | null)?.diagnostics;
  if (!Array.isArray(diagnostics)) return [];
  const findings: QualityFinding[] = [];
  for (const item of diagnostics) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const { filePath, rule, severity, message, line, engine } = record;
    if (typeof filePath !== "string" || typeof rule !== "string" || typeof message !== "string") continue;
    if (severity !== "error" && severity !== "warning" && severity !== "info") continue;
    // Formatting belongs to the project's own formatter and may disagree with aislop's.
    if (engine === "format") continue;
    findings.push({
      file: filePath.replace(/\\/g, "/").replace(/^\.\//, ""),
      line: typeof line === "number" && Number.isInteger(line) && line > 0 ? line : 0,
      rule,
      severity,
      message,
      ...(typeof record.help === "string" && record.help ? { help: record.help } : {}),
    });
  }
  return findings;
}

/** What the agent changed in one file during the turn. */
export type FileChange = {
  created: boolean;
  lines: Set<number>;
  /** Changed lines whose text is new, by line number: dependencies a manifest change added, secrets. */
  newText?: ReadonlyMap<number, string>;
};

/** A line's substance: a trailing comma added so another entry can follow does not make it new. */
function lineSubstance(line: string): string {
  return line.trim().replace(/,$/, "");
}

/** Text of the changed lines whose substance did not appear anywhere in the previous content. */
export function newLineTexts(before: string | null, after: string, lines: ReadonlySet<number>): Map<number, string> {
  const previous = new Set(before === null ? [] : splitLines(before).map(lineSubstance));
  const next = splitLines(after);
  const result = new Map<number, string>();
  for (const line of [...lines].sort((a, b) => a - b)) {
    const text = next[line - 1] ?? "";
    if (!previous.has(lineSubstance(text))) result.set(line, text);
  }
  return result;
}

export function isSecurityFinding(finding: QualityFinding): boolean {
  return finding.rule.startsWith("security/");
}

/** Package named by a dependency audit finding, e.g. "lodash (high) — upgrade to lodash@4.18.1". */
function auditedPackage(finding: QualityFinding): string | undefined {
  if (finding.rule !== "security/vulnerable-dependency") return undefined;
  return /^(\S+) \(/.exec(finding.message)?.[1];
}

/**
 * Keeps findings the agent introduced: warnings and errors on changed lines, whole-file findings
 * only for files it created, and known-vulnerable dependencies its changes to a manifest name.
 * Security findings come first.
 */
export function selectIntroducedFindings(
  findings: readonly QualityFinding[],
  changes: ReadonlyMap<string, FileChange>
): QualityFinding[] {
  const introduced = findings.filter((finding) => {
    if (finding.severity === "info") return false;
    const change = changes.get(finding.file);
    if (!change) return false;
    const dependency = auditedPackage(finding);
    if (dependency)
      return change.created || [...(change.newText?.values() ?? [])].some((text) => text.includes(`"${dependency}"`));
    return finding.line === 0 ? change.created : change.lines.has(finding.line);
  });
  return [...introduced.filter(isSecurityFinding), ...introduced.filter((finding) => !isSecurityFinding(finding))];
}

/** Most findings sent back in one round; more would bloat the context for little gain. */
export const MAX_FINDINGS_PER_ROUND = 20;

/** Message that sends findings back to the model. Written for the model, so it stays in English. */
export function formatQualityFeedback(findings: readonly QualityFinding[], round: number, maxRounds: number): string {
  const shown = findings.slice(0, MAX_FINDINGS_PER_ROUND);
  const lines = shown.map((finding) => {
    const where = finding.line > 0 ? `${finding.file}:${finding.line}` : finding.file;
    const help = finding.help ? ` (${finding.help})` : "";
    return `- ${where} [${finding.rule}] ${finding.message}${help}`;
  });
  const hidden = findings.length - shown.length;
  const security = findings.filter(isSecurityFinding).length;
  return [
    `Quality check (round ${round} of ${maxRounds}): a static checker found ${findings.length} problem(s) in the lines you changed.`,
    "",
    ...lines,
    ...(hidden > 0 ? [`- …and ${hidden} more.`] : []),
    "",
    ...(security > 0
      ? [
          `${security} of them are security problems (listed first): fix those before anything else. Keep secrets out of source code (read them from the environment or a config file the project ignores), pass user input as parameters instead of building SQL or shell commands from it, and upgrade a vulnerable dependency to the fixed version named or choose another package.`,
          "",
        ]
      : []),
    "Fix these in your own changes without changing behavior or touching unrelated code. Prefer the simplest code that a careful human maintainer would write. Keep what the user explicitly asked for, such as a URL, a name or a value they gave: a finding that conflicts with the request is a false positive. Security findings are the exception: if a safe way gives the same result, use it and tell the user why; keep the unsafe form only when no safe way exists, and then say plainly that it is a security risk, never a false positive. If a finding is a false positive, leave the code as is and say why in one sentence.",
  ].join("\n");
}
