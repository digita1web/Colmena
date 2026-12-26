import fs from "fs";
/**
 * Quality report: after a task that changed files, Colmena records what was checked, with which
 * command and what came out, and maps that evidence onto the ISO/IEC 25010:2023 product quality
 * characteristics. Characteristics Colmena does not measure are reported as not assessed, never
 * as met. The report is automatic evidence, not a certification.
 */
import path from "path";
import { t, type MessageKey } from "./i18n";
import { isSecurityFinding, type QualityFinding } from "./quality-gate";

export type QualityReportConfig = {
  enabled?: boolean;
  /** Folder inside the project for the reports; by default they stay in Colmena's own storage. */
  dir?: string;
};

export type ResolvedQualityReport = { enabled: boolean; dir: string | null };

export const DEFAULT_QUALITY_REPORT: ResolvedQualityReport = { enabled: true, dir: null };

/** A relative folder that stays inside the project, or undefined. */
function insideProject(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const normalized = path.posix.normalize(value.trim().replace(/\\/g, "/"));
  if (path.posix.isAbsolute(normalized) || /^[A-Za-z]:/.test(normalized)) return undefined;
  if (normalized === ".." || normalized.startsWith("../")) return undefined;
  return normalized.replace(/\/$/, "");
}

function pick(config: unknown): QualityReportConfig {
  if (!config || typeof config !== "object" || Array.isArray(config)) return {};
  const record = config as Record<string, unknown>;
  return {
    enabled: typeof record.enabled === "boolean" ? record.enabled : undefined,
    dir: insideProject(record.dir),
  };
}

export function resolveQualityReport(userConfig: unknown, projectConfig: unknown): ResolvedQualityReport {
  const user = pick(userConfig);
  const project = pick(projectConfig);
  return {
    enabled: project.enabled ?? user.enabled ?? DEFAULT_QUALITY_REPORT.enabled,
    dir: project.dir ?? user.dir ?? DEFAULT_QUALITY_REPORT.dir,
  };
}

export type StaticReviewStatus = "ran" | "unavailable" | "failed" | "disabled";

export type CheckEvidence = {
  command: string;
  /** Times the agent ran it during the task. */
  runs: number;
  /** Result of the last run, or null when it never ran. */
  lastOk: boolean | null;
  /** Whether that last run came after the agent's last edit. */
  afterLastEdit: boolean;
};

/** Everything Colmena saw during one task; also the JSON form of the report. */
export type TaskEvidence = {
  sessionId: string;
  model?: string;
  projectRoot: string;
  request: string;
  startedAt: string;
  finishedAt?: string;
  files: Record<string, { created: boolean }>;
  /** The agent's final answer, where it explains what it did and what it could not verify. */
  answer?: string;
  staticReview: {
    status: StaticReviewStatus | null;
    checker: string;
    rounds: number;
    /** Problems sent back to the agent, and those left when the review gave up. */
    sentBack: QualityFinding[];
    remaining: QualityFinding[];
  };
  verification: {
    enabled: boolean;
    /** False when the task changed only files that need no checks, such as documentation. */
    required: boolean;
    checks: CheckEvidence[];
    rounds: number;
  };
  /** The independent review of this task, when one ran. */
  review?: { automatic: boolean; model: string; verdict: "approve" | "changes" | "unknown" };
  /** The debugging subagent Colmena started for a check that kept failing, when one ran. */
  debug?: { automatic: boolean; model: string; diagnosed: boolean };
  /** The plan Colmena asked a planning subagent for before the task started, when it did. */
  plan?: { automatic: boolean; model: string; made: boolean };
  tests: {
    required: boolean;
    hasTestCheck: boolean;
    sourceFiles: string[];
    testFiles: string[];
    requested: boolean;
  };
};

export function newTaskEvidence(init: {
  sessionId: string;
  projectRoot: string;
  request: string;
  model?: string;
  startedAt?: string;
}): TaskEvidence {
  return {
    sessionId: init.sessionId,
    model: init.model,
    projectRoot: init.projectRoot,
    request: init.request.trim().slice(0, 500),
    startedAt: init.startedAt ?? new Date().toISOString(),
    files: {},
    staticReview: { status: null, checker: "", rounds: 0, sentBack: [], remaining: [] },
    verification: { enabled: false, required: false, checks: [], rounds: 0 },
    tests: { required: false, hasTestCheck: false, sourceFiles: [], testFiles: [], requested: false },
  };
}

export type Assessment = "met" | "not-met" | "partial" | "not-assessed";

export type CharacteristicResult = { name: string; assessment: Assessment; evidence: string };

const TEST_COMMAND = /\b(test|pytest|jest|vitest|mocha)\b/;
const MAINTAINABILITY_COMMAND = /\b(lint|typecheck|type-check|check-types|ruff|tsc|eslint|clippy|vet)\b/;

function checksMatching(evidence: TaskEvidence, pattern: RegExp): CheckEvidence[] {
  return evidence.verification.checks.filter((check) => pattern.test(check.command));
}

