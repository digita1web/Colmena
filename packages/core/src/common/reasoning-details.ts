/**
 * OpenRouter's structured reasoning (`reasoning_details`). Claude and Gemini sign their reasoning, and
 * a tool-calling turn fails when the next request does not send those blocks back unchanged. The
 * blocks arrive in pieces while streaming; each piece carries the `index` of the block it belongs to.
 */
export type ReasoningDetail = Record<string, unknown>;

const CONCATENATED_FIELDS = new Set(["text", "summary", "data"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Merges one streamed `delta.reasoning_details` array into the blocks gathered so far. */
export function mergeReasoningDetails(gathered: ReasoningDetail[], delta: unknown): void {
  if (!Array.isArray(delta)) {
    return;
  }
  for (const piece of delta) {
    if (!isRecord(piece)) {
      continue;
    }
    const index = typeof piece.index === "number" ? piece.index : gathered.length;
    const block = gathered.find((entry) => entry.index === index);
    if (!block) {
      gathered.push({ ...piece, index });
      continue;
    }
    for (const [key, value] of Object.entries(piece)) {
      const previous = block[key];
      block[key] =
        CONCATENATED_FIELDS.has(key) && typeof value === "string" && typeof previous === "string"
          ? previous + value
          : value;
    }
  }
}

/** Keeps a stored value only when it is a non-empty array of objects. */
export function readReasoningDetails(value: unknown): ReasoningDetail[] | null {
  if (!Array.isArray(value) || value.length === 0 || !value.every(isRecord)) {
    return null;
  }
  return value as ReasoningDetail[];
}
