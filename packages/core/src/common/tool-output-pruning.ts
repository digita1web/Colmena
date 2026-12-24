import type { SessionMessage } from "../session";

/**
 * Clears the content of old tool results before they are sent to the model, without an LLM call.
 *
 * Old tool output (file reads, command logs, search results) is usually the largest and least
 * useful part of a long conversation. Pruning keeps the call and a short notice, so the model
 * still knows the tool ran and can run it again.
 *
 * Two rules keep this friendly to prompt caching:
 * - Pruned messages are marked persistently (`meta.prunedOutput`), so a message that was cleared
 *   once stays cleared and the request prefix does not flap between turns.
 * - Pruning only happens in batches of at least `minimumTokens`, so the cache is rebuilt rarely.
 */

export type ToolOutputPruningOptions = {
  /** Most recent tool output, in estimated tokens, that is never pruned. */
  protectTokens: number;
  /** Prune only when at least this many estimated tokens can be cleared at once. */
  minimumTokens: number;
  /** The latest N user turns are never pruned. */
  protectedUserTurns: number;
  /** Outputs smaller than this are not worth replacing. */
  minimumOutputTokens: number;
};

export const DEFAULT_TOOL_OUTPUT_PRUNING: ToolOutputPruningOptions = {
  protectTokens: 40_000,
  minimumTokens: 20_000,
  protectedUserTurns: 2,
  minimumOutputTokens: 200,
};

export const PRUNED_TOOL_OUTPUT_NOTICE =
  "[Old tool output cleared to save context. Run the tool again if you need this output.]";

const MAX_KEPT_ERROR_CHARS = 500;

/**
 * Returns the ids of tool messages whose output should be pruned now, or an empty array.
 * `estimateTokens` must return the estimated token cost of one tool message.
 */
export function selectToolOutputsToPrune(
  messages: readonly SessionMessage[],
  estimateTokens: (message: SessionMessage) => number,
  options: ToolOutputPruningOptions = DEFAULT_TOOL_OUTPUT_PRUNING
): string[] {
  const active = messages.filter((message) => !message.compacted);
  const boundary = findProtectedTurnsStart(active, options.protectedUserTurns);
  if (boundary <= 0) {
    return [];
  }

  let protectedTokens = 0;
  let prunableTokens = 0;
  const candidates: string[] = [];
  for (let index = boundary - 1; index >= 0; index -= 1) {
    const message = active[index];
    if (message.role !== "tool") {
      continue;
    }
    if (message.meta?.prunedOutput) {
      // Everything older was already evaluated by an earlier pruning pass.
      break;
    }
    if (message.meta?.skill) {
      // Skill instructions stay usable for the whole session.
      continue;
    }
    const tokens = estimateTokens(message);
    if (protectedTokens < options.protectTokens) {
      protectedTokens += tokens;
      continue;
    }
    if (tokens < options.minimumOutputTokens) {
      continue;
    }
    candidates.push(message.id);
    prunableTokens += tokens;
  }

  return prunableTokens >= options.minimumTokens ? candidates : [];
}

/** Index of the first message of the latest `turns` user turns, or -1 when there are not enough turns. */
function findProtectedTurnsStart(messages: readonly SessionMessage[], turns: number): number {
  if (turns <= 0) {
    return messages.length;
  }
  let seen = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    // Tool follow-ups (e.g. an image a tool injects as a user message) and quality or verification
    // feedback are not turns typed by the user.
    if (
      message.role === "user" &&
      !message.meta?.isSummary &&
      !message.meta?.isToolFollowUp &&
      !message.meta?.isQualityFeedback &&
      !message.meta?.isVerificationFeedback &&
      !message.meta?.isReviewFeedback
    ) {
      seen += 1;
      if (seen === turns) {
        return index;
      }
    }
  }
  return -1;
}

/**
 * Builds the content sent in place of a pruned tool result. Keeps the tool name, the success flag
 * and a short error so the model still knows what happened.
 */
export function buildPrunedToolContent(content: string | null): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content ?? "");
  } catch {
    return PRUNED_TOOL_OUTPUT_NOTICE;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return PRUNED_TOOL_OUTPUT_NOTICE;
  }
  const record = parsed as { ok?: unknown; name?: unknown; error?: unknown };
  const pruned: Record<string, unknown> = {};
  if (typeof record.ok === "boolean") pruned.ok = record.ok;
  if (typeof record.name === "string") pruned.name = record.name;
  if (typeof record.error === "string" && record.error) {
    pruned.error =
      record.error.length > MAX_KEPT_ERROR_CHARS ? `${record.error.slice(0, MAX_KEPT_ERROR_CHARS)}...` : record.error;
  }
  pruned.output = PRUNED_TOOL_OUTPUT_NOTICE;
  pruned.metadata = { pruned: true };
  return JSON.stringify(pruned, null, 2);
}

/** Never mutates the input; returns the same array when no message is pruned. */
export function applyPrunedToolOutputs(messages: SessionMessage[]): SessionMessage[] {
  if (!messages.some((message) => message.role === "tool" && message.meta?.prunedOutput)) {
    return messages;
  }
  return messages.map((message) =>
    message.role === "tool" && message.meta?.prunedOutput
      ? { ...message, content: buildPrunedToolContent(message.content) }
      : message
  );
}
