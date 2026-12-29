/**
 * Subagents: the Agent tool starts a fresh session with a clean context to review a change or
 * explore the code, and returns its final answer. A second pair of eyes that has not seen the
 * conversation catches what the first agent talked itself into.
 *
 * Subagents are read-only, except in "work" mode, where one makes a bounded change itself and its edits
 * are recorded as the parent's, so the gates keep checking them. No subagent starts subagents of its own. Reviewing, planning and
 * debugging run on a stronger model than the main one; exploring stays on the main model.
 */
import type { PermissionScope, PermissionSettings } from "../settings";
import { DEFAULT_AUTO_REVIEW, type AutoReviewSettings } from "./auto-review";
import type { AskPermissionRequest, PermissionReply } from "./permissions";
import { t } from "./i18n";

export type SubagentMode = "review" | "explore" | "plan" | "debug" | "work";

export const SUBAGENT_MODES: readonly SubagentMode[] = ["review", "explore", "plan", "debug", "work"];

/** Modes whose subagent edits the project; every other mode is read-only. */
export function subagentEdits(mode: SubagentMode): boolean {
  return mode === "work";
}

export type SubagentsConfig = {
  enabled?: boolean;
  /** Model for reviews; by default deepseek-v4-pro when the main model is a DeepSeek model. */
  reviewModel?: string;
  /** Model for exploring; by default the main model. */
  exploreModel?: string;
  /** Model for planning; by default deepseek-v4-pro when the main model is a DeepSeek model. */
  planModel?: string;
  /** Model for debugging; by default deepseek-v4-pro when the main model is a DeepSeek model. */
  debugModel?: string;
  /** Review large changes automatically once the project's checks pass. */
  autoReview?: { enabled?: boolean; minFiles?: number; minLines?: number };
  /** Hand a check that keeps failing to a debugging subagent. */
  autoDebug?: boolean;
  /** Ask a planning subagent for a plan before the agent starts a large task. Off by default. */
  autoPlan?: boolean;
};

export type ResolvedSubagents = {
  enabled: boolean;
  reviewModel: string | null;
  exploreModel: string | null;
  planModel: string | null;
  debugModel: string | null;
  autoReview: AutoReviewSettings;
  autoDebug: boolean;
  autoPlan: boolean;
};

export const DEFAULT_SUBAGENTS: ResolvedSubagents = {
  enabled: true,
  reviewModel: null,
  exploreModel: null,
  planModel: null,
  debugModel: null,
  autoReview: DEFAULT_AUTO_REVIEW,
  autoDebug: true,
  // Off by default: on 2026-12-26 a plan made no task more correct and cost about 60% more.
  autoPlan: false,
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
    planModel: modelName(record.planModel),
    debugModel: modelName(record.debugModel),
    autoDebug: typeof record.autoDebug === "boolean" ? record.autoDebug : undefined,
    autoPlan: typeof record.autoPlan === "boolean" ? record.autoPlan : undefined,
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
    planModel: project.planModel ?? user.planModel ?? DEFAULT_SUBAGENTS.planModel,
    debugModel: project.debugModel ?? user.debugModel ?? DEFAULT_SUBAGENTS.debugModel,
    autoDebug: project.autoDebug ?? user.autoDebug ?? DEFAULT_SUBAGENTS.autoDebug,
    autoPlan: project.autoPlan ?? user.autoPlan ?? DEFAULT_SUBAGENTS.autoPlan,
    autoReview: {
      enabled: project.autoReview?.enabled ?? user.autoReview?.enabled ?? DEFAULT_AUTO_REVIEW.enabled,
      minFiles: project.autoReview?.minFiles ?? user.autoReview?.minFiles ?? DEFAULT_AUTO_REVIEW.minFiles,
      minLines: project.autoReview?.minLines ?? user.autoReview?.minLines ?? DEFAULT_AUTO_REVIEW.minLines,
    },
  };
}

const DEEPSEEK_STRONG_MODEL = "deepseek-v4-pro";

/**
 * The model a subagent runs on. Reviewing, planning and debugging are where a wrong call costs the
 * most, so on DeepSeek they default to its stronger model; exploring stays on the main model.
 */