function passed(check: CheckEvidence): boolean {
  return check.lastOk === true && check.afterLastEdit;
}

function checkResult(check: CheckEvidence): string {
  if (passed(check)) return t("qualityReport.passed");
  if (check.lastOk === null) return t("qualityReport.notRun");
  return check.lastOk ? t("qualityReport.staleRun") : t("qualityReport.failed");
}

/** One sentence per group of checks, ending with a period. */
function describeChecks(checks: readonly CheckEvidence[]): string {
  const text = checks
    .map((check) => t("qualityReport.checkSummary", { command: check.command, result: checkResult(check) }))
    .join("; ");
  return `${text}.`;
}

/** Maps the evidence onto ISO/IEC 25010:2023. Only what was measured can be met. */
export function assessCharacteristics(evidence: TaskEvidence): CharacteristicResult[] {
  const results: CharacteristicResult[] = [];
  const tests = checksMatching(evidence, TEST_COMMAND);
  results.push(
    tests.length === 0
      ? { name: t("qualityReport.functional"), assessment: "not-assessed", evidence: t("qualityReport.noTestCheck") }
      : {
          name: t("qualityReport.functional"),
          assessment: tests.every(passed) ? "met" : "not-met",
          evidence: [
            describeChecks(tests),
            evidence.tests.sourceFiles.length > 0
              ? evidence.tests.testFiles.length > 0
                ? t("qualityReport.testsChanged", { count: evidence.tests.testFiles.length })
                : t("qualityReport.noTestsChanged")
              : "",
          ]
            .filter(Boolean)
            .join(" "),
        }
  );

  const review = evidence.staticReview;
  const securityLeft = review.remaining.filter(isSecurityFinding);
  const securityFixed = review.sentBack.filter(isSecurityFinding).length;
  results.push({
    name: t("qualityReport.security"),
    assessment:
      review.status === "disabled" || review.status === null
        ? "not-assessed"
        : securityLeft.length > 0
          ? "not-met"
          : review.status === "ran"
            ? "met"
            : "partial",
    evidence:
      review.status === "disabled" || review.status === null
        ? t("qualityReport.reviewDisabled")
        : [
            review.status === "ran"
              ? t("qualityReport.securityRan", { checker: review.checker })
              : t("qualityReport.securityOnlySecrets"),
            securityFixed > 0 ? t("qualityReport.securitySentBack", { count: securityFixed }) : "",
            securityLeft.length > 0 ? t("qualityReport.securityLeft", { count: securityLeft.length }) : "",
            t("qualityReport.securityLimits"),
          ]
            .filter(Boolean)
            .join(" "),
  });

  const maintainabilityChecks = checksMatching(evidence, MAINTAINABILITY_COMMAND);
  const otherLeft = review.remaining.filter((finding) => !isSecurityFinding(finding));
  const reviewed = review.status === "ran";
  results.push({
    name: t("qualityReport.maintainability"),
    assessment:
      maintainabilityChecks.length === 0 && !reviewed
        ? "not-assessed"
        : maintainabilityChecks.every(passed) && otherLeft.length === 0
          ? "met"
          : "not-met",
    evidence:
      [
        maintainabilityChecks.length > 0 ? describeChecks(maintainabilityChecks) : "",
        reviewed ? t("qualityReport.staticLeft", { checker: review.checker, count: otherLeft.length }) : "",
      ]
        .filter(Boolean)
        .join(" ") || t("qualityReport.noMaintainabilityCheck"),
  });

  for (const key of ["performance", "compatibility", "interaction", "reliability", "flexibility", "safety"] as const) {
    results.push({
      name: t(`qualityReport.${key}`),
      assessment: "not-assessed",
      evidence: t("qualityReport.notMeasured"),
    });
  }
  return results;
}

/** Reasons the work is not verified; empty when every measured check passed. */
export function unverifiedReasons(evidence: TaskEvidence): string[] {
  const reasons: string[] = [];
  const { verification, staticReview } = evidence;
  if (!verification.required) {
    // Nothing that changes behavior was edited: there is nothing to verify.
  } else if (!verification.enabled) reasons.push(t("qualityReport.reasonGateOff"));
  else if (verification.checks.length === 0) reasons.push(t("qualityReport.reasonNoChecks"));
  for (const check of verification.checks) {
    if (!passed(check)) reasons.push(t("qualityReport.reasonCheck", { command: check.command }));
  }
  if (staticReview.remaining.length > 0)
    reasons.push(t("qualityReport.reasonFindings", { count: staticReview.remaining.length }));
  return reasons;
}

const MARK: Record<Assessment, MessageKey> = {
  met: "qualityReport.met",
  "not-met": "qualityReport.notMet",
  partial: "qualityReport.partial",
  "not-assessed": "qualityReport.notAssessed",
};

function cell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

