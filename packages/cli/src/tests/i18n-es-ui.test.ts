import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToString } from "ink";
import {
  resolveSettingsSources,
  setLanguage,
  type AskPermissionRequest,
  type SessionEntry,
} from "@vegamo/deepcode-core";
import { WelcomeScreen } from "../ui/views/WelcomeScreen";
import { SessionList, formatSessionStatus } from "../ui/views/SessionList";
import { PermissionPrompt } from "../ui/views/PermissionPrompt";
import { ShortcutsPanel } from "../ui/views/ShortcutsPanel";
import { buildExitSummaryText, buildResumeHintText } from "../ui/exit-summary";
import { buildStatusLine } from "../ui/utils";
import { stripTerminalControls } from "./terminal-output";
import { terminal } from "./terminal-helper";

/** Components that read the keyboard must be unmounted, or the test process never exits. */
async function renderInteractive(t: TestContext, element: React.ReactElement): Promise<string> {
  const h = await terminal(t, element, 120);
  return h.frame();
}

// Spanish interface; each test file runs in its own process.
process.env.COLMENA_LANGUAGE = "es";
setLanguage("es");

const render = (element: React.ReactElement, columns = 120) =>
  stripTerminalControls(renderToString(element, { columns }));

test("the welcome screen shows the Colmena name, settings and a tip in Spanish", () => {
  const settings = resolveSettingsSources({}, {}, { model: "deepseek-flash", baseURL: "https://x" }, {});
  const output = render(
    React.createElement(WelcomeScreen, { projectRoot: "/project", settings, skills: [], width: 120 })
  );
  assert.match(output, /> ?_ Colmena/);
  assert.match(output, /Modelo\s+deepseek-flash/);
  assert.match(output, /Pensamiento\s+sí/);
  assert.match(output, /Esfuerzo\s+max/);
  assert.match(output, /Carpeta/);
  assert.match(output, /Consejo: /);
  assert.doesNotMatch(output, /Deep Code|Tips:/);
});

test("the session list and its statuses are in Spanish", async (t) => {
  const session = {
    id: "s1",
    summary: "",
    status: "completed",
    updateTime: "2026-12-20T10:00:00.000Z",
  } as unknown as SessionEntry;
  const output = await renderInteractive(
    t,
    React.createElement(SessionList, { sessions: [session], onSelect: () => undefined, onCancel: () => undefined })
  );
  assert.match(output, /Retomar una sesión/);
  assert.match(output, /\(1 en total\)/);
  assert.match(output, /Escribe para buscar/);
  assert.match(output, /Sin título/);
  assert.match(output, /\(completada\)/);
  assert.equal(formatSessionStatus("processing"), "en curso");
  assert.equal(formatSessionStatus("permission_denied"), "denegada");
});

test("the empty session list explains how to go back", async (t) => {
  const output = await renderInteractive(
    t,
    React.createElement(SessionList, { sessions: [], onSelect: () => undefined, onCancel: () => undefined })
  );
  assert.match(output, /No hay sesiones anteriores\./);
  assert.match(output, /Pulsa Esc para volver\./);
});

test("the permission prompt asks in Spanish and describes the scope", async (t) => {
  const request: AskPermissionRequest = {
    toolCallId: "1",
    name: "Bash",
    command: "rm -rf build",
    scopes: ["delete-in-cwd"],
  };
  const output = await renderInteractive(
    t,
    React.createElement(PermissionPrompt, {
      requests: [request],
      planMode: false,
      onSubmit: () => undefined,
      onCancel: () => undefined,
    })
  );
  assert.match(output, /Permiso requerido/);
  assert.match(output, /¿Quieres continuar\?/);
  assert.match(output, /1\. Sí/);
  assert.match(output, /Sí, y durante esta sesión permitir borrados dentro de este proyecto/);
  assert.match(output, /Sí, y permitir siempre borrados dentro de este proyecto/);
  assert.match(output, /No/);
  assert.match(output, /Esc interrumpir/);
});

test("the shortcuts panel is in Spanish", () => {
  const output = render(React.createElement(ShortcutsPanel, { width: 120, busy: false }));
  assert.match(output, /Atajos de teclado/);
  assert.match(output, /Enviar mensaje/);
  assert.match(output, /Salir \(dos veces\)/);
});

test("the exit summary and resume hint are in Spanish and use the colmena command", () => {
  const session = {
    usagePerModel: { "deepseek-flash": { prompt_tokens: 1000, completion_tokens: 10, total_reqs: 2 } },
  } as unknown as SessionEntry;
  const summary = stripTerminalControls(buildExitSummaryText({ session }));
  assert.match(summary, /¡Hasta pronto!/);
  assert.match(summary, /Uso por modelo/);
  assert.match(summary, /Tokens entrada/);
  assert.equal(
    stripTerminalControls(buildResumeHintText("abc")!),
    "Para continuar esta sesión, ejecuta colmena --resume abc"
  );
});

test("the status line translates the session status", () => {
  const settings = { model: "m", thinkingEnabled: false, reasoningEffort: "high" as const, contextWindow: 1000 };
  const line = (status: string) => buildStatusLine({ status, activeTokens: 0 } as unknown as SessionEntry, settings);
  assert.equal(line("processing"), "estado: procesando · m");
  assert.equal(line("waiting_for_user"), "estado: esperando tu respuesta · m");
  assert.equal(line("something-new"), "estado: something-new · m", "unknown statuses pass through");
});