export function subagentModel(mode: SubagentMode, mainModel: string, config: ResolvedSubagents): string {
  if (mode === "explore") return config.exploreModel ?? mainModel;
  // A worker does the same kind of work as the agent, so it stays on its model, as in Codex.
  if (mode === "work") return mainModel;
  const configured = { review: config.reviewModel, plan: config.planModel, debug: config.debugModel }[mode];
  // Only DeepSeek's own API knows "deepseek-v4-pro"; through OpenRouter ("deepseek/deepseek-chat")
  // the subagent stays on the main model unless one is configured.
  return configured ?? (/^deepseek[^/]*$/i.test(mainModel) ? DEEPSEEK_STRONG_MODEL : mainModel);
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
  if (mode === "work") {
    // Adapted from Codex's guidance for delegated coding work (codex-rs/core/src/tools/handlers/
    // multi_agents_spec.rs, Apache-2.0, see NOTICE).
    return [
      "You are a subagent started by another Colmena agent to make one bounded code change. You do not see its conversation: everything you know about the task is below.",
      "Edit files directly in the project, but only the files your task names or clearly needs. Other agents may be editing other files at the same time: do not reformat, rename or tidy anything outside your task, and do not revert changes you did not make.",
      "Run the project's checks that cover your change (tests, lint, type check) before you finish, and fix what your change broke.",
      "You cannot ask the user questions. If an action needs the user's permission, Colmena asks the user for you; if it is refused, do not retry it or work around it: finish what you can and say in your answer what was refused.",
      "Do not commit, push or change Git history unless the task says so.",
      "Your final answer is the only thing returned to the other agent: list every file you changed, say which checks you ran and their result, and mention anything left undone. Keep it short.",
    ].join("\n");
  }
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
  if (mode === "plan") {
    return [
      ...common,
      "Your job: plan how to implement the task below, before any code is written. Read the code the task touches first: its structure, the conventions it follows, its tests and how they run.",
      "Answer with: the approach in two to four sentences; then numbered steps, each naming the files and functions to change, what to change, and how to verify that step (the test to add or the check to run); then the edge cases and implicit requirements a hurried implementation would miss (empty input, limits, errors, concurrency, compatibility); then risks and open questions. Do not write the full implementation.",
    ].join("\n");
  }
  if (mode === "debug") {
    return [
      ...common,
      "Your job: find the root cause of the failure described below. Run the failing command first and read its whole output, then read the code involved. Do not stop at the symptom: follow the failure back to the line that causes it.",
      "Answer with: the root cause with `path:line`; the evidence (the failing assertion or error and why it happens); the smallest fix that removes the cause, described or as a short snippet; and whether the failure comes from the current change or was already there (compare with `git diff` and `git show HEAD:<path>`). If you cannot find the cause, say what you ruled out.",
    ].join("\n");
  }
  return [
    ...common,
    "Your job: explore the code to answer the question below. Search broadly first, then read the relevant parts. Answer with what you found and where (`path:line`), and say what you could not determine.",
  ].join("\n");
}

/** Instructions for a custom agent: the common read-only rules, then the job its author wrote. */
export function customSubagentInstructions(name: string, prompt: string, edits = false): string {
  if (edits) {
    return [
      subagentInstructions("work"),
      `You are the "${name}" agent. Your job, as its author describes it:`,
      "",
      prompt,
    ].join("\n");
  }
  const [common] = subagentInstructions("explore").split("\nYour job:");
  return [common, `You are the "${name}" agent. Your job, as its author describes it:`, "", prompt].join("\n");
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

/**
 * A paused "work" subagent's permission requests, shown to the user as one request of the Agent call
 * that started it: the interface answers per tool call of the parent's turn, and that is the one still
 * pending. With a single request it keeps its name, command and diff; the subagent is named first, as
 * Gemini CLI and Claude Code do.
 */
export function bridgedPermissionRequest(
  agentCallId: string,
  label: string,
  asks: readonly AskPermissionRequest[]
): AskPermissionRequest {
  const prefix = t("subagent.asksPermission", { label });
  if (asks.length === 1) {
    const [ask] = asks;
    return {
      ...ask!,
      toolCallId: agentCallId,
      description: ask!.description ? `${prefix} ${ask!.description}` : prefix,
    };
  }
  return {
    toolCallId: agentCallId,
    scopes: [...new Set(asks.flatMap((ask) => ask.scopes))],
    name: asks.map((ask) => ask.name).join(", "),
    command: asks.map((ask) => ask.command).join("\n"),
    description: prefix,
  };
}

/**
 * The user's answer to that request, turned into the subagent's own reply: the same decision for each
 * of its requests. "Always allow" was already saved by the parent session; for the subagent it is a
 * grant for the rest of its run.
 */
export function forwardPermissionReply(
  reply: PermissionReply,
  agentCallId: string,
  asks: readonly AskPermissionRequest[]
): PermissionReply {
  const decision = reply.permissions?.find((item) => item.toolCallId === agentCallId)?.permission ?? "deny";
  return {
    permissions: asks.map((ask) => ({ toolCallId: ask.toolCallId, permission: decision })),
    sessionAllows: decision === "allow" ? [...(reply.sessionAllows ?? []), ...(reply.alwaysAllows ?? [])] : [],
  };
}
