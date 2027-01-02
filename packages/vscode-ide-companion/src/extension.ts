import { getProjectConfigDir, getUserConfigDir } from "colmena-core/common/paths";
import * as vscode from "vscode";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import OpenAI from "openai";
import MarkdownIt from "markdown-it";
import type { SessionMessage, SessionMessageTab } from "colmena-core";
import {
  SessionManager,
  type LlmRetryEvent,
  type LlmStreamProgress,
  type PermissionScope,
  type SessionEntry,
  type SkillInfo,
  type UserPromptContent,
  type UserToolPermission,
  resolveSettingsSources,
  type DeepcodingSettings,
  type ReasoningEffort,
  type ResolvedDeepcodingSettings,
  type SettingsTrace,
  setShellIfWindows,
  setLanguage,
  getMessages,
  getLanguage,
  t,
  type MessageKey,
  writeModelConfigSelection,
  describeHeldSetting,
  printable,
  getProjectTrust,
  projectSettingsUnderTrust,
  trustProject,
  getDefaultSettingsTarget,
} from "colmena-core";
import {
  OPENROUTER_DEFAULT_MODEL,
  isOpenRouterBaseUrl,
  listOpenRouterModels,
  type OpenRouterModel,
} from "colmena-core";
import { getNonce } from "./utils.js";
import { SettingsPageController } from "./settings-page.js";
import { planToolTab } from "./tool-tabs.js";

const PERMISSION_MODE_KEY = "colmena.permissionMode";
import { ApiKeySetupController } from "./api-key-setup.js";
import { AttachmentPreviews } from "./attachment-previews.js";
import { handleWebviewMessage, postUndoState, releaseQueueEdit, refreshSessionHistory } from "./provider.js";
import { createSharpLoader } from "./sharp-loader.js";
import { prepareToolDiffContent } from "./tool-diff.js";
import { buildTrajectory, TrajectoryController, type TrajectoryPanel, type TrajectorySnapshot } from "./trajectory.js";

const DEFAULT_MODEL = "deepseek-v4-pro";
const DEFAULT_BASE_URL = "https://api.deepseek.com";

type ReasoningMessageParams = {
  reasoning_content?: string;
};

/** Contents of the read-only tabs that show tool results, under the colmena-tool: scheme. */
class ToolTabDocuments implements vscode.TextDocumentContentProvider {
  static readonly scheme = "colmena-tool";
  private readonly contents = new Map<string, string>();
  private next = 0;

  add(name: string, content: string): vscode.Uri {
    // A fresh path per tab, so reopening a result never shows stale content.
    const uri = vscode.Uri.from({ scheme: ToolTabDocuments.scheme, path: `/${++this.next}/${name}` });
    this.contents.set(uri.toString(), content);
    // Only the latest results are kept in memory.
    if (this.contents.size > 100) this.contents.delete(this.contents.keys().next().value as string);
    return uri;
  }

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.contents.get(uri.toString()) ?? "";
  }
}

