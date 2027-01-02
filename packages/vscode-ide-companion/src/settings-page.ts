/**
 * The settings page the panel's gear opens. It draws what core describes and saves each change at
 * once to the user's own settings, as Cline does (docs/investigacion/ajustes-vscode.md): the fields of
 * settings-editor.ts, the permissions through permission-settings.ts (the /permissions editor), the
 * model through writeModelConfigSelection (the model chip), the compaction threshold through
 * writeContextSettingsSelection (/ajustes) and connectors through the connector catalog and the
 * session's own MCP calls (/conectores and /mcp).
 */
import * as fs from "fs";
import * as path from "path";
import {
  CONNECTORS,
  DEEPSEEK_V4_MODELS,
  PERMISSION_SCOPES,
  SETTING_FIELDS,
  addConnectorToUserSettings,
  contextFix,
  detectLocalServers,
  findOllama,
  isLocalBaseUrl,
  loadOllamaModel,
  localModelProblems,
  ollamaPowerCommand,
  writeLocalConnection,
  type LocalServer,
  type OllamaInstall,
  detectTorPort,
  detectedIdentity,
  parsePrivacyProxy,
  previewPrivacy,
  probeExitAddress,
  torInstall,
  getPermissionScopeSelection,
  getProjectSettingsPath,
  getUserSettingsPath,
  isOpenRouterBaseUrl,
  readSettingValues,
  readSettings,
  setUserMcpServerApproval,
  writeContextSettingsSelection,
  writeModelConfigSelection,
  writePermissionSettingsChanges,
  writeReasoningSummarySelection,
  writeUserSetting,
  type McpServerStatus,
  type PermissionScope,
  type PermissionScopeSelection,
  type ReasoningEffort,
  type ResolvedDeepcodingSettings,
} from "colmena-core";

export type SettingsPageDeps = {
  projectRoot: () => string;
  resolveSettings: () => ResolvedDeepcodingSettings;
  post: (message: Record<string, unknown>) => void;
  openFile: (filePath: string) => Promise<void>;
  /** The provider and key screen (api-key-setup.html). */
  openProvider: () => void;
  /** The model chip's picker: a searchable list on OpenRouter. */
  chooseModel: () => Promise<void>;
  backToChat: () => void;
  /** Redraws the page after the interface language changed. */
  reload: () => void;
  mcp: {
    status: () => McpServerStatus[];
    reconnect: (name: string) => Promise<void>;
    signOut: (name: string) => void;
    remove: (name: string) => boolean;
  };
  version: string;
  /** A terminal with `command` typed in and not run: the user reads it and presses Enter. */
  openTerminal: (command: string, name?: string) => void;
  openExternal: (url: string) => void;
  /** A page message in the interface language (settingsPage.<key>). */
  text: (key: string, params?: Record<string, string | number>) => string;
  /** For tests: how local servers and an installed Ollama are found, and how often a start is checked. */
  local?: { detect?: () => Promise<LocalServer[]>; findOllama?: () => OllamaInstall; pollMs?: number };
};

/** The guide for privacy mode, written for someone who does not program. */
const PRIVACY_GUIDE_URL = "https://github.com/digita1web/Colmena/blob/main/docs/guia-modo-privado.md";

const SELECTIONS: readonly PermissionScopeSelection[] = ["default", "allow", "ask", "deny"];

export class SettingsPageController {
  constructor(private readonly deps: SettingsPageDeps) {}

  /** Whether Tor answers here, checked when the page opens and on request. */
  private tor: { port: number | null; checked: boolean } = { port: null, checked: false };
  /** Local model servers found on request: null until the user looks. */
  private local: LocalServer[] | null = null;
  /** Whether Ollama is installed, read with each search: a stopped Ollama gets a button to start it. */
  private ollama: OllamaInstall | null = null;
  /** The running check after a start or stop; a newer one replaces it. */
  private powerWatch = 0;
  /** The last connection test: the address the provider sees. */
  private exit: { ip: string; tor: boolean } | { failed: string } | null = null;

