import type { SessionMessage } from "../session";

/**
 * Estimated breakdown of what the next request sends to the model. Estimates use the same token
 * heuristic as compaction, so they match when compaction will trigger, not the provider's tokenizer.
 */

export type ContextCategory =
  | "systemPrompt"
  | "toolDefinitions"
  | "skills"
  | "summary"
  | "user"
  | "assistant"
  | "toolResults";

export const CONTEXT_CATEGORIES: readonly ContextCategory[] = [
  "systemPrompt",
  "toolDefinitions",
  "skills",
  "summary",
  "user",
  "assistant",
  "toolResults",
];

export type ContextReport = {
  categories: Record<ContextCategory, number>;
  /** Estimated tokens of the next request. */
  total: number;
  /** Tool results currently sent as a short notice instead of their output. */
  prunedMessages: number;
  /** Estimated tokens those pruned results no longer cost on each request. */
  prunedTokens: number;
  /** Estimated size at which automatic compaction runs. */
  compactionThreshold: number;
  contextWindow: number;
  /** Prompt tokens the provider reported for the latest turn, when known. */
  lastPromptTokens: number | null;
};

export type ContextReportInput = {
  /** Active (not compacted) messages, before pruning is applied. */
  messages: readonly SessionMessage[];
  /** Estimated tokens of one message as it is sent. */
  estimateMessage: (message: SessionMessage) => number;
  /** Estimated tokens of a tool result's content. */
  estimateToolContent: (content: string | null) => number;
  /** Content sent in place of a pruned tool result. */
  prunedContent: (content: string | null) => string;
  toolDefinitionTokens: number;
  compactionThreshold: number;
  contextWindow: number;
  lastPromptTokens: number | null;
};

function categoryOf(message: SessionMessage): ContextCategory {
  if (message.meta?.isSummary) return "summary";
  if (message.role === "tool") return "toolResults";
  if (message.role === "assistant") return "assistant";
  if (message.role === "user") return "user";
  return message.meta?.skill ? "skills" : "systemPrompt";
}

export function buildContextReport(input: ContextReportInput): ContextReport {
  const categories = Object.fromEntries(CONTEXT_CATEGORIES.map((category) => [category, 0])) as Record<
    ContextCategory,
    number
  >;
  categories.toolDefinitions = input.toolDefinitionTokens;
  let prunedMessages = 0;
  let prunedTokens = 0;

  for (const message of input.messages) {
    if (message.compacted) continue;
    if (message.role === "tool") {
      if (message.meta?.prunedOutput) {
        const sent = input.estimateToolContent(input.prunedContent(message.content));
        categories.toolResults += sent;
        prunedMessages += 1;
        prunedTokens += Math.max(0, input.estimateToolContent(message.content) - sent);
      } else {
        categories.toolResults += input.estimateToolContent(message.content);
      }
      continue;
    }
    categories[categoryOf(message)] += input.estimateMessage(message);
  }

  const total = CONTEXT_CATEGORIES.reduce((sum, category) => sum + categories[category], 0);
  return {
    categories,
    total,
    prunedMessages,
    prunedTokens,
    compactionThreshold: input.compactionThreshold,
    contextWindow: input.contextWindow,
    lastPromptTokens: input.lastPromptTokens,
  };
}
