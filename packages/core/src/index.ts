// Core library public API — used by both CLI and VSCode companion.

// Settings
export {
  describeHeldSetting,
  printable,
  printableKeepingLines,
  getProjectTrust,
  heldProjectSettings,
  projectSettingsUnderTrust,
  trustProject,
  untrustProject,
  type HeldProjectSetting,
  type ProjectTrust,
} from "./project-trust";
export { resolveApiKeySetup, submitApiKey, type ApiKeySetup } from "./api-key-setup";
export {
  resolveCurrentSettings,
  resolveSettings,
  resolveSettingsSources,
  readSettings,
  readProjectSettings,
  writeSettings,
  writeUserApiKey,
  writeProjectSettings,
  writeModelConfigSelection,
  writeReasoningSummarySelection,
  writeContextSettingsSelection,
  retainTokensForThreshold,
  getDefaultAutoCompactWindowFor,
  applyModelConfigSelection,
  modelConfigKey,
  getUserSettingsPath,
  getProjectSettingsPath,
  getDefaultSettingsTarget,
  getDefaultContextWindow,
  getDefaultAutoCompactWindow,
  DEFAULT_MODEL,
  DEFAULT_BASE_URL,
  DEFAULT_FILES_API_TIMEOUT_MS,
  DEFAULT_FILE_EXPIRES_AFTER_SECONDS,
  DEFAULT_FILE_REFRESH_MARGIN_SECONDS,
  DEFAULT_FILE_QUOTA_CLEANUP_BATCH,
  DEFAULT_MAX_REQUEST_FILES_BYTES,
  MAX_FILES_API_TIMEOUT_MS,
  PERMISSION_SCOPES,
} from "./settings";
export {
  readPermissionSettingsEdit,
  getPermissionScopeSelection,
  applyPermissionSettingsChanges,
  previewPermissionSettings,
  writePermissionSettingsChanges,
} from "./permission-settings";
export type {
  PermissionScopeSelection,
  PermissionSettingsChanges,
  PermissionSettingsEdit,
} from "./permission-settings";
export type {
  DeepcodingSettings,
  ExperimentalSettings,
  ResolvedExperimentalSettings,
  ReasoningSummaryMode,
  SettingsTrace,
  ResolvedDeepcodingSettings,
  ModelConfigSelection,
  SettingsTarget,
  PermissionScope,
  PermissionSettings,
  PermissionDefaultMode,
  McpServerConfig,
  ReasoningEffort,
  StatusLineSettings,
  ResolvedStatusLineSettings,
  StatusLineProviderConfig,
  ContextSettingsChange,
} from "./settings";
export { compactBudget } from "./common/compaction";
export {
  t,
  getMessages,
  setLanguage,
  getLanguage,
  parseLanguage,
  LANGUAGES,
  DEFAULT_LANGUAGE,
  LANGUAGE_ENV,
} from "./common/i18n";
export type { Language, MessageKey } from "./common/i18n";

// Session
export { SessionManager, getProjectCode, getCompactPromptTokenThreshold } from "./session";
export { isValidSessionId } from "./common/session-id";
export type {
  SessionMessage,
  SessionHistoryCursor,
  SessionEntry,
  SessionStatus,
  SessionsIndex,
  SessionMessageRole,
  MessageMeta,
  UndoTarget,
  UserPromptContent,
  SkillInfo,
  ModelUsage,
  SessionProcessEntry,
  BashTimeoutAdjustment,
  LlmStreamProgress,
  LlmRetryEvent,
  SessionManagerOptions,
} from "./session";

// Prompt utilities
export {
  getSystemPrompt,
  getCompactPrompt,
  getRuntimeContext,
  getPlanModePrompt,
  getExtensionRoot,
  getTools,
  buildSkillDocumentsPrompt,
} from "./prompt";
export type { ToolDefinition, SkillPromptDocument, PromptToolOptions } from "./prompt";

// Tools
export { ToolExecutor } from "./tools/executor";
export type {
  CreateOpenAIClient,
  OpenAIClientResult,
  ToolCall,
  ToolExecutionContext,
  ToolExecutionHooks,
  ToolExecutionResult,
  ToolHandler,
  ToolCallExecution,
  ProcessTimeoutInfo,
  ProcessTimeoutControl,
  BackgroundProcessCompletion,
  ToolExecutionFollowUpMessage,
  SharpLoader,
} from "./common/tool-types";

// Tool handlers
export { handleBashTool, clearSessionWorkingDir } from "./tools/bash-handler";
export { handleReadTool } from "./tools/read-handler";
export { handleReadImageTool } from "./tools/read-image-handler";
export { handleWriteTool } from "./tools/write-handler";
export { handleEditTool } from "./tools/edit-handler";
export { handleUpdatePlanTool } from "./tools/update-plan-handler";
export { handleWebSearchTool } from "./tools/web-search-handler";
export { handleAskUserQuestionTool } from "./tools/ask-user-question-handler";