  /** Everything the page shows, read fresh each time. */
  state(): Record<string, unknown> {
    const resolved = this.deps.resolveSettings();
    const projectRoot = this.deps.projectRoot();
    const user = readSettings() ?? {};
    const userServers = user.mcpServers ?? {};
    const statuses = new Map(this.deps.mcp.status().map((status) => [status.name, status]));
    return {
      version: this.deps.version,
      platform: process.platform,
      paths: { user: getUserSettingsPath(), project: getProjectSettingsPath(projectRoot) },
      model: {
        openRouter: isOpenRouterBaseUrl(resolved.baseURL),
        local: isLocalBaseUrl(resolved.baseURL),
        model: resolved.model,
        thinkingEnabled: resolved.thinkingEnabled,
        reasoningEffort: resolved.reasoningEffort,
        reasoningSummary: resolved.experimental.reasoningSummary,
        deepseekModels: [...new Set(["deepseek-flash", ...DEEPSEEK_V4_MODELS])],
      },
      // Colmena's defaults, chosen from measurements (bench/results): what the page marks as
      // recommended. On OpenRouter thinking depends on the model, so nothing is recommended there.
      recommended: {
        thinking: isOpenRouterBaseUrl(resolved.baseURL) ? null : "max",
        reasoningSummary: "off",
        defaultMode: "allowAll",
        scope: "default",
        approval: "writes",
        compaction: "",
      },
      riskyScopes: ["read-out-cwd", "write-out-cwd", "delete-out-cwd"],
      fields: readSettingValues(resolved, projectRoot).map((value) => ({
        ...SETTING_FIELDS.find((field) => field.id === value.id),
        ...value,
      })),
      permissions: {
        defaultMode: user.permissions?.defaultMode ?? "allowAll",
        effectiveDefaultMode: resolved.permissions.defaultMode,
        scopes: Object.fromEntries(
          PERMISSION_SCOPES.map((scope) => [scope, getPermissionScopeSelection(user.permissions, scope)])
        ),
      },
      context: {
        contextWindow: resolved.contextWindow,
        autoCompactWindow: resolved.autoCompactWindow,
        pruning: resolved.toolOutputPruning !== false,
      },
      local: this.local && {
        ollama: {
          installed: this.ollama?.installed === true,
          running: this.local.some((server) => server.kind === "ollama"),
        },
        servers: this.local.map((server) => ({
          kind: server.kind,
          baseURL: server.baseURL,
          fix: contextFix(server.kind),
          models: server.models.map((model) => ({
            ...model,
            problems: localModelProblems(model),
            inUse: resolved.baseURL === server.baseURL && resolved.model === model.name,
          })),
        })),
      },
      privacy: {
        enabled: resolved.privacy?.enabled === true,
        terms: resolved.privacy?.terms ?? [],
        proxy: resolved.privacy?.proxy ?? "",
        identity: (() => {
          const found = detectedIdentity();
          return [found.home, ...found.terms];
        })(),
        tor: this.tor,
        install: torInstall(),
        exit: this.exit,
      },
      connectors: {
        configured: Object.entries(resolved.mcpServers ?? {}).map(([name, config]) => {
          const status = statuses.get(name);
          return {
            name,
            remote: "url" in config && Boolean(config.url),
            fromUser: name in userServers,
            approval: config.approval ?? "writes",
            status: status?.status ?? "starting",
            tools: status?.toolCount ?? 0,
            canSignOut: status?.canSignOut === true,
            error: status?.error ?? null,
          };
        }),
        catalog: CONNECTORS.map((connector) => ({
          id: connector.id,
          name: connector.name,
          category: connector.category,
          auth: connector.auth.kind,
          added: Boolean(resolved.mcpServers?.[connector.id]),
        })),
      },
    };
  }

  private detectLocal(): Promise<LocalServer[]> {
    return (this.deps.local?.detect ?? detectLocalServers)();
  }

