import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import vm from "node:vm";
import {
  CONNECTORS,
  PERMISSION_SCOPES,
  SETTING_FIELDS,
  getMessages,
  resolveCurrentSettings,
  t,
  type MessageKey,
} from "colmena-core";
import { SettingsPageController } from "../settings-page.js";

const html = fs.readFileSync(new URL("../../resources/settings.html", import.meta.url), "utf8");

function hasKey(key: string): boolean {
  const value = key
    .split(".")
    .reduce<unknown>(
      (node, part) => (node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined),
      getMessages()
    );
  return typeof value === "string";
}

test("every text the settings page shows exists in the dictionary, including the ones built from names", () => {
  const literal = [...html.matchAll(/\bS\("([A-Za-z0-9_-]+)"\s*[,)]/g)].map((match) => `settingsPage.${match[1]}`);
  const placeholders = [...html.matchAll(/\{\{t:([A-Za-z0-9_.]+)\}\}/g)].map((match) => match[1]!);
  const built = [
    ...SETTING_FIELDS.map((field) => `settingsPage.field_${field.id}`),
    ...PERMISSION_SCOPES.map((scope) => `settingsPage.scope_${scope}`),
    ...["model", "permissions", "quality", "sandbox", "connectors", "general", "about"].map(
      (name) => `settingsPage.section_${name}`
    ),
    ...["default", "allow", "ask", "deny"].map((value) => `settingsPage.sel_${value}`),
    ...["writes", "always", "never"].map((value) => `settingsPage.approval_${value}`),
    ...["ready", "starting", "reconnecting", "failed", "auth_required"].map((value) => `settingsPage.status_${value}`),
    ...[...new Set(CONNECTORS.map((connector) => connector.auth.kind))].map((kind) => `settingsPage.auth_${kind}`),
    "settingsPage.lang_es",
    "settingsPage.lang_en",
    "settingsPage.history_saveAll",
    "settingsPage.history_none",
  ];
  const missing = [...new Set([...literal, ...placeholders, ...built])].filter((key) => !hasKey(key));
  assert.deepEqual(missing, []);
});

test("the page's script is valid once the extension fills in its placeholders", () => {
  const filled = html
    .replace(/\{\{t:([A-Za-z0-9_.]+)\}\}/g, (_match, key: string) => t(key as MessageKey))
    .replace(/\{\{i18nJson\}\}/g, () => JSON.stringify(getMessages()).replace(/</g, "\\u003c"))
    .replace(/\{\{[a-zA-Z]+\}\}/g, "x");
  const script = filled.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script);
  assert.doesNotThrow(() => new vm.Script(script!));
  assert.doesNotMatch(html, /innerHTML/, "texts from settings files are never parsed as HTML");
});

function setup(t: TestContext) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-vscode-settings-"));
  const project = path.join(home, "project");
  fs.mkdirSync(project, { recursive: true });
  const userFile = path.join(home, ".colmena", "settings.json");
  const env = process.env;
  process.env = Object.fromEntries(
    Object.entries(env).filter(([key]) => !/^(DEEPCODE|COLMENA)_/.test(key) || key === "COLMENA_LANGUAGE")
  );
  t.mock.method(os, "homedir", () => home);
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    process.env = env;
    fs.rmSync(home, { recursive: true, force: true });
  });
  const posted: Array<Record<string, unknown>> = [];
  const calls: string[] = [];
  const controller = new SettingsPageController({
    projectRoot: () => project,
    resolveSettings: () => resolveCurrentSettings(project),
    post: (message) => posted.push(message),
    openFile: async (file) => void calls.push(`open ${path.basename(file)}`),
    openProvider: () => void calls.push("provider"),
    chooseModel: async () => void calls.push("chooseModel"),
    backToChat: () => void calls.push("back"),
    reload: () => void calls.push("reload"),
    mcp: {
      status: () => [],
      reconnect: async (name) => void calls.push(`reconnect ${name}`),
      signOut: (name) => void calls.push(`signOut ${name}`),
      remove: (name) => (calls.push(`remove ${name}`), true),
    },
    version: "9.9.9",
  });
  const user = () => JSON.parse(fs.readFileSync(userFile, "utf8"));
  const last = () => posted[posted.length - 1] as { state: any; notice?: { text: string; error?: boolean } };
  return { controller, user, last, calls, userFile };
}

test("the state lists the sections' values, and each change is saved at once to the user's settings", async (t) => {
  const s = setup(t);
  await s.controller.handle({ action: "load" });
  const state = s.last().state;
  assert.equal(state.version, "9.9.9");
  assert.ok(
    state.fields.some((field: { id: string; kind: string }) => field.id === "qualityGate" && field.kind === "boolean")
  );
  assert.equal(state.permissions.defaultMode, "allowAll");
  assert.ok(state.connectors.catalog.length > 5);

  await s.controller.handle({ action: "set", id: "requireTests", value: false });
  assert.equal(s.user().verificationGate.requireTests, false);
  await s.controller.handle({ action: "permissionScope", scope: "network", value: "ask" });
  assert.deepEqual(s.user().permissions.ask, ["network"]);
  await s.controller.handle({ action: "permissionMode", value: "askAll" });
  assert.equal(s.user().permissions.defaultMode, "askAll");
  await s.controller.handle({ action: "model", thinkingEnabled: true, reasoningEffort: "low" });
  assert.equal(s.user().reasoningEffort, "low");
  await s.controller.handle({ action: "reasoningSummary", value: "on" });
  assert.equal(s.user().experimental.reasoningSummary, "on");
});

test("connectors are added to the user's settings and connected; approval and removal go through core", async (t) => {
  const s = setup(t);
  const connector = CONNECTORS.find((item) => item.auth.kind === "none")!;
  await s.controller.handle({ action: "addConnector", id: connector.id });
  assert.ok(s.user().mcpServers[connector.id]);
  assert.ok(s.calls.includes(`reconnect ${connector.id}`), "connected right away, as /conectores does");
  await s.controller.handle({ action: "connectorApproval", name: connector.id, value: "always" });
  assert.equal(s.user().mcpServers[connector.id].approval, "always");
  await s.controller.handle({ action: "removeConnector", name: connector.id });
  assert.ok(s.calls.includes(`remove ${connector.id}`));
  await s.controller.handle({ action: "addConnector", id: "not-a-connector" });
  assert.equal(Object.keys(s.user().mcpServers).length, 1, "an unknown id adds nothing");
});

test("a value that does not fit is reported on the page and nothing is written", async (t) => {
  const s = setup(t);
  await s.controller.handle({ action: "set", id: "autoReviewLines", value: 0 });
  assert.equal(s.last().notice?.error, true);
  assert.equal(fs.existsSync(s.userFile), false);
});

test("changing the language redraws the page; the other actions reach the panel", async (t) => {
  const s = setup(t);
  await s.controller.handle({ action: "set", id: "language", value: "en" });
  await s.controller.handle({ action: "provider" });
  await s.controller.handle({ action: "back" });
  await s.controller.handle({ action: "openFile", which: "user" });
  assert.deepEqual(s.calls, ["reload", "provider", "back", "open settings.json"]);
});
