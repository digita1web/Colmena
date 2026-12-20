/**
 * Token usage extraction and cost estimation.
 *
 * Costs are estimates: they use public list prices and ignore discounts or plan-specific billing.
 */

/** USD per 1M tokens at peak price. */
export type ModelPrice = {
  cacheHit: number;
  cacheMiss: number;
  output: number;
  /** Multiplier applied outside DeepSeek peak hours. Omit for providers without off-peak pricing. */
  offPeakMultiplier?: number;
};

/**
 * DeepSeek list prices, USD per 1M tokens, peak.
 * Source: https://api-docs.deepseek.com/quick_start/pricing (read 2026-12-20).
 * Off-peak is half price. Override with the `pricing` setting when prices change.
 */
const DEEPSEEK_FLASH_PRICE: ModelPrice = { cacheHit: 0.006, cacheMiss: 0.3, output: 1.2, offPeakMultiplier: 0.5 };
const DEEPSEEK_V4_PRO_PRICE: ModelPrice = { cacheHit: 0.044, cacheMiss: 1.32, output: 3.96, offPeakMultiplier: 0.5 };

export const DEFAULT_MODEL_PRICES: Readonly<Record<string, ModelPrice>> = Object.freeze({
  "deepseek-flash": DEEPSEEK_FLASH_PRICE,
  // DeepSeek routes this legacy name to the Flash model.
  "deepseek-v4-flash": DEEPSEEK_FLASH_PRICE,
  "deepseek-v4-pro": DEEPSEEK_V4_PRO_PRICE,
});

export type UsageNumbers = {
  promptTokens: number;
  cacheHitTokens: number;
  cacheMissTokens: number;
  completionTokens: number;
  reasoningTokens: number;
};

function readNumber(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function readObject(record: Record<string, unknown>, key: string): Record<string, unknown> | undefined {
  const value = record[key];
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

/** Reads an OpenAI-compatible usage object, including DeepSeek cache fields. Returns null when absent. */
export function extractUsageNumbers(usage: unknown): UsageNumbers | null {
  if (!usage || typeof usage !== "object" || Array.isArray(usage)) {
    return null;
  }
  const record = usage as Record<string, unknown>;
  const promptTokens = readNumber(record, "prompt_tokens");
  const completionTokens = readNumber(record, "completion_tokens");
  if (promptTokens === undefined && completionTokens === undefined) {
    return null;
  }
  const prompt = promptTokens ?? 0;
  const cacheHitTokens =
    readNumber(record, "prompt_cache_hit_tokens") ??
    readNumber(readObject(record, "prompt_tokens_details") ?? {}, "cached_tokens") ??
    0;
  const cacheMissTokens = readNumber(record, "prompt_cache_miss_tokens") ?? Math.max(0, prompt - cacheHitTokens);
  const reasoningTokens = readNumber(readObject(record, "completion_tokens_details") ?? {}, "reasoning_tokens") ?? 0;
  return {
    promptTokens: prompt,
    cacheHitTokens,
    cacheMissTokens,
    completionTokens: completionTokens ?? 0,
    reasoningTokens,
  };
}

/** DeepSeek peak hours: Monday to Friday, 01:00–04:00 and 06:00–10:00 UTC. Holidays are not modeled. */
export function isDeepSeekPeakTime(date: Date): boolean {
  const day = date.getUTCDay();
  if (day === 0 || day === 6) {
    return false;
  }
  const hour = date.getUTCHours();
  return (hour >= 1 && hour < 4) || (hour >= 6 && hour < 10);
}

/** Finds the price for a model; `overrides` win over the built-in prices. Model names are case-insensitive. */
export function findModelPrice(
  model: string,
  overrides: Readonly<Record<string, ModelPrice>> = {}
): ModelPrice | undefined {
  const key = model.trim().toLowerCase();
  const lookup = (table: Readonly<Record<string, ModelPrice>>) =>
    Object.entries(table).find(([name]) => name.trim().toLowerCase() === key)?.[1];
  return lookup(overrides) ?? lookup(DEFAULT_MODEL_PRICES);
}

/** Estimated cost in USD for one request. Reasoning tokens are part of completion tokens. */
export function estimateCostUsd(usage: UsageNumbers, price: ModelPrice, date: Date): number {
  const multiplier = price.offPeakMultiplier !== undefined && !isDeepSeekPeakTime(date) ? price.offPeakMultiplier : 1;
  const perToken = (pricePerMillion: number) => (pricePerMillion * multiplier) / 1_000_000;
  return (
    usage.cacheHitTokens * perToken(price.cacheHit) +
    usage.cacheMissTokens * perToken(price.cacheMiss) +
    usage.completionTokens * perToken(price.output)
  );
}

/** Keeps only well-formed price entries from user settings. */
export function parseModelPrices(value: unknown): Record<string, ModelPrice> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const prices: Record<string, ModelPrice> = {};
  const valid = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
  for (const [model, entry] of Object.entries(value as Record<string, unknown>)) {
    if (!model.trim() || !entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const { cacheHit, cacheMiss, output, offPeakMultiplier } = entry as Record<string, unknown>;
    if (!valid(cacheHit) || !valid(cacheMiss) || !valid(output)) continue;
    if (offPeakMultiplier !== undefined && !valid(offPeakMultiplier)) continue;
    prices[model] = { cacheHit, cacheMiss, output, ...(offPeakMultiplier !== undefined ? { offPeakMultiplier } : {}) };
  }
  return Object.keys(prices).length ? prices : undefined;
}