export function renderQualityReport(evidence: TaskEvidence): string {
  const reasons = unverifiedReasons(evidence);
  const files = Object.entries(evidence.files).sort(([a], [b]) => a.localeCompare(b));
  const lines = [
    `# ${t("qualityReport.title")}`,
    "",
    `- ${t("qualityReport.date")}: ${evidence.finishedAt ?? evidence.startedAt}`,
    `- ${t("qualityReport.project")}: ${evidence.projectRoot}`,
    `- ${t("qualityReport.session")}: ${evidence.sessionId}${evidence.model ? ` (${evidence.model})` : ""}`,
    `- ${t("qualityReport.request")}: ${evidence.request.replace(/\s+/g, " ")}`,
    "",
    `## ${t("qualityReport.verdict")}: ${reasons.length === 0 ? t("qualityReport.verified") : t("qualityReport.unverified")}`,
    "",
    ...reasons.map((reason) => `- ${reason}`),
    ...(reasons.length > 0 ? [""] : []),
    `## ${t("qualityReport.files")}`,
    "",
    ...files.map(([file, info]) => `- ${file}${info.created ? ` (${t("qualityReport.created")})` : ""}`),
    "",
    `## ${t("qualityReport.checks")}`,
    "",
  ];
  if (evidence.verification.checks.length === 0) lines.push(t("qualityReport.noChecks"), "");
  else {
    lines.push(
      `| ${t("qualityReport.command")} | ${t("qualityReport.runs")} | ${t("qualityReport.result")} |`,
      "|---|---|---|"
    );
    for (const check of evidence.verification.checks) {
      lines.push(`| \`${cell(check.command)}\` | ${check.runs} | ${cell(checkResult(check))} |`);
    }
    lines.push("");
  }
  const review = evidence.staticReview;
  lines.push(`## ${t("qualityReport.staticReview")}`, "");
  lines.push(
    review.status === "ran"
      ? t("qualityReport.reviewRan", {
          checker: review.checker,
          rounds: review.rounds,
          sent: review.sentBack.length,
          left: review.remaining.length,
        })
      : review.status === "unavailable"
        ? t("qualityReport.reviewUnavailable", { checker: review.checker })
        : review.status === "failed"
          ? t("qualityReport.reviewFailed", { checker: review.checker })
          : t("qualityReport.reviewDisabled"),
    ""
  );
  for (const finding of review.remaining) {
    const where = finding.line > 0 ? `${finding.file}:${finding.line}` : finding.file;
    lines.push(`- ${where} [${finding.rule}] ${finding.message}`);
  }
  if (review.remaining.length > 0) lines.push("");
  lines.push(
    `## ISO/IEC 25010:2023`,
    "",
    `| ${t("qualityReport.characteristic")} | ${t("qualityReport.assessment")} | ${t("qualityReport.evidence")} |`,
    "|---|---|---|"
  );
  for (const result of assessCharacteristics(evidence)) {
    lines.push(`| ${cell(result.name)} | ${t(MARK[result.assessment])} | ${cell(result.evidence)} |`);
  }
  if (evidence.review) {
    lines.push(
      "",
      `## ${t("qualityReport.reviewTitle")}`,
      "",
      t(evidence.review.automatic ? "qualityReport.reviewAutomatic" : "qualityReport.reviewRequested", {
        model: evidence.review.model,
        verdict: t(
          evidence.review.verdict === "approve"
            ? "qualityReport.reviewApproved"
            : evidence.review.verdict === "changes"
              ? "qualityReport.reviewChanges"
              : "qualityReport.reviewUnclear"
        ),
      })
    );
  }
  if (evidence.plan) {
    lines.push(
      "",
      `## ${t("qualityReport.planTitle")}`,
      "",
      t(evidence.plan.made ? "qualityReport.planMade" : "qualityReport.planFailed", { model: evidence.plan.model })
    );
  }
  if (evidence.debug) {
    lines.push(
      "",
      `## ${t("qualityReport.debugTitle")}`,
      "",
      t(evidence.debug.diagnosed ? "qualityReport.debugDiagnosed" : "qualityReport.debugFailed", {
        model: evidence.debug.model,
      })
    );
  }
  if (evidence.answer) {
    lines.push("", `## ${t("qualityReport.answer")}`, "", ...evidence.answer.split(/\r?\n/).map((line) => `> ${line}`));
  }
  lines.push("", `_${t("qualityReport.disclaimer")}_`, "");
  return lines.join("\n");
}

/** File name for a report: sortable by time, unique per session. */
export function reportFileName(evidence: TaskEvidence): string {
  const stamp = (evidence.finishedAt ?? evidence.startedAt).replace(/[:.]/g, "-");
  return `${stamp}-${evidence.sessionId.slice(0, 8)}`;
}

/**
 * Throws unless `target`, or the deepest part of it that exists, resolves inside the project: a
 * symlink in a report folder named in the settings must not send the report elsewhere.
 */
export function assertReportDirInsideProject(projectRoot: string, target: string): void {
  const root = fs.realpathSync(projectRoot);
  let existing = path.resolve(target);
  while (!fs.existsSync(existing) && path.dirname(existing) !== existing) existing = path.dirname(existing);
  const real = fs.realpathSync(existing);
  if (real !== root && !real.startsWith(root + path.sep))
    throw new Error(`the report folder ${target} resolves outside the project (${real})`);
}
