import * as fs from "fs";
import * as path from "path";
import type { UsageNumbers } from "./usage-pricing";

/**
 * Append-only per-session usage log (JSON Lines). Stays on this machine; never sent anywhere.
 * Writing is best effort: a failed write must never break a session.
 */

export type UsagePurpose = "turn" | "compaction";

export type UsageRequestRecord = UsageNumbers & {
  v: 1;
  kind: "request";
  purpose: UsagePurpose;
  time: string;
  model: string;
  peak: boolean;
  /** Null when no price is known for the model. */
  costUsd: number | null;
};

export type UsagePruneRecord = {
  v: 1;
  kind: "prune";
  time: string;
  messages: number;
  /** Estimated tokens no longer sent on each later request. */
  tokens: number;
};

export type UsageRecord = UsageRequestRecord | UsagePruneRecord;

export function appendUsageRecord(filePath: string, record: UsageRecord): void {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    fs.appendFileSync(filePath, `${JSON.stringify(record)}\n`, { encoding: "utf8", mode: 0o600 });
  } catch {
    // Usage logging is diagnostic only.
  }
}

function isRecord(value: unknown): value is UsageRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (record.v !== 1 || typeof record.time !== "string") return false;
  if (record.kind === "prune") return typeof record.messages === "number" && typeof record.tokens === "number";
  return (
    record.kind === "request" &&
    typeof record.model === "string" &&
    typeof record.promptTokens === "number" &&
    typeof record.completionTokens === "number"
  );
}

/** Reads the log, skipping malformed lines (e.g. a line cut by a crash). */
export function readUsageRecords(filePath: string): UsageRecord[] {
  let text: string;
  try {
    text = fs.readFileSync(filePath, "utf8");
  } catch {
    return [];
  }
  const records: UsageRecord[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (isRecord(parsed)) records.push(parsed);
    } catch {
      // Skip a partial line.
    }
  }
  return records;
}

export type UsageTotals = UsageNumbers & {
  requests: number;
  costUsd: number;
  /** Requests whose model has no known price; their cost is not included. */
  unpricedRequests: number;
};

export type UsageReport = UsageTotals & {
  turns: number;
  compactions: number;
  /** cacheHit / (cacheHit + cacheMiss), or null before the first request. */
  cacheHitRate: number | null;
  byModel: Record<string, UsageTotals>;
  prune: { events: number; messages: number; tokens: number };
  firstTime: string | null;
  lastTime: string | null;
  /** Prompt tokens of the most recent turn: how full the context was. */
  lastPromptTokens: number | null;
};

function emptyTotals(): UsageTotals {
  return {
    requests: 0,
    promptTokens: 0,
    cacheHitTokens: 0,
    cacheMissTokens: 0,
    completionTokens: 0,
    reasoningTokens: 0,
    costUsd: 0,
    unpricedRequests: 0,
  };
}

function addTo(totals: UsageTotals, record: UsageRequestRecord): void {
  totals.requests += 1;
  totals.promptTokens += record.promptTokens;
  totals.cacheHitTokens += record.cacheHitTokens ?? 0;
  totals.cacheMissTokens += record.cacheMissTokens ?? 0;
  totals.completionTokens += record.completionTokens;
  totals.reasoningTokens += record.reasoningTokens ?? 0;
  if (typeof record.costUsd === "number") totals.costUsd += record.costUsd;
  else totals.unpricedRequests += 1;
}

export function summarizeUsage(records: readonly UsageRecord[]): UsageReport {
  const report: UsageReport = {
    ...emptyTotals(),
    turns: 0,
    compactions: 0,
    cacheHitRate: null,
    byModel: {},
    prune: { events: 0, messages: 0, tokens: 0 },
    firstTime: null,
    lastTime: null,
    lastPromptTokens: null,
  };
  for (const record of records) {
    report.firstTime ??= record.time;
    report.lastTime = record.time;
    if (record.kind === "prune") {
      report.prune.events += 1;
      report.prune.messages += record.messages;
      report.prune.tokens += record.tokens;
      continue;
    }
    addTo(report, record);
    addTo((report.byModel[record.model] ??= emptyTotals()), record);
    if (record.purpose === "compaction") {
      report.compactions += 1;
    } else {
      report.turns += 1;
      report.lastPromptTokens = record.promptTokens;
    }
  }
  const cacheable = report.cacheHitTokens + report.cacheMissTokens;
  report.cacheHitRate = cacheable > 0 ? report.cacheHitTokens / cacheable : null;
  return report;
}
