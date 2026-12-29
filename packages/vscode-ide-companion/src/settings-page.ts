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
};

const SELECTIONS: readonly PermissionScopeSelection[] = ["default", "allow", "ask", "deny"];

export class SettingsPageController {
  constructor(private readonly deps: SettingsPageDeps) {}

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

  private refresh(notice?: { text: string; error?: boolean }): void {
    this.deps.post({ type: "settingsState", state: this.state(), ...(notice ? { notice } : {}) });
  }

  async handle(message: Record<string, unknown>): Promise<void> {
    const root = this.deps.projectRoot();
    try {
      switch (message.action) {
        case "load":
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
        default:
          return;
      }
    } catch (error) {
      this.refresh({ text: error instanceof Error ? error.message : String(error), error: true });
    }
  }
}
