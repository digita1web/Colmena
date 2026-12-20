import { getLanguage, t, type ContextCategory, type ContextReport, type UsageReport } from "@vegamo/deepcode-core";

/** Builds the text of the /consumo and /contexto panels and the status-line usage suffix. */

export type PanelRow = { label: string; value: string; dim?: boolean };
export type PanelSection = { title: string; rows: PanelRow[] };

/*
 * Numbers are formatted by hand instead of Intl: the output must not depend on the ICU data of the
 * installed Node build, and Spanish Intl skips grouping for four-digit numbers.
 */
function separators(): { thousands: string; decimal: string } {
  return getLanguage() === "es" ? { thousands: ".", decimal: "," } : { thousands: ",", decimal: "." };
}

function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, separators().thousands);
}

export function formatInteger(value: number): string {
  const rounded = Number.isFinite(value) ? Math.round(value) : 0;
  const sign = rounded < 0 ? "-" : "";
  return `${sign}${groupThousands(String(Math.abs(rounded)))}`;
}

export function formatPercent(ratio: number): string {
  const number = formatInteger((Number.isFinite(ratio) ? ratio : 0) * 100);
  return getLanguage() === "es" ? `${number} %` : `${number}%`;
}

/** Decimal number with a fixed number of digits, using the language's separators. */
export function formatDecimal(value: number, digits: number): string {
  const [whole, fraction] = (Number.isFinite(value) ? value : 0).toFixed(digits).split(".");
  return fraction === undefined ? groupThousands(whole) : `${groupThousands(whole)}${separators().decimal}${fraction}`;
}

/** USD with enough decimals to show small per-session costs. */
export function formatUsd(value: number): string {
  const safe = Number.isFinite(value) && value > 0 ? value : 0;
  if (safe === 0) return "US$ 0";
  return `US$ ${formatDecimal(safe, safe < 1 ? 4 : 2)}`;
}

function formatDuration(first: string | null, last: string | null): string | null {
  if (!first || !last) return null;
  const ms = Date.parse(last) - Date.parse(first);
  if (!Number.isFinite(ms) || ms < 0) return null;
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return t("usagePanel.minutes", { minutes });
  return t("usagePanel.hoursMinutes", { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
}

export function buildUsageSections(report: UsageReport): PanelSection[] {
  if (report.requests === 0 && report.prune.events === 0) {
    return [
      {
        title: t("usagePanel.emptyTitle"),
        rows: [{ label: "", value: t("usagePanel.empty"), dim: true }],
      },
    ];
  }

  const cost =
    report.unpricedRequests > 0
      ? t("usagePanel.unpriced", {
          cost: formatUsd(report.costUsd),
          count: formatInteger(report.unpricedRequests),
        })
      : formatUsd(report.costUsd);
  const duration = formatDuration(report.firstTime, report.lastTime);
  const summary: PanelSection = {
    title: t("usagePanel.session"),
    rows: [
      { label: t("usagePanel.estimatedCost"), value: cost },
      {
        label: t("usagePanel.requests"),
        value: t("usagePanel.requestsValue", {
          requests: formatInteger(report.requests),
          turns: formatInteger(report.turns),
          compactions: formatInteger(report.compactions),
        }),
      },
      ...(duration ? [{ label: t("usagePanel.duration"), value: duration }] : []),
    ],
  };

  const tokens: PanelSection = {
    title: t("usagePanel.tokens"),
    rows: [
      { label: t("usagePanel.input"), value: formatInteger(report.promptTokens) },
      { label: t("usagePanel.cached"), value: formatInteger(report.cacheHitTokens), dim: true },
      { label: t("usagePanel.notCached"), value: formatInteger(report.cacheMissTokens), dim: true },
      { label: t("usagePanel.output"), value: formatInteger(report.completionTokens) },
      { label: t("usagePanel.reasoning"), value: formatInteger(report.reasoningTokens), dim: true },
      {
        label: t("usagePanel.cacheHitRate"),
        value: report.cacheHitRate === null ? "—" : formatPercent(report.cacheHitRate),
      },
    ],
  };

  const sections = [summary, tokens];
  const models = Object.entries(report.byModel);
  if (models.length > 1) {
    sections.push({
      title: t("usagePanel.byModel"),
      rows: models.map(([model, totals]) => ({
        label: model,
        value: t("usagePanel.modelValue", {
          requests: formatInteger(totals.requests),
          cost:
            totals.unpricedRequests > 0 && totals.costUsd === 0 ? t("usagePanel.noPrice") : formatUsd(totals.costUsd),
        }),
      })),
    });
  }
  if (report.prune.events > 0) {
    sections.push({
      title: t("usagePanel.pruneSavings"),
      rows: [
        { label: t("usagePanel.prunedOutputs"), value: formatInteger(report.prune.messages) },
        { label: t("usagePanel.tokensPerRequest"), value: `≈ ${formatInteger(report.prune.tokens)}` },
      ],
    });
  }
  return sections;
}

const CONTEXT_CATEGORY_ORDER: readonly ContextCategory[] = [
  "systemPrompt",
  "toolDefinitions",
  "skills",
  "summary",
  "user",
  "assistant",
  "toolResults",
];

export function contextCategoryLabel(category: ContextCategory): string {
  return t(`contextPanel.${category}`);
}

export function buildContextSections(report: ContextReport): PanelSection[] {
  const share = (tokens: number) => (report.total > 0 ? ` (${formatPercent(tokens / report.total)})` : "");
  const breakdown: PanelSection = {
    title: t("contextPanel.nextRequest"),
    rows: CONTEXT_CATEGORY_ORDER.filter((category) => report.categories[category] > 0).map((category) => ({
      label: contextCategoryLabel(category),
      value: `${formatInteger(report.categories[category])}${share(report.categories[category])}`,
    })),
  };
  breakdown.rows.push({ label: t("contextPanel.total"), value: formatInteger(report.total) });

  const remaining = report.compactionThreshold - report.total;
  const threshold = formatInteger(report.compactionThreshold);
  const limits: PanelSection = {
    title: t("contextPanel.limits"),
    rows: [
      {
        label: t("contextPanel.autoCompaction"),
        value:
          remaining > 0
            ? t("contextPanel.compactionRemaining", { threshold, remaining: formatInteger(remaining) })
            : t("contextPanel.compactionNext", { threshold }),
      },
      { label: t("contextPanel.window"), value: formatInteger(report.contextWindow) },
      ...(report.lastPromptTokens !== null
        ? [{ label: t("contextPanel.lastTurn"), value: formatInteger(report.lastPromptTokens) }]
        : []),
    ],
  };

  const sections = [breakdown, limits];
  if (report.prunedMessages > 0) {
    sections.push({
      title: t("contextPanel.pruning"),
      rows: [
        { label: t("contextPanel.prunedOutputs"), value: formatInteger(report.prunedMessages) },
        { label: t("contextPanel.notSent"), value: `≈ ${formatInteger(report.prunedTokens)}` },
      ],
    });
  }
  return sections;
}

/** Short usage suffix for the status line, or null before the first request. */
export function formatUsageStatus(report: Pick<UsageReport, "requests" | "costUsd" | "cacheHitRate">): string | null {
  if (report.requests === 0) return null;
  const parts: string[] = [];
  if (report.cacheHitRate !== null) parts.push(t("statusLine.cache", { percent: formatPercent(report.cacheHitRate) }));
  parts.push(`≈ ${formatUsd(report.costUsd)}`);
  return parts.join(" · ");
}
