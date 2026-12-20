import type { ContextCategory, ContextReport, UsageReport } from "@vegamo/deepcode-core";

/** Builds the text of the /consumo and /contexto panels and the status-line usage suffix. */

export type PanelRow = { label: string; value: string; dim?: boolean };
export type PanelSection = { title: string; rows: PanelRow[] };

/*
 * Spanish number format ("1.234.567,89") written by hand instead of Intl: the output must not
 * depend on the ICU data of the installed Node build, and Spanish Intl skips grouping for 4 digits.
 */
function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

export function formatInteger(value: number): string {
  const rounded = Number.isFinite(value) ? Math.round(value) : 0;
  const sign = rounded < 0 ? "-" : "";
  return `${sign}${groupThousands(String(Math.abs(rounded)))}`;
}

export function formatPercent(ratio: number): string {
  return `${formatInteger((Number.isFinite(ratio) ? ratio : 0) * 100)} %`;
}

/** USD with enough decimals to show small per-session costs. */
export function formatUsd(value: number): string {
  const safe = Number.isFinite(value) && value > 0 ? value : 0;
  if (safe === 0) return "US$ 0";
  const [whole, fraction] = safe.toFixed(safe < 1 ? 4 : 2).split(".");
  return `US$ ${groupThousands(whole)},${fraction}`;
}

function formatDuration(first: string | null, last: string | null): string | null {
  if (!first || !last) return null;
  const ms = Date.parse(last) - Date.parse(first);
  if (!Number.isFinite(ms) || ms < 0) return null;
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function buildUsageSections(report: UsageReport): PanelSection[] {
  if (report.requests === 0 && report.prune.events === 0) {
    return [
      {
        title: "Sin datos todavía",
        rows: [{ label: "", value: "El consumo aparece después de la primera respuesta del modelo.", dim: true }],
      },
    ];
  }

  const cost =
    report.unpricedRequests > 0
      ? `${formatUsd(report.costUsd)} (${formatInteger(report.unpricedRequests)} sin precio conocido)`
      : formatUsd(report.costUsd);
  const duration = formatDuration(report.firstTime, report.lastTime);
  const summary: PanelSection = {
    title: "Sesión",
    rows: [
      { label: "Costo estimado", value: cost },
      {
        label: "Peticiones",
        value: `${formatInteger(report.requests)} (${formatInteger(report.turns)} turnos, ${formatInteger(report.compactions)} compactaciones)`,
      },
      ...(duration ? [{ label: "Duración", value: duration }] : []),
    ],
  };

  const tokens: PanelSection = {
    title: "Tokens",
    rows: [
      { label: "Entrada", value: formatInteger(report.promptTokens) },
      { label: "  con caché", value: formatInteger(report.cacheHitTokens), dim: true },
      { label: "  sin caché", value: formatInteger(report.cacheMissTokens), dim: true },
      { label: "Salida", value: formatInteger(report.completionTokens) },
      { label: "  razonamiento", value: formatInteger(report.reasoningTokens), dim: true },
      {
        label: "Acierto de caché",
        value: report.cacheHitRate === null ? "—" : formatPercent(report.cacheHitRate),
      },
    ],
  };

  const sections = [summary, tokens];
  const models = Object.entries(report.byModel);
  if (models.length > 1) {
    sections.push({
      title: "Por modelo",
      rows: models.map(([model, totals]) => ({
        label: model,
        value: `${formatInteger(totals.requests)} pet. · ${
          totals.unpricedRequests > 0 && totals.costUsd === 0 ? "sin precio" : formatUsd(totals.costUsd)
        }`,
      })),
    });
  }
  if (report.prune.events > 0) {
    sections.push({
      title: "Ahorro por poda",
      rows: [
        { label: "Salidas podadas", value: formatInteger(report.prune.messages) },
        { label: "Tokens menos por petición", value: `≈ ${formatInteger(report.prune.tokens)}` },
      ],
    });
  }
  return sections;
}

export const CONTEXT_CATEGORY_LABELS: Record<ContextCategory, string> = {
  systemPrompt: "Instrucciones del sistema",
  toolDefinitions: "Definiciones de herramientas",
  skills: "Skills cargadas",
  summary: "Resumen de compactación",
  user: "Tus mensajes",
  assistant: "Respuestas del modelo",
  toolResults: "Resultados de herramientas",
};

export function buildContextSections(report: ContextReport): PanelSection[] {
  const share = (tokens: number) => (report.total > 0 ? ` (${formatPercent(tokens / report.total)})` : "");
  const breakdown: PanelSection = {
    title: "Próxima petición (estimado)",
    rows: (Object.keys(CONTEXT_CATEGORY_LABELS) as ContextCategory[])
      .filter((category) => report.categories[category] > 0)
      .map((category) => ({
        label: CONTEXT_CATEGORY_LABELS[category],
        value: `${formatInteger(report.categories[category])}${share(report.categories[category])}`,
      })),
  };
  breakdown.rows.push({ label: "Total", value: formatInteger(report.total) });

  const remaining = report.compactionThreshold - report.total;
  const limits: PanelSection = {
    title: "Límites",
    rows: [
      {
        label: "Compactación automática",
        value: `a los ${formatInteger(report.compactionThreshold)} (${
          remaining > 0 ? `faltan ≈ ${formatInteger(remaining)}` : "se compacta en la próxima petición"
        })`,
      },
      { label: "Ventana del modelo", value: formatInteger(report.contextWindow) },
      ...(report.lastPromptTokens !== null
        ? [{ label: "Último turno (según el proveedor)", value: formatInteger(report.lastPromptTokens) }]
        : []),
    ],
  };

  const sections = [breakdown, limits];
  if (report.prunedMessages > 0) {
    sections.push({
      title: "Poda",
      rows: [
        { label: "Salidas podadas", value: formatInteger(report.prunedMessages) },
        { label: "Tokens que ya no se envían", value: `≈ ${formatInteger(report.prunedTokens)}` },
      ],
    });
  }
  return sections;
}

/** Short usage suffix for the status line, or null before the first request. */
export function formatUsageStatus(report: Pick<UsageReport, "requests" | "costUsd" | "cacheHitRate">): string | null {
  if (report.requests === 0) return null;
  const parts: string[] = [];
  if (report.cacheHitRate !== null) parts.push(`caché ${formatPercent(report.cacheHitRate)}`);
  parts.push(`≈ ${formatUsd(report.costUsd)}`);
  return parts.join(" · ");
}
