import { test } from "node:test";
import assert from "node:assert/strict";
import { setLanguage } from "@vegamo/deepcode-core";

// These tests check the Spanish interface; each test file runs in its own process.
process.env.COLMENA_LANGUAGE = "es";
setLanguage("es");
import type { ContextReport, SessionEntry, UsageReport } from "@vegamo/deepcode-core";
import {
  buildContextSections,
  buildUsageSections,
  formatInteger,
  formatPercent,
  formatUsageStatus,
  formatUsd,
} from "../ui/core/usage-format";
import { buildStatusLine } from "../ui/utils";
import { buildSlashCommands, isBusyCommandAllowed, resolveSlashSubmission } from "../ui/core/slash-commands";
import React from "react";
import { renderToString } from "ink";
import { InfoPanel } from "../ui/views/InfoPanel";
import { stripTerminalControls } from "./terminal-output";

test("the info panel renders its title, aligned rows, footnote and close hint", () => {
  const output = stripTerminalControls(
    renderToString(
      React.createElement(InfoPanel, {
        title: "Consumo",
        sections: buildUsageSections(usageReport()),
        footnote: "Nota al pie",
        onCancel: () => undefined,
      }),
      { columns: 100 }
    )
  );
  assert.match(output, /Consumo/);
  assert.match(output, /Costo estimado\s+US\$ 0,0123/);
  assert.match(output, /Acierto de caché\s+75 %/);
  assert.match(output, /Nota al pie/);
  assert.match(output, /Esc o q para cerrar/);
  // Values start in the same column within the panel.
  const valueColumn = (label: string) => {
    const line = output.split("\n").find((item) => item.includes(label))!;
    return line.indexOf(line.replace(/^.*?\S+(\s\S+)*?\s{2,}/, ""));
  };
  assert.equal(valueColumn("Costo estimado"), valueColumn("Peticiones"));
});

function usageReport(overrides: Partial<UsageReport> = {}): UsageReport {
  return {
    requests: 3,
    turns: 2,
    compactions: 1,
    promptTokens: 120_000,
    cacheHitTokens: 90_000,
    cacheMissTokens: 30_000,
    completionTokens: 4_000,
    reasoningTokens: 1_500,
    costUsd: 0.0123,
    unpricedRequests: 0,
    cacheHitRate: 0.75,
    byModel: {},
    prune: { events: 0, messages: 0, tokens: 0 },
    firstTime: "2026-12-21T12:00:00.000Z",
    lastTime: "2026-12-21T13:05:00.000Z",
    lastPromptTokens: 50_000,
    ...overrides,
  };
}

function rowsOf(sections: ReturnType<typeof buildUsageSections>): Map<string, string> {
  return new Map(sections.flatMap((section) => section.rows.map((row) => [row.label.trim(), row.value])));
}

test("numbers use Spanish grouping and decimals with plain spaces", () => {
  assert.equal(formatInteger(1234567), "1.234.567");
  assert.equal(formatInteger(1234), "1.234");
  assert.equal(formatInteger(Number.NaN), "0");
  assert.equal(formatPercent(0.756), "76 %");
  assert.doesNotMatch(formatPercent(0.5), /[\u00a0\u202f]/);
});

test("costs show four decimals below one dollar and two above", () => {
  assert.equal(formatUsd(0), "US$ 0");
  assert.equal(formatUsd(-1), "US$ 0");
  assert.equal(formatUsd(0.0123), "US$ 0,0123");
  assert.equal(formatUsd(1234.5), "US$ 1.234,50");
});

test("the usage panel shows cost, requests, tokens and cache rate", () => {
  const rows = rowsOf(buildUsageSections(usageReport()));
  assert.equal(rows.get("Costo estimado"), "US$ 0,0123");
  assert.equal(rows.get("Peticiones"), "3 (2 turnos, 1 compactaciones)");
  assert.equal(rows.get("Duración"), "1 h 5 min");
  assert.equal(rows.get("Entrada"), "120.000");
  assert.equal(rows.get("con caché"), "90.000");
  assert.equal(rows.get("sin caché"), "30.000");
  assert.equal(rows.get("razonamiento"), "1.500");
  assert.equal(rows.get("Acierto de caché"), "75 %");
});

test("the usage panel flags requests without a known price", () => {
  const rows = rowsOf(buildUsageSections(usageReport({ unpricedRequests: 2 })));
  assert.equal(rows.get("Costo estimado"), "US$ 0,0123 (2 sin precio conocido)");
});