  /**
   * After the start or stop command is typed in, checks every two seconds for a minute and a half
   * whether Ollama answers, and shows the new state once it does (or stops answering).
   */
  private async watchOllama(running: boolean): Promise<void> {
    const id = ++this.powerWatch;
    const pollMs = this.deps.local?.pollMs ?? 2000;
    for (let attempt = 0; attempt < 45; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, pollMs));
      if (id !== this.powerWatch) return;
      const servers = await this.detectLocal();
      if (id !== this.powerWatch) return;
      if (servers.some((server) => server.kind === "ollama") === running) {
        this.local = servers;
        this.refresh({ text: this.deps.text(running ? "localOllamaOn" : "localOllamaOff") });
        return;
      }
    }
  }

  private refresh(notice?: { text: string; error?: boolean }): void {
    this.deps.post({ type: "settingsState", state: this.state(), ...(notice ? { notice } : {}) });
  }

  async handle(message: Record<string, unknown>): Promise<void> {
    const root = this.deps.projectRoot();
    try {
      switch (message.action) {
        case "load":
          this.refresh();
          // Tor is looked for after the page is drawn, so opening it never waits on the network.
          this.tor = { port: await detectTorPort(), checked: true };
          return this.refresh();
        case "back":
          return this.deps.backToChat();
        case "provider":
          return this.deps.openProvider();
        case "chooseModel":
          await this.deps.chooseModel();
          return this.refresh();
        case "openFile": {
          const file = message.which === "project" ? getProjectSettingsPath(root) : getUserSettingsPath();
          if (!fs.existsSync(file)) {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, "{}\n", { mode: 0o600 });
          }
          return this.deps.openFile(file);
        }
        case "set": {
          const id = String(message.id ?? "");
          const before = this.deps.resolveSettings().language;
          writeUserSetting(id, message.value ?? null);
          if (id === "language" && this.deps.resolveSettings().language !== before) return this.deps.reload();
          return this.refresh();
        }
        case "model": {
          const current = this.deps.resolveSettings();
          writeModelConfigSelection(
            {
              model: typeof message.model === "string" && message.model.trim() ? message.model.trim() : current.model,
              thinkingEnabled:
                typeof message.thinkingEnabled === "boolean" ? message.thinkingEnabled : current.thinkingEnabled,
              reasoningEffort: (["low", "high", "max"].includes(String(message.reasoningEffort))
                ? message.reasoningEffort
                : current.reasoningEffort) as ReasoningEffort,
            },
            {
              model: current.model,
              thinkingEnabled: current.thinkingEnabled,
              reasoningEffort: current.reasoningEffort,
            },
            root,
            "user"
          );
          return this.refresh();
        }
        case "reasoningSummary":
          writeReasoningSummarySelection(message.value === "on" ? "on" : "off", root, "user");
          return this.refresh();
        case "permissionMode":
          writePermissionSettingsChanges(
            "user",
            { defaultMode: message.value === "askAll" ? "askAll" : "allowAll" },
            root
          );
          return this.refresh();
        case "permissionScope": {
          const scope = String(message.scope) as PermissionScope;
          const selection = String(message.value) as PermissionScopeSelection;
          if (!PERMISSION_SCOPES.includes(scope) || !SELECTIONS.includes(selection)) return this.refresh();
          writePermissionSettingsChanges("user", { scopes: { [scope]: selection } }, root);
          return this.refresh();
        }
        case "compaction": {
          const value = message.value === null || message.value === "" ? null : Number(message.value);
          writeContextSettingsSelection(
            { kind: "compaction", autoCompactWindow: value },
            this.deps.resolveSettings().contextWindow,
            root,
            "user"
          );
          return this.refresh();
        }
        case "pruning":
          writeContextSettingsSelection(
            { kind: "pruning", enabled: message.value === true },
            this.deps.resolveSettings().contextWindow,
            root,
            "user"
          );
          return this.refresh();
        case "addConnector": {
          const connector = CONNECTORS.find((item) => item.id === message.id);
          if (!connector) return this.refresh();
          addConnectorToUserSettings(connector.id, connector.config);
          this.refresh();
          // A server that needs a sign-in opens the browser now, as /conectores does.
          await this.deps.mcp.reconnect(connector.id);
          return this.refresh();
        }
        case "reconnectConnector":
          this.refresh();
          await this.deps.mcp.reconnect(String(message.name));
          return this.refresh();
        case "signOutConnector":
          this.deps.mcp.signOut(String(message.name));
          return this.refresh();
        case "removeConnector":
          this.deps.mcp.remove(String(message.name));
          return this.refresh();
        case "connectorApproval": {
          const approval = String(message.value);
          if (approval === "writes" || approval === "always" || approval === "never")
            setUserMcpServerApproval(String(message.name), approval);
          return this.refresh();
        }
        case "localDetect":
          this.local = await this.detectLocal();
          this.ollama = (this.deps.local?.findOllama ?? findOllama)();
          return this.refresh();
        case "localOllamaPower": {
          const start = message.value === "start";
          const install = this.ollama ?? (this.deps.local?.findOllama ?? findOllama)();
          if (start && !install.installed) return this.refresh();
          const command = ollamaPowerCommand(start ? "start" : "stop", install);
          this.deps.openTerminal(command, "Colmena: Ollama");
          this.refresh({
            text: this.deps.text(command.startsWith("sudo ") ? "localPowerSudo" : "localPowerTyped"),
          });
          void this.watchOllama(start);
          return;
        }
        case "localUse": {
          const server = (this.local ?? []).find((item) => item.baseURL === message.baseURL);
          const model = server?.models.find((item) => item.name === message.model);
          if (!server || !model) return this.refresh();
          let context = model.loadedContext;
          // Ollama tells the context it loads a model with only once loaded.
          if (server.kind === "ollama" && context === null) {
            this.refresh({ text: this.deps.text("localLoading", { model: model.name }) });
            context = await loadOllamaModel(server.baseURL.replace(/\/v1$/, ""), model.name);
            model.loadedContext = context;
          }
          writeLocalConnection({ baseURL: server.baseURL, model: model.name, contextWindow: context });
          return this.refresh({ text: this.deps.text("localSaved", { model: model.name }) });
        }
        case "privacyDetect":
          this.tor = { port: await detectTorPort(), checked: true };
          return this.refresh();
        case "privacyUseTor": {
          const port = this.tor.port ?? (await detectTorPort());
          this.tor = { port, checked: true };
          if (!port) return this.refresh();
          writeUserSetting("privacyProxy", `socks5://127.0.0.1:${port}`);
          writeUserSetting("privacy", true);
          this.exit = null;
          return this.refresh();
        }
        case "privacyProxy": {
          const value = typeof message.value === "string" ? message.value.trim() : "";
          if (value) parsePrivacyProxy(value);
          writeUserSetting("privacyProxy", value || null);
          this.exit = null;
          return this.refresh();
        }
        case "privacyTest": {
          const proxy = this.deps.resolveSettings().privacy?.proxy;
          if (!proxy) return this.refresh();
          const result = await probeExitAddress(proxy);
          this.exit = result.outcome === "ok" ? { ip: result.ip, tor: result.tor } : { failed: result.detail };
          return this.refresh();
        }
        case "privacyInstallTor": {
          const install = torInstall();
          if (install.kind === "command") this.deps.openTerminal(install.command);
          else this.deps.openExternal(install.url);
          return this.refresh();
        }
        case "privacyPreview": {
          const text = typeof message.text === "string" ? message.text.slice(0, 2000) : "";
          const terms = this.deps.resolveSettings().privacy?.terms ?? [];
          this.deps.post({ type: "privacyPreview", masked: previewPrivacy(text, terms) });
          return;
        }
        case "openUrl": {
          const url = String(message.url ?? "");
          // Only the two sites the page links to: the webview cannot open anything else through here.
          if (url === "https://ollama.com/download" || url === "https://lmstudio.ai") this.deps.openExternal(url);
          return;
        }
        case "privacyGuide":
          this.deps.openExternal(PRIVACY_GUIDE_URL);
          return;
        default:
          return;
      }
    } catch (error) {
      this.refresh({ text: error instanceof Error ? error.message : String(error), error: true });
    }
  }
}