export class ColmenaViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = "colmena.chatView";

  private readonly context: vscode.ExtensionContext;
  private webviewView: vscode.WebviewView | undefined;
  private apiKeySetup?: ApiKeySetupController;
  /** Read-only documents for the tabs that show a tool's result. */
  private readonly toolTabs = new ToolTabDocuments();
  /** The trust question is asked once per window, when the panel first opens. */
  private projectTrustAsked = false;
  private readonly md: MarkdownIt;
  private readonly attachmentPreviews = new AttachmentPreviews();
  private readonly sessionManager: SessionManager;
  private unsubscribeRuntime?: () => void;
  private readonly trajectory: TrajectoryController;
  private readonly trajectorySnapshots = new WeakMap<TrajectoryPanel, TrajectorySnapshot>();

  constructor(context: vscode.ExtensionContext) {
    this.context = context;
    context.subscriptions.push(
      vscode.workspace.registerTextDocumentContentProvider(ToolTabDocuments.scheme, this.toolTabs)
    );
    this.md = new MarkdownIt({
      html: false,
      linkify: false,
      breaks: true,
    });
    this.sessionManager = new SessionManager({
      projectRoot: this.getWorkspaceRoot(),
      loadSharp: createSharpLoader({
        workspaceRoot: this.getWorkspaceRoot(),
        storageRoot: context.globalStorageUri.fsPath,
        sharpVersion: __COLMENA_SHARP_VERSION__,
        notifyInstalling: async (task) =>
          await vscode.window.withProgress(
            {
              location: vscode.ProgressLocation.Notification,
              title: t("extension.installingReadImage"),
            },
            async (progress) => {
              let reportedPercent = 0;
              return await task(({ percent, message }) => {
                const nextPercent = Math.max(reportedPercent, Math.min(100, Math.round(percent)));
                progress.report({
                  increment: nextPercent - reportedPercent,
                  message: `${nextPercent}% - ${message}`,
                });
                reportedPercent = nextPercent;
              });
            }
          ),
      }),
      createOpenAIClient: () => this.createOpenAIClient(),
      getResolvedSettings: () => this.resolveCurrentSettings(),
      renderMarkdown: (text) => this.md.render(text),
      onUserMessage: (message) => {
        this.trajectory?.invalidate();
        this.sendMessage({ type: "appendMessage", message, shouldConnect: false });
        postUndoState(this.sessionManager, (message) => this.sendMessage(message));
      },
      onAssistantMessage: (message: SessionMessage, shouldConnect: boolean) => {
        this.trajectory?.invalidate();
        if (!this.webviewView) {
          return;
        }
        if (message.visible === false) {
          return;
        }
        if (message.role !== "tool") {
          const reasoningContent = (message.messageParams as ReasoningMessageParams | null)?.reasoning_content;
          message.html = this.md.render(message.content || reasoningContent || "");
        }
        this.sendMessage({
          type: "appendMessage",
          message: { ...message, content: prepareToolDiffContent(message.role, message.content) },
          shouldConnect,
        });
      },
      onSessionEntryUpdated: (entry) => {
        this.trajectory?.invalidate();
        if (!this.webviewView) {
          return;
        }
        this.sendMessage({
          type: "sessionStatus",
          sessionId: entry.id,
          status: entry.status,
          planMode: entry.planMode === true,
          askPermissions: entry.askPermissions,
          processes: this.serializeProcesses(entry.processes),
          tokenTelemetry: this.buildTokenTelemetry(entry),
        });
      },
      onLlmStreamProgress: (progress: LlmStreamProgress) => {
        this.trajectory?.stream(progress);
        if (!this.webviewView) {
          return;
        }
        this.sendMessage({
          type: "llmStreamProgress",
          progress,
        });
      },
      onLlmRetry: (event: LlmRetryEvent) => {
        if (!this.webviewView) {
          return;
        }
        this.sendMessage({
          type: "llmRetry",
          event,
        });
      },
    });
    this.trajectory = new TrajectoryController({
      activeSessionId: () => this.sessionManager.getActiveSessionId(),
      readSnapshot: () => {
        const id = this.sessionManager.getActiveSessionId();
        return buildTrajectory(
          id ? this.sessionManager.getSession(id) : null,
          id ? this.sessionManager.listSessionMessages(id) : []
        );
      },
      createPanel: () => this.createTrajectoryPanel(),
      send: (panel, snapshot, progress) => {
        const webview = (panel as vscode.WebviewPanel).webview;
        if (this.trajectorySnapshots.get(panel) === snapshot) {
          void webview.postMessage({ type: "trajectoryProgress", sessionId: snapshot.sessionId, progress });
          return;
        }
        this.trajectorySnapshots.set(panel, snapshot);
        const records = snapshot.records.map((record) => ({
          ...record,
          html: this.md.render(record.content),
          imageUrls: record.images,
        }));
        this.postToWebview(webview, {
          type: "trajectorySnapshot",
          ...snapshot,
          records,
          progress,
          running: Boolean(snapshot.sessionId && this.sessionManager.isSessionRunning(snapshot.sessionId)),
        });
      },
    });
    this.unsubscribeRuntime = this.sessionManager.subscribeRuntime(() => {
      this.trajectory.invalidate();
      if (this.webviewView) postUndoState(this.sessionManager, (message) => this.sendMessage(message));
    });
    // The permission mode chosen in the panel survives restarts.
    this.sessionManager.setAskBeforeChanges(this.context.globalState.get(PERMISSION_MODE_KEY) === "ask");
    void this.initializeMcpServers();
  }

  dispose(): void {
    this.apiKeySetup?.dispose();
    this.attachmentPreviews.dispose();
    this.unsubscribeRuntime?.();
    this.trajectory.dispose();
    releaseQueueEdit(this.sessionManager);
    this.sessionManager.dispose();
  }

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.webviewView = webviewView;
    void this.askProjectTrust();
    this.apiKeySetup?.dispose();
    const setup = new ApiKeySetupController(
      (trace) => this.resolveCurrentSettings(trace),
      (message) => {
        if (message.step === "done") {
          webviewView.webview.html = this.getWebviewHtml(webviewView.webview);
        } else {
          void webviewView.webview.postMessage(message);
        }
      },
      {
        openExternal: (url) => Promise.resolve(vscode.env.openExternal(vscode.Uri.parse(url))),
        pickModel: (models, suggested) => pickOpenRouterModel(models, suggested),
      }
    );
    this.apiKeySetup = setup;
    webviewView.onDidChangeVisibility(() => {
      if (!webviewView.visible) releaseQueueEdit(this.sessionManager);
    });
    webviewView.onDidDispose(() => {
      setup.dispose();
      if (this.webviewView === webviewView) this.webviewView = undefined;
      releaseQueueEdit(this.sessionManager);
    });

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this.context.extensionUri, this.attachmentPreviews.root],
    };

    webviewView.webview.onDidReceiveMessage(async (message) => {
      const msg = message as Record<string, unknown> | undefined;

      if (msg?.type === "apiKeySetup") {
        await setup.handle(msg);
        return;
      }

      if (msg?.type === "settings") {
        await this.settingsPage().handle(msg);
        return;
      }

      if (msg?.type === "openTrajectory") {
        this.trajectory.open();
        return;
      }

      // openFile requires vscode API, handle here directly
      if (msg?.type === "openFile") {
        const filePath = String(msg.filePath || "").trim();
        const line = Number(msg.line || 1);
        if (filePath) {
          await this.openFileInEditor(filePath, line);
        }
        return;
      }

      if (msg?.type === "openToolResult") {
        await this.openToolResult(String(msg.sessionId || ""), String(msg.messageId || ""));
        return;
      }

      if (msg?.type === "chooseModel") {
        await this.chooseModel();
        return;
      }

      const handled = await handleWebviewMessage(message, {
        sessionManager: this.sessionManager,
        postMessage: (m) => this.sendMessage(m),
        renderMarkdown: (text) => this.md.render(text),
        copyToClipboard: (text) => void vscode.env.clipboard.writeText(text),
        confirmDelete: async (title) => {
          const confirm = t("extension.deleteConfirmButton");
          const choice = await vscode.window.showWarningMessage(
            t("extension.deleteConfirm", { title }),
            { modal: true, detail: t("extension.deleteConfirmDetail") },
            confirm
          );
          return choice === confirm;
        },
        notify: (text) => void vscode.window.showInformationMessage(text),
        savePermissionMode: (mode) => void this.context.globalState.update(PERMISSION_MODE_KEY, mode),
      });

      if (!handled) {
        // unrecognized message type — no-op
      }
    });

    const page = setup.start() ? "api-key-setup.html" : "webview.html";
    webviewView.webview.html = this.getWebviewHtml(webviewView.webview, page);
  }

  private showSessionsList(): void {
    const sessions = this.sessionManager.listSessions();
    this.sendMessage({
      type: "showSessionsList",
      sessions: sessions.map((s) => ({
        id: s.id,
        summary: s.summary || t("sessionList.untitled"),
        createTime: s.createTime,
        updateTime: s.updateTime,
        status: s.status,
      })),
    });
  }

  private async createNewSession(): Promise<void> {
    // Clear the active session
    this.sessionManager.setActiveSessionId(null);

    // Get every session
    const sessions = this.sessionManager.listSessions();
    const sessionsList = sessions.map((s) => ({
      id: s.id,
      summary: s.summary || t("sessionList.untitled"),
      createTime: s.createTime,
      updateTime: s.updateTime,
      status: s.status,
    }));

    this.sendMessage({
      type: "initializeEmpty",
      sessions: sessionsList,
      status: null,
      tokenTelemetry: this.buildTokenTelemetry(null),
    });
    await this.sendSkillsList();
  }

  private sendMessage(message: unknown): void {
    const type = (message as { type?: string } | null)?.type;
    if (type === "loadSession" || type === "initializeEmpty") this.trajectory.invalidate();
    if (!this.webviewView) {
      return;
    }
    this.postToWebview(this.webviewView.webview, message);
  }

  private postToWebview(webview: vscode.Webview, message: unknown): void {
    const imagePreviews = this.attachmentPreviews.forMessage(webview, message);
    webview.postMessage(message && typeof message === "object" ? { ...message, imagePreviews } : message);
  }

  private createTrajectoryPanel(): vscode.WebviewPanel {
    const panel = vscode.window.createWebviewPanel(
      "colmena.trajectory",
      t("extension.trajectoryTitle"),
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        localResourceRoots: [this.context.extensionUri, this.attachmentPreviews.root],
        retainContextWhenHidden: true,
      }
    );
    const uri = (name: string) =>
      panel.webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, "resources", name)).toString();
    const substitutions: Record<string, string> = {
      nonce: getNonce(),
      cspSource: panel.webview.cspSource,
      cssUri: uri("trajectory.css"),
      jsUri: uri("trajectory.js"),
    };
    panel.webview.html = fs
      .readFileSync(vscode.Uri.joinPath(this.context.extensionUri, "resources", "trajectory.html").fsPath, "utf8")
      .replace(/\{\{(\w+)\}\}/g, (_, key: string) => substitutions[key] ?? "");
    panel.webview.onDidReceiveMessage((message: unknown) => {
      if (!message || typeof message !== "object") return;
      const msg = message as Record<string, unknown>;
      if (msg.type === "trajectoryEdit" || msg.type === "trajectoryDelete") {
        try {
          const sessionId = this.sessionManager.getActiveSessionId();
          if (!sessionId || msg.sessionId !== sessionId) throw new Error("This session is no longer active.");
          const snapshot = buildTrajectory(
            this.sessionManager.getSession(sessionId),
            this.sessionManager.listSessionMessages(sessionId)
          );
          const record = snapshot.records.find((item) => item.id === msg.recordId);
          if (!record) throw new Error("Message was not found.");
          if (msg.type === "trajectoryDelete") this.sessionManager.deleteSessionMessage(sessionId, record.source);
          else {
            if (
              typeof msg.text !== "string" ||
              !["Content", "Thinking", "Parameters", "Result", "Raw"].includes(String(msg.tab))
            )
              throw new Error("Invalid message edit.");
            this.sessionManager.editSessionMessage(sessionId, record.source, msg.tab as SessionMessageTab, msg.text);
          }
          refreshSessionHistory(
            sessionId,
            this.sessionManager,
            (message) => this.sendMessage(message),
            (text) => this.md.render(text)
          );
          const updatedRecord =
            msg.type === "trajectoryEdit"
              ? buildTrajectory(
                  this.sessionManager.getSession(sessionId),
                  this.sessionManager.listSessionMessages(sessionId)
                ).records.find(
                  (item) =>
                    item.source.messageId === record.source.messageId &&
                    item.source.toolCallIndex === record.source.toolCallIndex
                )
              : undefined;
          postUndoState(this.sessionManager, (message) => this.sendMessage(message));
          this.trajectory.invalidate();
          void panel.webview.postMessage({
            type: "trajectoryMutationResult",
            requestId: msg.requestId,
            sessionId,
            recordId: msg.recordId,
            nextRecordId: updatedRecord?.id,
            tab: msg.tab,
          });
        } catch (error) {
          void panel.webview.postMessage({
            type: "trajectoryMutationResult",
            requestId: msg.requestId,
            sessionId: msg.sessionId,
            recordId: msg.recordId,
            tab: msg.tab,
            error: error instanceof Error ? error.message : "Could not update message.",
          });
        }
      }
      if (msg.type === "trajectoryCopy" && typeof msg.text === "string") {
        const respond = (success: boolean) => {
          void panel.webview.postMessage({ type: "trajectoryCopyResult", context: msg.context, success });
        };
        void vscode.env.clipboard.writeText(msg.text).then(
          () => respond(true),
          () => respond(false)
        );
      }
    });
    return panel;
  }

  private async sendSkillsList(sessionId?: string): Promise<void> {
    if (!this.webviewView) {
      return;
    }
    const skills = await this.sessionManager.listSkills(
      sessionId ?? this.sessionManager.getActiveSessionId() ?? undefined
    );
    this.sendMessage({ type: "skillsList", skills });
  }

  private async handlePrompt(
    prompt: string,
    skills?: SkillInfo[],
    imageUrls?: string[],
    options: { permissions?: UserToolPermission[]; alwaysAllows?: PermissionScope[] } = {}
  ): Promise<void> {
    if (!this.webviewView) {
      return;
    }

    const webview = this.webviewView.webview;
    const normalizedImages = Array.isArray(imageUrls) ? imageUrls.filter(Boolean) : [];
    const displayPrompt = prompt || (normalizedImages.length > 0 ? t("webview.pastedImage") : "");
    const isPermissionContinue =
      prompt === "/continue" &&
      normalizedImages.length === 0 &&
      ((options.permissions?.length ?? 0) > 0 || (options.alwaysAllows?.length ?? 0) > 0);

    // Show the user's message first (raw text, no HTML formatting)
    if (displayPrompt && !isPermissionContinue) {
      webview.postMessage({ type: "userMessage", content: displayPrompt });
    }

    webview.postMessage({ type: "loading", value: true });

    try {
      const userPrompt: UserPromptContent = {
        text: prompt,
        skills,
        imageUrls: normalizedImages,
        permissions: options.permissions,
        alwaysAllows: options.alwaysAllows,
      };
      await this.sessionManager.handleUserPrompt(userPrompt);
      await this.sendSkillsList();

      const activeSessionId = this.sessionManager.getActiveSessionId();
      const activeSession = activeSessionId ? this.sessionManager.getSession(activeSessionId) : null;
      if (activeSessionId && activeSession) {
        webview.postMessage({
          type: "sessionStatus",
          sessionId: activeSessionId,
          status: activeSession.status,
          askPermissions: activeSession.askPermissions,
          processes: this.serializeProcesses(activeSession.processes),
          tokenTelemetry: this.buildTokenTelemetry(activeSession),
        });
      }

      // Send the updated session list (a new session may have been created)
      const sessions = this.sessionManager.listSessions();
      const sessionsList = sessions.map((s) => ({
        id: s.id,
        summary: s.summary || t("sessionList.untitled"),
        createTime: s.createTime,
        updateTime: s.updateTime,
        status: s.status,
      }));
      webview.postMessage({
        type: "showSessionsList",
        sessions: sessionsList,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      webview.postMessage({
        type: "assistant",
        html: this.md.render(t("webview.requestFailed", { error: message })),
      });
    } finally {
      webview.postMessage({ type: "loading", value: false });
    }
  }

  private handlePermissionDenied(sessionId: string): void {
    this.sessionManager.denySessionPermission(sessionId);
    const session = this.sessionManager.getSession(sessionId);
    if (session) {
      this.sendMessage({
        type: "sessionStatus",
        sessionId,
        status: session.status,
        askPermissions: session.askPermissions,
        processes: this.serializeProcesses(session.processes),
        tokenTelemetry: this.buildTokenTelemetry(session),
      });
    }
    this.showSessionsList();
  }

  private createOpenAIClient(): {
    client: OpenAI | null;
    apiKey?: string;
    model: string;
    baseURL: string;
    thinkingEnabled: boolean;
    reasoningEffort: ReasoningEffort;
    debugLogEnabled: boolean;
    notify?: string;
    webSearchTool?: string;
    deepseekSearchApiEnabled?: boolean;
    env?: Record<string, string>;
  } {
    const settings = this.resolveCurrentSettings();

    const {
      model,
      thinkingEnabled,
      reasoningEffort,
      debugLogEnabled,
      notify,
      webSearchTool,
      deepseekSearchApiEnabled,
      env,
    } = settings;
    const { apiKey, baseURL } = settings;

    if (!apiKey) {
      return {
        client: null,
        apiKey: undefined,
        model,
        baseURL,
        thinkingEnabled,
        reasoningEffort,
        debugLogEnabled,
        notify,
        webSearchTool,
        deepseekSearchApiEnabled,
        env,
      };
    }

    const client = new OpenAI({
      apiKey,
      baseURL: baseURL || undefined,
    });

    return {
      client,
      apiKey,
      model,
      baseURL,
      thinkingEnabled,
      reasoningEffort,
      debugLogEnabled,
      notify,
      webSearchTool,
      deepseekSearchApiEnabled,
      env,
    };
  }

  private buildTokenTelemetry(session: SessionEntry | null): {
    model: string;
    thinkingEnabled: boolean;
    reasoningEffort: ReasoningEffort;
    activeTokens: number;
    contextWindow: number;
    compactPromptTokenThreshold: number;
    usage: unknown | null;
    costUsd: number | null;
    startedAt: string | null;
    privacy: boolean;
    privacyProxy: boolean;
  } {
    const settings = this.resolveCurrentSettings();
    // Session cost and start time for the composer; missing usage data is not an error.
    let costUsd: number | null = null;
    let startedAt: string | null = null;
    if (session) {
      try {
        const report = this.sessionManager.getSessionUsageReport(session.id);
        costUsd = report.requests > report.unpricedRequests ? report.costUsd : null;
        startedAt = report.firstTime ?? session.createTime ?? null;
      } catch {
        startedAt = session.createTime ?? null;
      }
    }
    return {
      model: settings.model,
      thinkingEnabled: settings.thinkingEnabled,
      reasoningEffort: settings.reasoningEffort,
      activeTokens: session?.activeTokens ?? 0,
      contextWindow: settings.contextWindow,
      compactPromptTokenThreshold: settings.autoCompactWindow,
      usage: session?.usage ?? null,
      costUsd,
      startedAt,
      privacy: settings.privacy?.enabled === true,
      privacyProxy: settings.privacy?.enabled === true && Boolean(settings.privacy?.proxy),
    };
  }

  /** The composer's model chip: pick the model, then the thinking mode, and save them like /model does. */
  /** "Colmena: Configure provider and model": the provider page, even when a key is already set. */
  private settingsController?: SettingsPageController;

  /** The settings page's controller, bound to the panel it draws in. */
  private settingsPage(): SettingsPageController {
    this.settingsController ??= new SettingsPageController({
      projectRoot: () => this.getWorkspaceRoot(),
      resolveSettings: () => this.resolveCurrentSettings(),
      post: (message) => void this.webviewView?.webview.postMessage(message),
      openFile: (filePath) => this.openFileInEditor(filePath, 1),
      openProvider: () => void this.configureProvider(),
      chooseModel: () => this.chooseModel(),
      backToChat: () => {
        if (this.webviewView) this.webviewView.webview.html = this.getWebviewHtml(this.webviewView.webview);
      },
      reload: () => {
        if (this.webviewView)
          this.webviewView.webview.html = this.getWebviewHtml(this.webviewView.webview, "settings.html");
      },
      mcp: {
        status: () => this.sessionManager.getMcpStatus(),
        reconnect: (name) =>
          this.sessionManager.reconnectMcpServer(name, this.resolveCurrentSettings().mcpServers?.[name]),
        signOut: (name) => this.sessionManager.signOutMcpServer(name),
        remove: (name) => this.sessionManager.removeMcpServer(name),
      },
      version: String(this.context.extension.packageJSON.version ?? ""),
      openTerminal: (command, name) => {
        // Typed in, not run: the user sees the command and runs it with their own password.
        const terminal = vscode.window.createTerminal({ name: name ?? "Colmena: Tor" });
        terminal.show();
        terminal.sendText(command, false);
      },
      openExternal: (url) => void vscode.env.openExternal(vscode.Uri.parse(url)),
      text: (key, params) => t(`settingsPage.${key}` as MessageKey, params),
    });
    return this.settingsController;
  }

  /** The gear: the settings page, in the panel. */
  async openSettings(): Promise<void> {
    await vscode.commands.executeCommand("workbench.view.extension.colmena");
    await vscode.commands.executeCommand("colmena.chatView.focus");
    const view = this.webviewView;
    if (!view) return;
    view.webview.html = this.getWebviewHtml(view.webview, "settings.html");
  }

  async configureProvider(): Promise<void> {
    await vscode.commands.executeCommand("workbench.view.extension.colmena");
    await vscode.commands.executeCommand("colmena.chatView.focus");
    const view = this.webviewView;
    if (!view || !this.apiKeySetup?.start(true)) return;
    view.webview.html = this.getWebviewHtml(view.webview, "api-key-setup.html");
  }

  private async chooseModel(): Promise<void> {
    const settings = this.resolveCurrentSettings();
    if (isOpenRouterBaseUrl(settings.baseURL)) {
      // OpenRouter: its real model list, searchable, instead of DeepSeek's three names.
      let models: OpenRouterModel[];
      try {
        models = await listOpenRouterModels();
      } catch {
        void vscode.window.showErrorMessage(t("apiKeySetup.errModels"));
        return;
      }
      const picked = await pickOpenRouterModel(models, settings.model);
      if (!picked || picked === settings.model) return;
      try {
        writeModelConfigSelection(
          { model: picked, thinkingEnabled: settings.thinkingEnabled, reasoningEffort: settings.reasoningEffort },
          {
            model: settings.model,
            thinkingEnabled: settings.thinkingEnabled,
            reasoningEffort: settings.reasoningEffort,
          },
          this.getWorkspaceRoot(),
          getDefaultSettingsTarget(this.getWorkspaceRoot())
        );
      } catch (error) {
        void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
      }
      return;
    }
    const models = ["deepseek-flash", "deepseek-v4-pro", "deepseek-v4-flash"];
    if (!models.includes(settings.model)) {
      models.unshift(settings.model);
    }
    const pickedModel = await vscode.window.showQuickPick(
      models.map((model) => ({
        label: model,
        description: model === settings.model ? t("modelMenu.currentModel") : undefined,
      })),
      { title: t("modelMenu.selectModel"), placeHolder: settings.model }
    );
    if (!pickedModel) {
      return;
    }
    const efforts: Array<{ label: string; thinkingEnabled: boolean; reasoningEffort: ReasoningEffort }> = [
      { label: t("modelMenu.thinkingMax"), thinkingEnabled: true, reasoningEffort: "max" },
      { label: t("modelMenu.thinkingHigh"), thinkingEnabled: true, reasoningEffort: "high" },
      { label: t("modelMenu.thinkingLow"), thinkingEnabled: true, reasoningEffort: "low" },
      { label: t("modelMenu.noThinking"), thinkingEnabled: false, reasoningEffort: settings.reasoningEffort },
    ];
    const pickedEffort = await vscode.window.showQuickPick(
      efforts.map((option) => ({
        ...option,
        description:
          option.thinkingEnabled === settings.thinkingEnabled &&
          (!option.thinkingEnabled || option.reasoningEffort === settings.reasoningEffort)
            ? t("modelMenu.currentModel")
            : undefined,
      })),
      { title: t("modelMenu.selectThinking") }
    );
    if (!pickedEffort) {
      return;
    }
    const next = {
      model: pickedModel.label,
      thinkingEnabled: pickedEffort.thinkingEnabled,
      reasoningEffort: pickedEffort.reasoningEffort,
    };
    let changed = false;
    try {
      changed = writeModelConfigSelection(
        next,
        {
          model: settings.model,
          thinkingEnabled: settings.thinkingEnabled,
          reasoningEffort: settings.reasoningEffort,
        },
        this.getWorkspaceRoot(),
        getDefaultSettingsTarget(this.getWorkspaceRoot())
      ).changed;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      void vscode.window.showErrorMessage(message);
      return;
    }
    const activeSessionId = this.sessionManager.getActiveSessionId();
    const resolved = this.resolveCurrentSettings();
    if (
      changed &&
      activeSessionId &&
      (resolved.model !== settings.model ||
        resolved.thinkingEnabled !== settings.thinkingEnabled ||
        resolved.reasoningEffort !== settings.reasoningEffort)
    ) {
      // Same note the CLI's /model leaves, so the model knows it was switched.
      this.sessionManager.addSessionSystemMessage(
        activeSessionId,
        `/model\n└ Set model to ${resolved.model} (${resolved.thinkingEnabled ? resolved.reasoningEffort : "no thinking"})`,
        true,
        { isModelChange: true }
      );
    }
    const activeSession = activeSessionId ? this.sessionManager.getSession(activeSessionId) : null;
    this.sendMessage({ type: "tokenTelemetry", tokenTelemetry: this.buildTokenTelemetry(activeSession) });
  }

  /**
   * When the project's settings can run programs (MCP servers, notify or web search scripts) and the
   * user has not trusted them, asks once in a modal dialog that lists them. Until then those fields are
   * ignored; trusting them starts the project's servers.
   */
  private async askProjectTrust(): Promise<void> {
    if (this.projectTrustAsked || !vscode.workspace.isTrusted) return;
    this.projectTrustAsked = true;
    const root = this.getWorkspaceRoot();
    const project = this.readProjectSettings();
    const trust = getProjectTrust(root, project);
    if (!trust.needsDecision) return;
    const confirm = t("projectTrust.trust");
    const choice = await vscode.window.showWarningMessage(
      t("projectTrust.title"),
      {
        modal: true,
        detail: [
          t("projectTrust.intro", { path: printable(path.join(getProjectConfigDir(root), "settings.json")) }),
          ...trust.held.map((item) => `• ${describeHeldSetting(item)}`),
          "",
          t("projectTrust.never"),
        ].join("\n"),
      },
      confirm
    );
    if (choice !== confirm) return;
    trustProject(root, project);
    try {
      // The project's servers were left out at startup; start them now.
      await this.sessionManager.addMcpServers(this.resolveCurrentSettings().mcpServers);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      void vscode.window.showErrorMessage(t("extension.mcpInitFailed", { error: message }));
    }
  }

  private async initializeMcpServers(): Promise<void> {
    try {
      await this.sessionManager.initMcpServers(this.resolveCurrentSettings().mcpServers);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      void vscode.window.showErrorMessage(t("extension.mcpInitFailed", { error: message }));
    }
  }

  private resolveCurrentSettings(trace?: SettingsTrace): ResolvedDeepcodingSettings {
    const settings = resolveSettingsSources(
      this.readUserSettings(),
      // Fields of the project's file that can run programs apply only once the user trusts the project.
      projectSettingsUnderTrust(this.getWorkspaceRoot(), this.readProjectSettings()),
      {
        model: DEFAULT_MODEL,
        baseURL: DEFAULT_BASE_URL,
      },
      process.env,
      trace
    );
    // Every settings read applies the language, so messages shown before the webview opens follow it too.
    setLanguage(settings.language);
    return settings;
  }

  private readUserSettings(): DeepcodingSettings | null {
    try {
      const settingsPath = path.join(getUserConfigDir(), "settings.json");
      if (!fs.existsSync(settingsPath)) {
        return null;
      }

      const raw = fs.readFileSync(settingsPath, "utf8");
      return JSON.parse(raw) as DeepcodingSettings;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      vscode.window.showErrorMessage(
        t("extension.settingsReadFailed", { path: "~/.colmena/settings.json", error: message })
      );
      return null;
    }
  }

  private readProjectSettings(): DeepcodingSettings | null {
    const workspaceRoot = this.getWorkspaceRoot();
    try {
      const settingsPath = path.join(getProjectConfigDir(workspaceRoot), "settings.json");
      if (!fs.existsSync(settingsPath)) {
        return null;
      }

      const raw = fs.readFileSync(settingsPath, "utf8");
      return JSON.parse(raw) as DeepcodingSettings;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      vscode.window.showErrorMessage(
        t("extension.settingsReadFailed", {
          path: path.join(getProjectConfigDir(workspaceRoot), "settings.json"),
          error: message,
        })
      );
      return null;
    }
  }

  private getWorkspaceRoot(): string {
    const workspace = vscode.workspace.workspaceFolders?.[0];
    if (workspace) {
      return workspace.uri.fsPath;
    }
    return process.cwd();
  }

  private serializeProcesses(
    processes: Map<string, { startTime: string; command: string }> | null
  ): Record<string, { startTime: string; command: string }> | null {
    if (!processes || processes.size === 0) {
      return null;
    }

    const serialized: Record<string, { startTime: string; command: string }> = {};
    for (const [pid, entry] of processes.entries()) {
      serialized[pid] = entry;
    }
    return serialized;
  }

  private getWebviewHtml(
    webview: vscode.Webview,
    page: "webview.html" | "api-key-setup.html" | "settings.html" = "webview.html"
  ): string {
    const nonce = getNonce();
    const csp = webview.cspSource;
    this.resolveCurrentSettings(); // applies the configured interface language

    // Read the HTML template
    const htmlPath = vscode.Uri.joinPath(this.context.extensionUri, "resources", page);
    let html = fs.readFileSync(htmlPath.fsPath, "utf8");

    // The stylesheet's URI
    const cssPath = vscode.Uri.joinPath(this.context.extensionUri, "resources", "webview.css");
    const cssUri = webview.asWebviewUri(cssPath);
    const attachmentsJsPath = vscode.Uri.joinPath(this.context.extensionUri, "resources", "prompt-attachments.js");
    const attachmentsJsUri = webview.asWebviewUri(attachmentsJsPath);
    const thinkingPreviewJsUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, "resources", "thinking-preview.js")
    );

    const composerJsUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, "out", "composer.js"));

    // The logo's URI
    const iconPath = vscode.Uri.joinPath(this.context.extensionUri, "resources", "colmena_icon.png");
    const iconUri = webview.asWebviewUri(iconPath);

    // Fill in the placeholders
    html = html.replace(/\{\{nonce\}\}/g, nonce);
    html = html.replace(/\{\{cspSource\}\}/g, csp);
    html = html.replace(/\{\{cssUri\}\}/g, cssUri.toString());
    html = html.replace(
      /\{\{settingsCssUri\}\}/g,
      webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, "resources", "settings.css")).toString()
    );
    html = html.replace(/\{\{attachmentsJsUri\}\}/g, attachmentsJsUri.toString());
    html = html.replace(/\{\{thinkingPreviewJsUri\}\}/g, thinkingPreviewJsUri.toString());
    html = html.replace(/\{\{composerJsUri\}\}/g, composerJsUri.toString());
    html = html.replace(/\{\{iconUri\}\}/g, iconUri.toString());
    html = html.replace(/\{\{workspaceRoot\}\}/g, () =>
      JSON.stringify(this.getWorkspaceRoot()).replace(/</g, "\\u003c")
    );
    html = html.replace(/\{\{userHome\}\}/g, () => JSON.stringify(os.homedir()).replace(/</g, "\\u003c"));
    // {{t:key}} becomes the escaped translation; the webview script reads the full table from {{i18nJson}}.
    html = html.replace(/\{\{t:([A-Za-z0-9_.]+)\}\}/g, (_match, key: string) => escapeHtml(t(key as MessageKey)));
    html = html.replace(/\{\{i18nJson\}\}/g, () => JSON.stringify(getMessages()).replace(/</g, "\\u003c"));
    html = html.replace(/\{\{languageJson\}\}/g, () => JSON.stringify(getLanguage()));

    return html;
  }

  /** Opens what a tool did in a tab: a whole-file diff for an edit, the file for a read, the output otherwise. */
  private async openToolResult(sessionId: string, messageId: string): Promise<void> {
    const message =
      sessionId && messageId
        ? this.sessionManager.listSessionMessages(sessionId).find((item) => item.id === messageId)
        : undefined;
    const readFile = (filePath: string): string | null => {
      try {
        return fs.statSync(filePath).size <= 5 * 1024 * 1024 ? fs.readFileSync(filePath, "utf8") : null;
      } catch {
        return null;
      }
    };
    const plan = message
      ? planToolTab(message, readFile, {
          output: (tool) => t("extension.toolOutputTitle", { tool }),
          diff: (file) => t("extension.toolDiffTitle", { file }),
          snippet: (file) => t("extension.toolDiffSnippetTitle", { file }),
        })
      : null;
    if (!plan) {
      void vscode.window.showInformationMessage(t("extension.toolResultMissing"));
      return;
    }
    try {
      if (plan.kind === "file") {
        await this.openFileInEditor(plan.path, plan.line);
      } else if (plan.kind === "diff") {
        const before = this.toolTabs.add(`before/${plan.fileName}`, plan.before);
        const after =
          plan.afterPath !== undefined
            ? vscode.Uri.file(plan.afterPath)
            : this.toolTabs.add(`after/${plan.fileName}`, plan.after ?? "");
        await vscode.commands.executeCommand("vscode.diff", before, after, plan.title, { preview: false });
      } else {
        const uri = this.toolTabs.add(`${plan.title.replace(/[\\/:*?"<>|]/g, "-")}.txt`, plan.content);
        const document = await vscode.workspace.openTextDocument(uri);
        await vscode.languages.setTextDocumentLanguage(document, plan.language);
        await vscode.window.showTextDocument(document, { preview: false });
      }
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      void vscode.window.showErrorMessage(text);
    }
  }

  private async openFileInEditor(filePath: string, line: number): Promise<void> {
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
    const editor = await vscode.window.showTextDocument(document, {
      preview: false,
      preserveFocus: false,
    });

    const targetLine = Number.isFinite(line) && line > 0 ? Math.floor(line) - 1 : 0;
    const safeLine = Math.min(Math.max(0, targetLine), Math.max(0, document.lineCount - 1));
    const position = new vscode.Position(safeLine, 0);
    const selection = new vscode.Selection(position, position);
    editor.selection = selection;
    editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function activate(context: vscode.ExtensionContext): void {
  process.env.NoDefaultCurrentDirectoryInExePath = "1";
  try {
    setShellIfWindows();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    void vscode.window.showErrorMessage(message);
  }

  const provider = new ColmenaViewProvider(context);
  context.subscriptions.push(provider);
  context.subscriptions.push(vscode.window.registerWebviewViewProvider(ColmenaViewProvider.viewType, provider));
  context.subscriptions.push(
    vscode.commands.registerCommand("colmena.openView", async () => {
      await vscode.commands.executeCommand("workbench.view.extension.colmena");
      await vscode.commands.executeCommand("colmena.chatView.focus");
    }),
    vscode.commands.registerCommand("colmena.configureProvider", () => provider.configureProvider()),
    vscode.commands.registerCommand("colmena.openSettings", () => provider.openSettings())
  );
}

/**
 * OpenRouter's tool-capable models in VS Code's quick pick, which searches as you type, like Cline's
 * model dropdown. The suggested model comes first; each shows its context and price per million tokens.
 */
async function pickOpenRouterModel(models: OpenRouterModel[], suggested: string): Promise<string | undefined> {
  const describe = (model: OpenRouterModel) =>
    [
      model.contextLength ? `${Math.round(model.contextLength / 1000)}K` : null,
      model.promptPrice !== null && model.completionPrice !== null
        ? `$${model.promptPrice} / $${model.completionPrice} ${t("apiKeySetup.perMillion")}`
        : null,
    ]
      .filter(Boolean)
      .join(" · ");
  const ordered = [
    ...models.filter((model) => model.id === suggested),
    ...models.filter((model) => model.id !== suggested),
  ];
  if (suggested && !ordered.some((model) => model.id === suggested)) {
    ordered.unshift({ id: suggested, name: suggested, contextLength: null, promptPrice: null, completionPrice: null });
  }
  const picked = await vscode.window.showQuickPick(
    ordered.map((model) => ({ label: model.name, description: model.id, detail: describe(model), id: model.id })),
    {
      title: t("apiKeySetup.chooseModel"),
      placeHolder: suggested || OPENROUTER_DEFAULT_MODEL,
      matchOnDescription: true,
    }
  );
  return picked?.id;
}

export function deactivate(): void {
  // no-op
}
