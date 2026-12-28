/**
 * Detects an agent stuck repeating itself, a failure DeepSeek V4 shows in long sessions (qwen-code
 * #4695: the same `git status` 50 times in a row). The approach follows Gemini CLI's
 * loopDetectionService.ts (see docs/investigacion/deepseek-agente.md):
 *
 * - Tool calls: each call becomes a key from its name and its arguments, with the arguments'
 *   keys sorted so their order cannot hide a repetition. A loop is a cycle of 1 to 5 calls
 *   repeated 5 times in a row: the same call five times, or "edit, build, edit, build..." with the
 *   same arguments each time. Calls on different files or with different arguments are work.
 * - Text: while the model writes, 50-character chunks are compared; the same chunk 10 times close
 *   together is a loop. Code blocks, tables, lists, headings and quotes repeat by nature, so text
 *   tracking restarts at each of them and is off inside code.
 *
 * The caller reacts as Gemini CLI does: the first time it warns the model and lets it go on, the
 * second time it stops the turn and tells the user.
 */
import crypto from "crypto";

export const TOOL_CALL_LOOP_THRESHOLD = 5;
const MAX_CYCLE_LENGTH = 5;
const CONTENT_LOOP_THRESHOLD = 10;
const CONTENT_CHUNK_SIZE = 50;
const MAX_CONTENT_HISTORY = 5000;

export type LoopKind = "tool-calls" | "content";
export type LoopDetection = { kind: LoopKind; detail: string } | null;

/** The arguments as parsed JSON with sorted keys, or the raw text when they are not JSON. */
function canonicalArguments(raw: unknown): string {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return raw.trim();
    }
  }
  const sort = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(sort);
    if (item && typeof item === "object") {
      return Object.fromEntries(
        Object.keys(item as Record<string, unknown>)
          .sort()
          .map((key) => [key, sort((item as Record<string, unknown>)[key])])
      );
    }
    return item;
  };
  return JSON.stringify(sort(value));
}

export function toolCallKey(name: string, args: unknown): string {
  return crypto
    .createHash("sha256")
    .update(`${name}\0${canonicalArguments(args)}`)
    .digest("hex");
}

export class LoopDetector {
  private toolKeys: string[] = [];
  private content = "";
  private inCodeBlock = false;
  private chunkPositions = new Map<string, number[]>();
  private scannedUpTo = 0;

  /** Records a tool call; returns the loop it completes, if any. */
  addToolCall(name: string, args: unknown): LoopDetection {
    // Text repetition happens within one answer: a tool call in between starts it over.
    this.resetContent();
    this.toolKeys.push(toolCallKey(name, args));
    const keep = MAX_CYCLE_LENGTH * TOOL_CALL_LOOP_THRESHOLD;
    if (this.toolKeys.length > keep) this.toolKeys = this.toolKeys.slice(-keep);
    const n = this.toolKeys.length;
    for (let cycle = 1; cycle <= MAX_CYCLE_LENGTH; cycle += 1) {
      const required = cycle * TOOL_CALL_LOOP_THRESHOLD;
      if (n < required) break;
      const pattern = this.toolKeys.slice(-cycle);
      let repeats = true;
      for (let i = 0; i < required; i += 1) {
        if (this.toolKeys[n - required + i] !== pattern[i % cycle]) {
          repeats = false;
          break;
        }
      }
      if (repeats) {
        return {
          kind: "tool-calls",
          detail:
            cycle === 1
              ? `the same ${name} call ${TOOL_CALL_LOOP_THRESHOLD} times in a row with the same arguments`
              : `the same ${cycle} tool calls repeated ${TOOL_CALL_LOOP_THRESHOLD} times with the same arguments`,
        };
      }
    }
    return null;
  }

  /** Records a piece of the model's text; returns the loop it completes, if any. */
  addContent(text: string): LoopDetection {
    const fences = (text.match(/```/g) ?? []).length;
    const structured =
      fences > 0 ||
      /(^|\n)\s*(\|.*\||[|+-]{3,})/.test(text) ||
      /(^|\n)\s*([*+-]|\d+\.)\s/.test(text) ||
      /(^|\n)#+\s/.test(text) ||
      /(^|\n)>\s/.test(text);
    if (structured) this.resetContent();
    const wasInCode = this.inCodeBlock;
    if (fences % 2 === 1) this.inCodeBlock = !this.inCodeBlock;
    if (wasInCode || this.inCodeBlock) return null;

    this.content += text;
    if (this.content.length > MAX_CONTENT_HISTORY) {
      const cut = this.content.length - MAX_CONTENT_HISTORY;
      this.content = this.content.slice(cut);
      this.scannedUpTo = Math.max(0, this.scannedUpTo - cut);
      for (const [hash, positions] of this.chunkPositions) {
        const kept = positions.map((at) => at - cut).filter((at) => at >= 0);
        if (kept.length) this.chunkPositions.set(hash, kept);
        else this.chunkPositions.delete(hash);
      }
    }
    while (this.scannedUpTo + CONTENT_CHUNK_SIZE <= this.content.length) {
      const at = this.scannedUpTo;
      const chunk = this.content.slice(at, at + CONTENT_CHUNK_SIZE);
      this.scannedUpTo += 1;
      // A separator line, a run of one character or data made of a few symbols (====, ────,
      // 0x00, 0x00...) repeats by nature: only text with more variety counts.
      if (/^[\s\p{P}\p{S}]*$/u.test(chunk) || new Set(chunk.replace(/\s/g, "")).size <= 4) continue;
      const hash = crypto.createHash("sha256").update(chunk).digest("hex");
      // Compare the text too: a hash collision must not stop a turn.
      const positions = (this.chunkPositions.get(hash) ?? []).filter(
        (earlier) => this.content.slice(earlier, earlier + CONTENT_CHUNK_SIZE) === chunk
      );
      positions.push(at);
      this.chunkPositions.set(hash, positions);
      if (positions.length >= CONTENT_LOOP_THRESHOLD) {
        // Gemini CLI's rule: the last occurrences close together (on average at most 5 chunks
        // apart), and the text between them nearly always the same. A list of different items that
        // share a beginning has a different text between each, and is not a loop.
        const recent = positions.slice(-CONTENT_LOOP_THRESHOLD);
        const average = (recent[recent.length - 1]! - recent[0]!) / (CONTENT_LOOP_THRESHOLD - 1);
        const periods = new Set(recent.slice(0, -1).map((start, i) => this.content.slice(start, recent[i + 1])));
        if (average <= CONTENT_CHUNK_SIZE * 5 && periods.size <= Math.floor(CONTENT_LOOP_THRESHOLD / 2)) {
          return { kind: "content", detail: `the same text over and over: "${chunk.trim().slice(0, 40)}..."` };
        }
      }
    }
    return null;
  }

  /** A new user message starts over. */
  reset(): void {
    this.toolKeys = [];
    this.resetContent();
  }

  private resetContent(): void {
    this.content = "";
    this.inCodeBlock = false;
    this.chunkPositions.clear();
    this.scannedUpTo = 0;
  }
}

/** What the model is told the first time (Gemini CLI's recovery message, adapted). Kept in English, for the model. */
export function loopFeedback(detection: NonNullable<LoopDetection>): string {
  return [
    `[colmena] Possible loop: ${detection.detail}.`,
    " Stop and check whether you are making progress. If you are not, look at what you already did, why it did not work,",
    " and change your approach. Do not repeat the same tool calls or text without new results; if you are done or stuck, answer the user in text.",
  ].join("");
}
