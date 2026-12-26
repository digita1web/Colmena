/**
 * Automatic planning: DeepSeek flash goes straight to editing and never asks for a plan, even on
 * large tasks (measured on 2026-12-25). For a request that needs one, Colmena itself asks a planning
 * subagent on a stronger model before the agent's first step, and before the agent finishes it
 * checks that the task list it kept has no steps left undone.
 */

/** Requests shorter than this many words are never planned: "fix the typo" needs no plan. */
export const MIN_PLAN_REQUEST_WORDS = 4;

/** Whether a request is worth asking the classifier about at all. */
export function isPlanCandidate(request: string): boolean {
  const text = request.trim();
  if (!text || text.startsWith("/")) return false;
  return text.split(/\s+/).length >= MIN_PLAN_REQUEST_WORDS;
}

/** System prompt of the classifier that decides whether a request needs a plan. */
export const PLAN_CLASSIFIER_PROMPT = [
  "You decide whether a request to a coding agent needs a written plan before any code is changed.",
  "",
  'Answer "needsPlan": true when the request asks for new behavior that spans several functions or files, a new feature or module, a refactor or migration, or several requirements at once.',
  'Answer "needsPlan": false for questions, explanations, reviews, running a command, a single small edit, a one-line fix, renaming, or formatting.',
  "",
  'Respond in JSON only: {"needsPlan": true} or {"needsPlan": false}.',
].join("\n");

/** The classifier's answer, or null when it gave no usable one. */
export function parseNeedsPlan(content: string): boolean | null {
  try {
    const parsed = JSON.parse(content) as { needsPlan?: unknown };
    return typeof parsed?.needsPlan === "boolean" ? parsed.needsPlan : null;
  } catch {
    return null;
  }
}

/** The planner's task: the user's request, word for word. */
export function buildAutoPlanPrompt(request: string): string {
  return ["The user asked the other agent for:", "", request.trim(), "", "Plan the implementation."].join("\n");
}

/** Message that hands the plan to the agent before its first step. Written for the model, so it stays in English. */
export function formatAutoPlanFeedback(plan: string, model: string): string {
  return [
    `This task is large, so before you start, a planning subagent on ${model} with a clean context read the code and wrote this plan:`,
    "",
    plan.trim(),
    "",
    "Follow the plan, and adapt it where the code shows it is wrong. First turn its steps into a task list with the UpdatePlan tool. Keep that list current as you work, and mark a step [x] only after its verification (the test or check the plan names) has passed.",
  ].join("\n");
}

/** Steps of an UpdatePlan task list that are not done: `[ ]` pending and `[>]` in progress. */
export function pendingPlanSteps(plan: string): string[] {
  return plan
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^(?:[-*+]|\d+[.)])?\s*\[(?: |>)\]/.test(line));
}

/** Message for a task list left with steps undone. Written for the model, so it stays in English. */
export function formatPlanIncompleteFeedback(steps: readonly string[]): string {
  return [
    "Your task list still has steps that are not done:",
    "",
    ...steps,
    "",
    "Finish them and run their verification, or update the list with UpdatePlan and say why a step was dropped. Then report to the user.",
  ].join("\n");
}
