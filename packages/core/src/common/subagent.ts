/**
 * Subagents: the Agent tool starts a fresh session with a clean context to review a change or
 * explore the code, and returns its final answer. A second pair of eyes that has not seen the
 * conversation catches what the first agent talked itself into.
 *
 * Version 1 is read-only: a subagent cannot edit files or start subagents of its own, so the parent
 * stays the only author of the change and the gates keep checking it.
 */
import type { PermissionScope, PermissionSettings } from "../settings";
import { DEFAULT_AUTO_REVIEW, type AutoReviewSettings } from "./auto-review";

export type SubagentMode = "review" | "explore";

export const SUBAGENT_MODES: readonly SubagentMode[] = ["review", "explore"];

export type SubagentsConfig = {
  enabled?: boolean;
  /** Model for reviews; by default deepseek-v4-pro when the main model is a DeepSeek model. */
  reviewModel?: string;
  /** Model for exploring; by default the main model. */
  exploreModel?: string;
  /** Review large changes automatically once the project's checks pass. */
  autoReview?: { enabled?: boolean; minFiles?: number; minLines?: number };
};

export type ResolvedSubagents = {
  enabled: boolean;
  reviewModel: string | null;
  exploreModel: string | null;
  autoReview: AutoReviewSettings;
};

export const DEFAULT_SUBAGENTS: ResolvedSubagents = {
  enabled: true,
  reviewModel: null,
  exploreModel: null,
  autoReview: DEFAULT_AUTO_REVIEW,
};

function positiveInteger(value: unknown, max: number): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= max ? value : undefined;
}

function modelName(value: unknown): string | undefined {
  return typeof value === "string" && /^[\w.:/-]{1,100}$/.test(value.trim()) ? value.trim() : undefined;
}

function pick(config: unknown): SubagentsConfig {
  if (!config || typeof config !== "object" || Array.isArray(config)) return {};
  const record = config as Record<string, unknown>;
  return {
    enabled: typeof record.enabled === "boolean" ? record.enabled : undefined,
    reviewModel: modelName(record.reviewModel),
    exploreModel: modelName(record.exploreModel),
    autoReview:
      record.autoReview && typeof record.autoReview === "object" && !Array.isArray(record.autoReview)
        ? {
            enabled:
              typeof (record.autoReview as Record<string, unknown>).enabled === "boolean"
                ? ((record.autoReview as Record<string, unknown>).enabled as boolean)
                : undefined,
            minFiles: positiveInteger((record.autoReview as Record<string, unknown>).minFiles, 1000),
            minLines: positiveInteger((record.autoReview as Record<string, unknown>).minLines, 100_000),
          }
        : undefined,
  };
}

export function resolveSubagents(userConfig: unknown, projectConfig: unknown): ResolvedSubagents {
  const user = pick(userConfig);
  const project = pick(projectConfig);
  return {
    enabled: project.enabled ?? user.enabled ?? DEFAULT_SUBAGENTS.enabled,
    reviewModel: project.reviewModel ?? user.reviewModel ?? DEFAULT_SUBAGENTS.reviewModel,
    exploreModel: project.exploreModel ?? user.exploreModel ?? DEFAULT_SUBAGENTS.exploreModel,
    autoReview: {
      enabled: project.autoReview?.enabled ?? user.autoReview?.enabled ?? DEFAULT_AUTO_REVIEW.enabled,
      minFiles: project.autoReview?.minFiles ?? user.autoReview?.minFiles ?? DEFAULT_AUTO_REVIEW.minFiles,
      minLines: project.autoReview?.minLines ?? user.autoReview?.minLines ?? DEFAULT_AUTO_REVIEW.minLines,
    },
  };
}

const DEEPSEEK_REVIEW_MODEL = "deepseek-v4-pro";

/** The model a subagent runs on. Reviews default to DeepSeek's stronger model on DeepSeek. */
export function subagentModel(mode: SubagentMode, mainModel: string, config: ResolvedSubagents): string {
  if (mode === "review")
    return config.reviewModel ?? (/^deepseek/i.test(mainModel) ? DEEPSEEK_REVIEW_MODEL : mainModel);
  return config.exploreModel ?? mainModel;
}

/**
 * Permissions of a subagent: nothing that writes, deletes or changes Git history. In --exec style
 * sessions a request that needs one of these is refused instead of asked. Bash commands are
 * classified by the scopes the model declares, so this keeps an honest model read-only; it is not
 * a sandbox.
 */
const NO_PERMISSIONS: Required<PermissionSettings> = {
  allow: [],
  deny: [],
  ask: [],
  defaultMode: "allowAll",
  addWorkingDirs: [],
};

export function readOnlyPermissions(base: Required<PermissionSettings> = NO_PERMISSIONS): Required<PermissionSettings> {
  const deny: PermissionScope[] = [
    "write-in-cwd",
    "write-in-tmp",
    "write-out-cwd",
    "delete-in-cwd",
    "delete-out-cwd",
    "mutate-git-log",
  ];
  return {
    ...base,
    allow: base.allow.filter((scope) => !deny.includes(scope)),
    deny: [...new Set([...base.deny, ...deny])],
  };
}

/** Instructions that open every subagent's task. Written for the model, so they stay in English. */
export function subagentInstructions(mode: SubagentMode): string {
  const common = [
    "You are a subagent started by another Colmena agent. You do not see its conversation: everything you know about the task is below.",
    "You are read-only: do not edit, create or delete files, and do not change Git history. Inspect with read, git diff, git log, grep and the project's own checks (tests, lint, type check), which you may run.",
    "Shell commands are limited to inspecting the project (git status, diff, log and show, ls, cat, grep, find, sed -n) and running its checks (npm test, npm run <script>, pytest, cargo test, go test, tsc, eslint). Redirection to files and command substitution are refused, and any change to the project is undone when you finish.",
    "Your final answer is the only thing returned to the other agent: make it complete and self-contained, and keep it short.",
  ];
  if (mode === "review") {
    return [
      ...common,
      "Your job: an independent code review of the change described below. Start from `git status` and `git diff` (and `git diff --staged`), read the changed code and what it touches, and run the project's checks when they exist.",
      "Look for: bugs and wrong behavior, requirements in the task that the change does not meet, missing or weak tests, security problems, and edits outside what was asked. Do not report style preferences or things a formatter fixes.",
      "Answer with: a verdict on the first line (APPROVE or CHANGES REQUESTED), then one line per finding, most severe first: `path:line - severity (critical, major, minor) - problem - suggested fix`. Say which checks you ran and their result. If you found nothing, say so plainly.",
    ].join("\n");
  }
  return [
    ...common,
    "Your job: explore the code to answer the question below. Search broadly first, then read the relevant parts. Answer with what you found and where (`path:line`), and say what you could not determine.",
  ].join("\n");
}

/** Model requests a subagent may make: enough to read, run the checks and answer, not to wander. */
export const SUBAGENT_MAX_ITERATIONS = 40;

/** Largest final answer handed back; a longer one is cut so it does not flood the parent's context. */
export const MAX_SUBAGENT_OUTPUT_CHARS = 20_000;

export function formatSubagentOutput(answer: string): { text: string; truncated: boolean } {
  const text = answer.trim();
  if (text.length <= MAX_SUBAGENT_OUTPUT_CHARS) return { text, truncated: false };
  return { text: `${text.slice(0, MAX_SUBAGENT_OUTPUT_CHARS)}\n…(truncated)`, truncated: true };
}
