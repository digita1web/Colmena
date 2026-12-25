import { t } from "./i18n";

export type PlanImplementationChoice = "implement" | "clear-context" | "stay" | "default";

const KEYS = { implement: "implement", "clear-context": "clearContext", stay: "stay", default: "default" } as const;

/** The choices shown after a plan; each label is read in the interface language. */
export const PLAN_IMPLEMENTATION_CHOICES: Array<{ value: PlanImplementationChoice; readonly label: string }> = (
  Object.keys(KEYS) as PlanImplementationChoice[]
).map((value) => ({
  value,
  get label() {
    return t(`planChoices.${KEYS[value]}`);
  },
}));

const CLEAR_CONTEXT_IMPLEMENTATION_PREFIX =
  "A previous agent produced the plan below to accomplish the user's task. " +
  "Implement the plan in a fresh context. Treat the plan as the source of " +
  "user intent, re-read files as needed, and carry the work through " +
  "implementation and verification.";

/** Extract a complete, non-empty proposed plan from the final reply. */
export function extractProposedPlan(reply: string | null): string | null {
  if (!reply) {
    return null;
  }
  const match = reply.match(/<proposed_plan>\s*([\s\S]*?\S[\s\S]*?)\s*<\/proposed_plan>/);
  return match?.[1] ?? null;
}

/** The message that starts the implementation, in the language the plan was written in. */
export function getImplementationPrompt(plan: string): string {
  const fullWidthPunctuationCount = (plan.match(/[，、；。]/g) ?? []).length;
  if (fullWidthPunctuationCount > 5) return "实现此方案。";
  const spanishMarks = (plan.match(/[áéíóúñ¿¡]/gi) ?? []).length;
  return spanishMarks > 5 ? "Implementa el plan." : "Implement the plan.";
}

export function getClearContextImplementationPrompt(plan: string): string {
  return `${CLEAR_CONTEXT_IMPLEMENTATION_PREFIX}\n\n${plan}`;
}

export function getCompletedProposedPlan(
  planMode: boolean,
  status: string | null | undefined,
  reply: string | null
): string | null {
  return planMode && status === "completed" ? extractProposedPlan(reply) : null;
}
