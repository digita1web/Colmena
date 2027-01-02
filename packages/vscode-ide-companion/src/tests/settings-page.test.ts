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

test("every setting with something to recommend explains itself on hover", () => {
  const missing = SETTING_FIELDS.map((field) => `settingsPage.tip_${field.id}`).filter((key) => !hasKey(key));
  assert.deepEqual(missing, []);
});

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
    ...SETTING_FIELDS.filter((field) => field.risky).map((field) => `settingsPage.risk_${field.id}`),
    ...PERMISSION_SCOPES.map((scope) => `settingsPage.scopehelp_${scope}`),
    ...["read-out-cwd", "write-out-cwd", "delete-out-cwd"].map((scope) => `settingsPage.risk_scope_${scope}`),
    "settingsPage.risk_approval_never",
    "settingsPage.allowAll",
    "settingsPage.on",
    "settingsPage.off",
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
    // As getWebviewHtml does: the other placeholders first, the dictionary last, so its own
    // {{value}} placeholders stay for the page's T().
    .replace(/\{\{(?!i18nJson)[a-zA-Z]+\}\}/g, "x")
    .replace(/\{\{i18nJson\}\}/g, () => JSON.stringify(getMessages()).replace(/</g, "\\u003c"));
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
    openTerminal: (command) => void calls.push(`terminal:${command}`),
    openExternal: (url) => void calls.push(`external:${url}`),
    text: (key) => key,
  });
  const user = () => JSON.parse(fs.readFileSync(userFile, "utf8"));
  const last = () => posted[posted.length - 1] as { state: any; notice?: { text: string; error?: boolean } };
  return { controller, user, last, calls, userFile, posted };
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
  assert.deepEqual(state.recommended, {
    thinking: "max",
    reasoningSummary: "off",
    defaultMode: "allowAll",
    scope: "default",
    approval: "writes",
    compaction: "",
  });
  assert.equal(
    state.fields.find((field: { id: string }) => field.id === "autoPlan").recommended,
    false,
    "the automatic plan is recommended off: it cost 60% more in the measurements"
  );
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

/** Just enough of the DOM to run the page's script and read what it drew. */
function fakeDom() {
  type Node = {
    tag: string;
    attrs: Record<string, string>;
    children: Node[];
    textContent: string;
    className: string;
    value: string;
    checked: boolean;
    selected: boolean;
    title: string;
    dataset: Record<string, string>;
    listeners: Record<string, Array<(event: unknown) => void>>;
    appendChild(child: Node): Node;
    replaceChildren(...children: Node[]): void;
    setAttribute(name: string, value: string): void;
    addEventListener(name: string, listener: (event: unknown) => void): void;
  };
  const make = (tag: string): Node => ({
    tag,
    attrs: {},
    children: [],
    textContent: "",
    className: "",
    value: "",
    checked: false,
    selected: false,
    title: "",
    dataset: {},
    listeners: {},
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    replaceChildren(...children) {
      this.children = children;
    },
    setAttribute(name, value) {
      this.attrs[name] = value;
      if (name === "title") this.title = value;
    },
    addEventListener(name, listener) {
      (this.listeners[name] ??= []).push(listener);
    },
  });
  const byId: Record<string, Node> = {};
  for (const id of ["status", "nav", "content", "back", "search"]) byId[id] = make("div");
  let onMessage: ((event: { data: unknown }) => void) | undefined;
  const posted: unknown[] = [];
  const context = {
    acquireVsCodeApi: () => ({
      postMessage: (message: unknown) => posted.push(message),
      getState: () => ({}),
      setState: () => {},
    }),
    document: { createElement: make, getElementById: (id: string) => byId[id] },
    window: {
      addEventListener: (_name: string, listener: (event: { data: unknown }) => void) => (onMessage = listener),
    },
    setTimeout: () => 0,
  };
  const text = (node: Node): string => [node.textContent, node.title, ...node.children.map(text)].join(" ");
  return { context, byId, posted, send: (data: unknown) => onMessage?.({ data }), text };
}