// MCP
export { McpManager } from "./mcp/mcp-manager";
export { McpClient } from "./mcp/mcp-client";
export { skillDisplayDescription } from "./common/slash-commands";
export {
  CONNECTORS,
  addConnectorToUserSettings,
  connectorIdFromRegistryName,
  removeConnectorFromUserSettings,
  setUserMcpServerApproval,
  searchMcpRegistry,
  type Connector,
  type RegistryConnector,
} from "./mcp/connector-catalog";
export type { McpServerStatus } from "./mcp/mcp-manager";

// Common utilities
export { createOpenAIClient, createOpenAIClientFactory } from "./common/openai-client";
export { buildThinkingRequestOptions } from "./common/openai-thinking";
export { readTextFileWithMetadata, writeTextFile, buildDiffPreview, ensureParentDirectory } from "./common/file-utils";
export { normalizeFilePath, getSnippet, clearSessionState, recordFileState, getFileState } from "./common/state";
export { GitFileHistory } from "./common/file-history";
export { killProcessTree } from "./common/process-tree";
export { OFFICIAL_NPM_REGISTRY } from "./common/npm-registry";
export { resolveExecutable, quoteForCmd } from "./common/executable";
export {
  OPENROUTER_BASE_URL,
  OPENROUTER_DEFAULT_MODEL,
  isOpenRouterBaseUrl,
  listOpenRouterModels,
  startOpenRouterSignIn,
  writeProviderConnection,
  type OpenRouterModel,
  type OpenRouterSignIn,
  type ProviderConnection,
} from "./common/openrouter-auth";
export { openInBrowser } from "./mcp/mcp-oauth";
export { launchNotifyScript } from "./common/notify";
export { DEEPSEEK_V4_MODELS, supportsMultimodal, defaultsToThinkingMode } from "./common/model-capabilities";
export type { MultimodalMode } from "./common/model-capabilities";
export { DEFAULT_MODEL_PRICES, findModelPrice, isDeepSeekPeakTime } from "./common/usage-pricing";
export type { ModelPrice } from "./common/usage-pricing";
export type { UsageReport, UsageTotals } from "./common/usage-log";
export { CONTEXT_CATEGORIES } from "./common/context-report";
export type { ContextCategory, ContextReport } from "./common/context-report";
export { findGitBashPath, resolveShellPath, setShellIfWindows } from "./common/shell-utils";
export { logApiError } from "./common/error-logger";
export { logOpenAIChatCompletionDebug } from "./common/debug-logger";
export { describeLlmError, getLlmErrorDetails } from "./common/llm-error";
export type { LlmErrorDetails } from "./common/llm-error";
export {
  clampBashTimeoutMs,
  DEFAULT_BASH_TIMEOUT_MS,
  BASH_TIMEOUT_INCREMENT_MS,
  BASH_TIMEOUT_DECREMENT_MS,
} from "./common/bash-timeout";
export { executeValidatedTool, semanticBoolean } from "./common/validate";
export { OpenAIMessageConverter } from "./common/openai-message-converter";
export {
  computeToolCallPermissions,
  buildPermissionToolExecution,
  hasUserPermissionReplies,
  appendProjectPermissionAllows,
  normalizeAskPermissions,
  parseToolCallForPermissions,
} from "./common/permissions";
export type {
  AskPermissionRequest,
  AskPermissionScope,
  BashPermissionScope,
  MessageToolPermission,
  PermissionDecision,
  PermissionReply,
  PermissionToolCall,
  UserToolPermission,
} from "./common/permissions";

// State types
export type { FileState, FileSnippet, FileLineEnding } from "./common/state";
export type { FileReadMetadata } from "./common/file-utils";

export { getDiffDetails, getDiffFilePath, parseLegacyDiffPreview } from "./common/diff-preview";
export type { DiffDetails, DiffLine } from "./common/diff-preview";

export {
  appendHistoryEntry,
  getMessageHistoryPath,
  getHistoryRevision,
  readHistoryBatch,
  HistoryChangedError,
  isUserHistoryMessage,
  resolveHistorySettings,
  DEFAULT_HISTORY_SETTINGS,
} from "./common/message-history";
export type {
  HistorySettings,
  ResolvedHistorySettings,
  HistoryEntry,
  HistoryCursor,
  HistoryBatch,
} from "./common/message-history";

export type { PromptContent, QueuedMessage, QueuePausedReason } from "./prompt-queue";

export type { SessionMessageTarget, SessionMessageTab } from "./session-message-edit";
export {
  SETTING_FIELDS,
  readSettingValues,
  validateSettingValue,
  writeUserSetting,
  type SettingField,
  type SettingValue,
  type SettingsSection,
} from "./settings-editor";
export {
  detectTorPort,
  detectedIdentity,
  previewPrivacy,
  torInstall,
  TOR_PORTS,
  type TorInstall,
} from "./common/privacy/setup";
export { probeExitAddress, type ExitProbe } from "./common/doctor-api";
export { parsePrivacyProxy } from "./common/network-dispatcher";
export {
  LOCAL_API_KEY,
  MIN_LOCAL_CONTEXT,
  contextFix,
  detectLocalServers,
  findOllama,
  isLocalBaseUrl,
  loadOllamaModel,
  ollamaPowerCommand,
  localModelProblems,
  writeLocalConnection,
  type LocalModel,
  type LocalServer,
  type LocalServerKind,
  type OllamaInstall,
} from "./common/local-models";