test("model and pruning sections appear only when relevant", () => {
  const single = buildUsageSections(usageReport({ byModel: { a: { ...usageReport(), requests: 3 } } }));
  assert.ok(!single.some((section) => section.title === "Por modelo"));
  assert.ok(!single.some((section) => section.title === "Ahorro por poda"));

  const totals = { ...usageReport() };
  const multi = buildUsageSections(
    usageReport({
      byModel: {
        "deepseek-flash": { ...totals, requests: 2 },
        custom: { ...totals, requests: 1, costUsd: 0, unpricedRequests: 1 },
      },
      prune: { events: 1, messages: 3, tokens: 45_000 },
    })
  );
  const rows = rowsOf(multi);
  assert.equal(rows.get("deepseek-flash"), "2 pet. · US$ 0,0123");
  assert.equal(rows.get("custom"), "1 pet. · sin precio");
  assert.equal(rows.get("Tokens menos por petición"), "≈ 45.000");
});

test("an empty session explains that usage appears after the first answer", () => {
  const sections = buildUsageSections(usageReport({ requests: 0, turns: 0, compactions: 0, cacheHitRate: null }));
  assert.equal(sections.length, 1);
  assert.match(sections[0].rows[0].value, /primera respuesta/);
});

function contextReport(overrides: Partial<ContextReport> = {}): ContextReport {
  return {
    categories: {
      systemPrompt: 6_000,
      toolDefinitions: 4_000,
      skills: 0,
      summary: 0,
      user: 2_000,
      assistant: 3_000,
      toolResults: 25_000,
    },
    total: 40_000,
    prunedMessages: 0,
    prunedTokens: 0,
    compactionThreshold: 209_715,
    contextWindow: 1_048_576,
    lastPromptTokens: 39_500,
    ...overrides,
  };
}

test("the context panel lists non-empty categories with their share and the distance to compaction", () => {
  const sections = buildContextSections(contextReport());
  const rows = rowsOf(sections);
  assert.equal(rows.get("Resultados de herramientas"), "25.000 (63 %)");
  assert.equal(rows.has("Skills cargadas"), false, "empty categories are hidden");
  assert.equal(rows.get("Total"), "40.000");
  assert.equal(rows.get("Compactación automática"), "a los 209.715 (faltan ≈ 169.715)");
  assert.equal(rows.get("Ventana del modelo"), "1.048.576");
  assert.equal(rows.get("Último turno (según el proveedor)"), "39.500");
  assert.ok(!sections.some((section) => section.title === "Poda"));
});

test("the context panel warns when the next request compacts and shows pruning", () => {
  const rows = rowsOf(
    buildContextSections(
      contextReport({ total: 250_000, lastPromptTokens: null, prunedMessages: 4, prunedTokens: 60_000 })
    )
  );
  assert.equal(rows.get("Compactación automática"), "a los 209.715 (se compacta en la próxima petición)");
  assert.equal(rows.has("Último turno (según el proveedor)"), false);
  assert.equal(rows.get("Tokens que ya no se envían"), "≈ 60.000");
});

test("the status line appends cache rate and cost only after the first request", () => {
  assert.equal(formatUsageStatus(usageReport()), "caché 75 % · ≈ US$ 0,0123");
  assert.equal(formatUsageStatus(usageReport({ requests: 0 })), null);
  assert.equal(formatUsageStatus(usageReport({ cacheHitRate: null })), "≈ US$ 0,0123");

  const entry = { status: "completed", activeTokens: 0 } as unknown as SessionEntry;
  const settings = {
    model: "deepseek-flash",
    thinkingEnabled: false,
    reasoningEffort: "high" as const,
    contextWindow: 1000,
  };
  assert.equal(buildStatusLine(entry, settings), "estado: completado · deepseek-flash");
  assert.equal(
    buildStatusLine(entry, settings, formatUsageStatus(usageReport())),
    "estado: completado · deepseek-flash · caché 75 % · ≈ US$ 0,0123"
  );
});

test("/consumo and /contexto resolve to read-only commands allowed while busy", () => {
  const items = buildSlashCommands([]);
  const usage = resolveSlashSubmission(items, "/consumo");
  const context = resolveSlashSubmission(items, "/contexto");
  assert.equal(usage?.kind === "command" && usage.item.kind, "usage");
  assert.equal(context?.kind === "command" && context.item.kind, "context");
  assert.equal(isBusyCommandAllowed("usage"), true);
  assert.equal(isBusyCommandAllowed("context"), true);
});