test("the page draws the recommended badge, the explanation on hover and the warning for a risky choice", async (context) => {
  const s = setup(context);
  await s.controller.handle({ action: "set", id: "sandbox", value: false });
  const state = s.last().state;
  const dom = fakeDom();
  const filled = html
    .replace(/\{\{t:([A-Za-z0-9_.]+)\}\}/g, (_match, key: string) => t(key as MessageKey))
    // As getWebviewHtml does: the other placeholders first, the dictionary last, so its own
    // {{value}} placeholders stay for the page's T().
    .replace(/\{\{(?!i18nJson)[a-zA-Z]+\}\}/g, "x")
    .replace(/\{\{i18nJson\}\}/g, () => JSON.stringify(getMessages()).replace(/</g, "\\u003c"));
  const script = filled.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)![1]!;
  vm.runInNewContext(script, dom.context);
  assert.deepEqual(JSON.parse(JSON.stringify(dom.posted)), [{ type: "settings", action: "load" }]);

  const show = (section: string) => {
    // Each section button carries an icon and its name; its title is the name alone.
    const button = dom.byId.nav!.children.find(
      (node) => node.title === t(`settingsPage.section_${section}` as MessageKey)
    );
    button!.listeners.click![0]!({});
    return dom.text(dom.byId.content!);
  };
  dom.send({ type: "settingsState", state });
  const quality = show("quality");
  assert.match(quality, /Recommended/, "a setting at its recommended value says so");
  assert.match(
    quality,
    new RegExp(t("settingsPage.tip_verificationGate").slice(0, 30)),
    "the longer explanation is there on hover"
  );
  const sandbox = show("sandbox");
  assert.match(sandbox, new RegExp(t("settingsPage.risk_sandbox").slice(0, 30)), "turning the sandbox off warns");
  assert.match(sandbox, /Recommended: on/);
  const permissions = show("permissions");
  assert.match(permissions, new RegExp(t("settingsPage.scopehelp_write-out-cwd").slice(0, 25)));
});

test("privacy: a proxy is saved in its plain form, a bad one is refused, the preview masks, install and guide open", async (t) => {
  const s = setup(t);
  await s.controller.handle({ action: "privacyProxy", value: "socks5h://127.0.0.1:9050" });
  assert.equal(s.user().privacy.proxy, "socks5://127.0.0.1:9050");
  await s.controller.handle({ action: "privacyProxy", value: "127.0.0.1:9050" });
  assert.equal(s.last().notice?.error, true, "a bad address is refused");
  assert.equal(s.user().privacy.proxy, "socks5://127.0.0.1:9050", "the good one stays");

  await s.controller.handle({ action: "privacyPreview", text: "Escríbeme a ana@cliente.co" });
  const preview = s.posted.find((message) => message.type === "privacyPreview") as { masked: string } | undefined;
  assert.ok(preview && !preview.masked.includes("ana@cliente.co") && preview.masked.includes("<EMAIL_ADDRESS_"));

  await s.controller.handle({ action: "privacyInstallTor" });
  assert.ok(
    s.calls.some((call) => call.startsWith("terminal:") || call.startsWith("external:https://www.torproject.org"))
  );
  await s.controller.handle({ action: "privacyGuide" });
  assert.ok(s.calls.some((call) => call.endsWith("docs/guia-modo-privado.md")));

  await s.controller.handle({ action: "privacyDetect" });
  const state = s.last().state;
  assert.equal(state.privacy.tor.checked, true);
  assert.ok(
    Array.isArray(state.privacy.identity) && state.privacy.identity.length >= 1,
    "what is hidden on its own is shown"
  );
});

test("local models: found on request, used with one click, and only the two known sites open", async (t) => {
  const s = setup(t);
  await s.controller.handle({ action: "localDetect" });
  const state = s.last().state;
  assert.ok(Array.isArray(state.local.servers), "the search result is in the state");
  await s.controller.handle({ action: "openUrl", url: "https://evil.example" });
  await s.controller.handle({ action: "openUrl", url: "https://ollama.com/download" });
  assert.deepEqual(
    s.calls.filter((call) => call.startsWith("external:")),
    ["external:https://ollama.com/download"]
  );
  const ollama = state.local.servers.find((server: { kind: string }) => server.kind === "ollama");
  if (ollama?.models.length) {
    await s.controller.handle({ action: "localUse", baseURL: ollama.baseURL, model: ollama.models[0].name });
    assert.equal(s.user().env.BASE_URL, ollama.baseURL);
    assert.equal(s.user().env.MODEL, ollama.models[0].name);
  }
});

test("a stopped Ollama gets a start button: the command is typed in a terminal and the page updates when it answers", async (t) => {
  const s = setup(t);
  let running = false;
  const ollama = { kind: "ollama", baseURL: "http://127.0.0.1:11434/v1", models: [] };
  (s.controller as any).deps.local = {
    detect: async () => (running ? [ollama] : []),
    findOllama: () => ({ installed: true, service: true }),
    pollMs: 5,
  };
  await s.controller.handle({ action: "localDetect" });
  assert.deepEqual(s.last().state.local.ollama, { installed: true, running: false });
  await s.controller.handle({ action: "localOllamaPower", value: "start" });
  assert.ok(s.calls.includes("terminal:sudo systemctl start ollama"));
  assert.equal(s.last().notice?.text, "localPowerSudo");
  running = true;
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(s.last().state.local.ollama, { installed: true, running: true });
  assert.equal(s.last().notice?.text, "localOllamaOn");
  await s.controller.handle({ action: "localOllamaPower", value: "stop" });
  assert.ok(s.calls.includes("terminal:sudo systemctl stop ollama"));
  running = false;
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(s.last().state.local.ollama.running, false);
});
