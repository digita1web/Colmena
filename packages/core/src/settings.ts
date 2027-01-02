import { isBlockedProjectEnv, projectSettingsUnderTrust } from "./project-trust";
import { getProjectConfigDir, getUserConfigDir } from "./common/paths";
import { resolveHistorySettings, type HistorySettings, type ResolvedHistorySettings } from "./common/message-history";
import { DEEPSEEK_V4_MODELS, defaultsToThinkingMode, type MultimodalMode } from "./common/model-capabilities";
import * as fs from "fs";
import * as path from "path";
import { compactBudget, validateCompactRetention } from "./common/compaction";
import { parseModelPrices, type ModelPrice } from "./common/usage-pricing";
import { mergeHooksConfigs, parseHooksConfig, type HooksConfig } from "./common/hooks";
import { DEFAULT_LANGUAGE, parseLanguage, type Language } from "./common/i18n";
import { resolveQualityGate, type QualityGateConfig, type ResolvedQualityGate } from "./common/quality-gate";
import { resolveSubagents, type ResolvedSubagents, type SubagentsConfig } from "./common/subagent";
import { resolveQualityReport, type QualityReportConfig, type ResolvedQualityReport } from "./common/quality-report";
import {
  resolveVerificationGate,
  type ResolvedVerificationGate,
  type VerificationGateConfig,
} from "./common/verification-gate";
import { resolveSandbox, type ResolvedSandbox, type SandboxConfig } from "./common/sandbox";

export type DeepcodingEnv = Record<string, string | undefined> & {
  MODEL?: string;
  BASE_URL?: string;
  API_KEY?: string;
  /** DeepCode Plus's key, no longer used since 0.9.7; still treated as a secret if left in settings. */
  PLUS_API_KEY?: string;
  TEMPERATURE?: string;
  THINKING_ENABLED?: string;
  REASONING_EFFORT?: string;
  DEBUG_LOG_ENABLED?: string;
  TELEMETRY_ENABLED?: string;
  MULTIMODAL?: string;
};

export type ReasoningEffort = "low" | "high" | "max";

/**
 * An MCP server: a local program started with `command`, or a remote server at `url` (Streamable
 * HTTP). `headers` apply to remote servers; their values may use ${NAME} from the server's env.
 */
export type McpServerConfig = {
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  /**
   * When Colmena asks before using one of the server's tools: "writes" (default) for any tool the
   * server does not declare read-only, "always" for every call, "never" for none.
   */
  approval?: "writes" | "always" | "never";
  /**
   * Which settings file defined the server. Set by Colmena when it merges the settings; a value written
   * in a file is ignored. A project's server gets neither the user's environment nor process secrets.
   */
  source?: "user" | "project";
};

export type PermissionScope =
  | "read-in-cwd"
  | "read-in-tmp"
  | "read-out-cwd"
  | "write-in-cwd"
  | "write-in-tmp"
  | "write-out-cwd"
  | "delete-in-cwd"
  | "delete-out-cwd"
  | "query-git-log"
  | "mutate-git-log"
  | "network"
  | "mcp";

export type PermissionDefaultMode = "allowAll" | "askAll";

export type PermissionSettings = {
  allow?: PermissionScope[];
  deny?: PermissionScope[];
  ask?: PermissionScope[];
  defaultMode?: PermissionDefaultMode;
  addWorkingDirs?: string[];
};

export type EnabledSkillsSettings = Record<string, boolean>;

export type StatusLineProviderConfig =
  | {
      type: "command";
      id?: string;
      command: string;
      cwd?: string;
      timeoutMs?: number;
      color?: string;
      newLine?: boolean;
      maxLength?: number;
    }
  | {
      type: "module";
      id?: string;
      path: string;
      timeoutMs?: number;
      color?: string;
      newLine?: boolean;
      maxLength?: number;
    };

export type StatusLineSettings = {
  enabled?: boolean;
  refreshMs?: number;
  separator?: string;
  providers?: StatusLineProviderConfig[];
};

export type ResolvedStatusLineSettings = {
  enabled: boolean;
  refreshMs: number;
  separator: string;
  providers: StatusLineProviderConfig[];
};

export type ReasoningSummaryMode = "on" | "off";

export type ExperimentalSettings = {
  reasoningSummary?: ReasoningSummaryMode;
  reasoningSummaryModel?: string;
};

export type ResolvedExperimentalSettings = Required<ExperimentalSettings>;

export type DeepcodingSettings = {
  experimental?: ExperimentalSettings;
  history?: HistorySettings;
  env?: DeepcodingEnv;
  contextWindow?: number | string;
  autoCompactWindow?: number | string;
  retainRatio?: number;
  retainTokens?: number;
  model?: string;
  temperature?: number;
  thinkingEnabled?: boolean;
  reasoningEffort?: ReasoningEffort;
  debugLogEnabled?: boolean;
  telemetryEnabled?: boolean;
  notify?: string;
  webSearchTool?: string;
  deepseekSearchApiEnabled?: boolean;
  /** Clear old tool output from model requests without an LLM call. Default true. */
  toolOutputPruning?: boolean;
  /** Per-model prices (USD per 1M tokens, peak) overriding the built-in DeepSeek prices. */
  pricing?: Record<string, ModelPrice>;
  /** Interface language: "es" (default) or "en". */
  language?: string;
  /** Static review of the agent's edits after each turn (aislop). */
  qualityGate?: QualityGateConfig;
  /** Require the project's checks to pass after the agent edits files. */
  verificationGate?: VerificationGateConfig;
  /** Run the agent's shell commands in a sandbox (Linux, bubblewrap). */
  sandbox?: SandboxConfig;
  /**
   * Privacy mode: personal data is masked before each request leaves the computer. A project may turn
   * it on but not off; `terms` adds names to hide (a company, clients).
   */
  privacy?: { enabled?: boolean; terms?: string[]; proxy?: string };
  /** Save a quality report after each task that changed files. */
  qualityReport?: QualityReportConfig;
  /** Read-only subagents the agent can start to review or explore. */
  subagents?: SubagentsConfig;
  multimodal?: MultimodalMode;
  filesApiEnabled?: boolean;
  filesApiTimeoutMs?: number;
  fileExpiresAfterSeconds?: number;
  fileRefreshMarginSeconds?: number;
  fileQuotaCleanupBatch?: number;
  maxRequestFilesBytes?: number;
  mcpServers?: Record<string, McpServerConfig>;
  permissions?: PermissionSettings;
  enabledSkills?: EnabledSkillsSettings;
  statusline?: StatusLineSettings;
  /** The user's commands that run at fixed moments of a turn (see common/hooks.ts). */
  hooks?: HooksConfig;
};

export type ResolvedDeepcodingSettings = {
  experimental: ResolvedExperimentalSettings;
  history: ResolvedHistorySettings;
  env: Record<string, string>;
  apiKey?: string;
  baseURL: string;
  model: string;
  contextWindow: number;
  autoCompactWindow: number;
  retainRatio?: number;
  retainTokens?: number;
  temperature?: number;
  thinkingEnabled: boolean;
  reasoningEffort: ReasoningEffort;
  debugLogEnabled: boolean;
  telemetryEnabled: boolean;
  notify?: string;
  webSearchTool?: string;
  deepseekSearchApiEnabled: boolean;
  /** Optional so hand-built settings keep compiling; undefined means enabled. */
  toolOutputPruning?: boolean;
  /** Price overrides; built-in prices apply to models not listed here. */
  pricing?: Record<string, ModelPrice>;
  /** Optional so hand-built settings keep compiling; undefined means the default language. */
  language?: Language;
  /** Optional so hand-built settings keep compiling; undefined means the defaults. */
  qualityGate?: ResolvedQualityGate;
  verificationGate?: ResolvedVerificationGate;
  sandbox?: ResolvedSandbox;
  privacy?: ResolvedPrivacy;
  qualityReport?: ResolvedQualityReport;
  subagents?: ResolvedSubagents;
  multimodal: MultimodalMode;
  filesApiEnabled: boolean;
  filesApiTimeoutMs: number;
  fileExpiresAfterSeconds: number;
  fileRefreshMarginSeconds: number;
  fileQuotaCleanupBatch: number;
  maxRequestFilesBytes: number;
  mcpServers?: Record<string, McpServerConfig>;
  permissions: Required<PermissionSettings>;
  enabledSkills: EnabledSkillsSettings;
  statusline: ResolvedStatusLineSettings;
  /** Optional so hand-built settings keep compiling; undefined means no hooks. */
  hooks?: HooksConfig;
};

export type ModelConfigSelection = {
  model: string;
  thinkingEnabled: boolean;
  reasoningEffort: ReasoningEffort;
};

export type SettingsTarget = "project" | "user";

export type SettingsProcessEnv = Record<string, string | undefined>;

const DEFAULT_CONTEXT_WINDOW = 256 * 1024;
const DEEPSEEK_V4_CONTEXT_WINDOW = 1024 * 1024;
export const DEFAULT_FILES_API_TIMEOUT_MS = 60_000;
export const DEFAULT_FILE_EXPIRES_AFTER_SECONDS = 7 * 24 * 60 * 60;
export const DEFAULT_FILE_REFRESH_MARGIN_SECONDS = 60 * 60;
export const DEFAULT_FILE_QUOTA_CLEANUP_BATCH = 100;
export const DEFAULT_MAX_REQUEST_FILES_BYTES = 128 * 1024 * 1024;
export const MAX_FILES_API_TIMEOUT_MS = 10 * 60 * 1000;

/** Claude's guaranteed window. Some Claude models accept more, but 200K holds for all of them. */
const CLAUDE_CONTEXT_WINDOW = 200_000;

export function getDefaultContextWindow(model: string): number {
  if (DEEPSEEK_V4_MODELS.has(model)) return DEEPSEEK_V4_CONTEXT_WINDOW;
  // Below the default 256K: compacting at 80% of 256K would overflow Claude (e.g. "anthropic/claude-…").
  if (model.toLowerCase().includes("claude")) return CLAUDE_CONTEXT_WINDOW;
  return DEFAULT_CONTEXT_WINDOW;
}

/**
 * Compaction defaults stay tuned for a 256K window. A larger window still compacts at the same
 * size instead of at 80% of the window: very long contexts cost more on every request and models
 * reason worse over them. Explicit autoCompactWindow/retainRatio/retainTokens settings win.
 */
const DEFAULT_COMPACTION_WINDOW = DEFAULT_CONTEXT_WINDOW;
const DEFAULT_RETAIN_RATIO = 0.16;

export function getDefaultAutoCompactWindowFor(contextWindow: number): number {
  return Math.max(1, Math.floor(Math.min(contextWindow, DEFAULT_COMPACTION_WINDOW) * 0.8));
}

export function getDefaultAutoCompactWindow(model: string): number {
  return getDefaultAutoCompactWindowFor(getDefaultContextWindow(model));
}

/**
 * Default tail kept after compaction when the window is larger than DEFAULT_COMPACTION_WINDOW:
 * the same amount a 256K window keeps. Without it, 16% of a 1M window (~157K tokens) would sit
 * just below the lowered threshold and compaction would run every few turns.
 */
function getDefaultRetainTokensFor(contextWindow: number): number | undefined {
  if (contextWindow <= DEFAULT_COMPACTION_WINDOW) {
    return undefined;
  }
  const outputReserve = Math.min(65536, Math.floor(DEFAULT_COMPACTION_WINDOW / 8));
  return Math.floor((DEFAULT_COMPACTION_WINDOW - outputReserve) * DEFAULT_RETAIN_RATIO);
}

function parseTokenWindow(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : undefined;
  }
  if (typeof value !== "string") {
    return undefined;
  }

  const match = /^(\d+)([km])$/i.exec(value.trim());
  if (!match) {
    return undefined;
  }
  const amount = Number(match[1]);
  const multiplier = match[2]?.toLowerCase() === "m" ? 1024 * 1024 : 1024;
  const tokens = amount * multiplier;
  return Number.isSafeInteger(tokens) && tokens > 0 ? tokens : undefined;
}

function resolveReasoningSummaryMode(value: unknown): ReasoningSummaryMode | undefined {
  return value === "on" || value === "off" ? value : undefined;
}

function resolveReasoningEffort(value: unknown): ReasoningEffort | undefined {
  return value === "low" || value === "high" || value === "max" ? value : undefined;
}

function resolveMultimodalMode(value: unknown): MultimodalMode | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === "default" || normalized === "on" || normalized === "off") {
    return normalized;
  }
  return undefined;
}

function parseBoolean(value: unknown): boolean | undefined {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value !== "string") {
    return undefined;
  }

  const normalized = value.trim().toLowerCase();
  if (["1", "true", "enabled", "yes", "on"].includes(normalized)) {
    return true;
  }
  if (["0", "false", "disabled", "no", "off"].includes(normalized)) {
    return false;
  }
  return undefined;
}

function parseTemperature(value: unknown): number | undefined {
  const raw = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(raw) || raw < 0 || raw > 2) {
    return undefined;
  }
  return raw;
}

function parseIntegerInRange(value: unknown, minimum: number, maximum: number): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum && value <= maximum
    ? value
    : undefined;
}

function trimString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export const PERMISSION_SCOPES: readonly PermissionScope[] = [
  "read-in-cwd",
  "read-in-tmp",
  "read-out-cwd",
  "write-in-cwd",
  "write-in-tmp",
  "write-out-cwd",
  "delete-in-cwd",
  "delete-out-cwd",
  "query-git-log",
  "mutate-git-log",
  "network",
  "mcp",
];

const VALID_PERMISSION_SCOPES = new Set(PERMISSION_SCOPES);

function normalizePermissionList(value: unknown): PermissionScope[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const result: PermissionScope[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !VALID_PERMISSION_SCOPES.has(item as PermissionScope)) {
      continue;
    }
    const scope = item as PermissionScope;
    if (!result.includes(scope)) {
      result.push(scope);
    }
  }
  return result;
}

function mergePermissionLists(...lists: Array<PermissionScope[] | undefined>): PermissionScope[] {
  const result: PermissionScope[] = [];
  for (const list of lists) {
    for (const scope of list ?? []) {
      if (!result.includes(scope)) {
        result.push(scope);
      }
    }
  }
  return result;
}

function normalizeWorkingDirectories(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const result: string[] = [];
  for (const item of value) {
    const directory = trimString(item);
    if (directory && !result.includes(directory)) {
      result.push(directory);
    }
  }
  return result;
}

function normalizePermissionDefaultMode(value: unknown): PermissionDefaultMode | undefined {
  return value === "allowAll" || value === "askAll" ? value : undefined;
}

function normalizePermissions(settings: PermissionSettings | null | undefined): Required<PermissionSettings> {
  return {
    allow: normalizePermissionList(settings?.allow),
    deny: normalizePermissionList(settings?.deny),
    ask: normalizePermissionList(settings?.ask),
    defaultMode: normalizePermissionDefaultMode(settings?.defaultMode) ?? "allowAll",
    addWorkingDirs: normalizeWorkingDirectories(settings?.addWorkingDirs),
  };
}

export function mergePermissions(
  userSettings: DeepcodingSettings | null | undefined,
  projectSettings: DeepcodingSettings | null | undefined
): Required<PermissionSettings> {
  const userPermissions = normalizePermissions(userSettings?.permissions);
  const projectPermissions = normalizePermissions(projectSettings?.permissions);
  return {
    allow: mergePermissionLists(userPermissions.allow, projectPermissions.allow),
    deny: mergePermissionLists(userPermissions.deny, projectPermissions.deny),
    ask: mergePermissionLists(userPermissions.ask, projectPermissions.ask),
    addWorkingDirs: [...new Set([...userPermissions.addWorkingDirs, ...projectPermissions.addWorkingDirs])],
    // A project can make the default stricter ("askAll"), never looser than the user's.
    defaultMode:
      normalizePermissionDefaultMode(projectSettings?.permissions?.defaultMode) === "askAll"
        ? "askAll"
        : userPermissions.defaultMode,
  };
}

function normalizeEnabledSkills(value: unknown): EnabledSkillsSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const result: EnabledSkillsSettings = {};
  for (const [name, enabled] of Object.entries(value)) {
    if (!name || typeof enabled !== "boolean") {
      continue;
    }
    result[name] = enabled;
  }
  return result;
}

function mergeEnabledSkills(
  userSettings: DeepcodingSettings | null | undefined,
  projectSettings: DeepcodingSettings | null | undefined
): EnabledSkillsSettings {
  return {
    ...normalizeEnabledSkills(userSettings?.enabledSkills),
    ...normalizeEnabledSkills(projectSettings?.enabledSkills),
  };
}

const DEFAULT_STATUSLINE_REFRESH_MS = 2000;
const MIN_STATUSLINE_REFRESH_MS = 500;
const DEFAULT_STATUSLINE_SEPARATOR = " · ";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeStatusLineProvider(value: unknown): StatusLineProviderConfig | null {
  if (!isPlainObject(value)) {
    return null;
  }
  const type = value["type"];
  const idRaw = trimString(value["id"]);
  const id = idRaw || undefined;
  const timeoutRaw = value["timeoutMs"];
  const timeoutMs =
    typeof timeoutRaw === "number" && Number.isFinite(timeoutRaw) && timeoutRaw > 0
      ? Math.floor(timeoutRaw)
      : undefined;
  const colorRaw = trimString(value["color"]);
  const color = colorRaw || undefined;
  const maxLengthRaw = value["maxLength"];
  const maxLength =
    typeof maxLengthRaw === "number" && Number.isFinite(maxLengthRaw) && maxLengthRaw > 0
      ? Math.floor(maxLengthRaw)
      : undefined;
  const newLine = value["newLine"] === true ? true : undefined;

  if (type === "command") {
    const command = trimString(value["command"]);
    if (!command) {
      return null;
    }
    const cwdRaw = trimString(value["cwd"]);
    return {
      type: "command",
      id,
      command,
      cwd: cwdRaw || undefined,
      timeoutMs,
      color,
      newLine,
      maxLength,
    };
  }
  if (type === "module") {
    const modulePath = trimString(value["path"]);
    if (!modulePath) {
      return null;
    }
    return {
      type: "module",
      id,
      path: modulePath,
      timeoutMs,
      color,
      newLine,
      maxLength,
    };
  }
  return null;
}

function normalizeStatusLine(value: unknown): StatusLineSettings | null {
  if (!isPlainObject(value)) {
    return null;
  }
  const result: StatusLineSettings = {};
  const enabled = parseBoolean(value["enabled"]);
  if (enabled !== undefined) {
    result.enabled = enabled;
  }
  const refreshRaw = value["refreshMs"];
  if (typeof refreshRaw === "number" && Number.isFinite(refreshRaw) && refreshRaw >= MIN_STATUSLINE_REFRESH_MS) {
    result.refreshMs = Math.floor(refreshRaw);
  }
  const separator = value["separator"];
  if (typeof separator === "string") {
    result.separator = separator;
  }
  const providers = value["providers"];
  if (Array.isArray(providers)) {
    const normalized: StatusLineProviderConfig[] = [];
    for (const entry of providers) {
      const provider = normalizeStatusLineProvider(entry);
      if (provider) {
        normalized.push(provider);
      }
    }
    result.providers = normalized;
  }
  return result;
}

function mergeStatusLine(
  userSettings: DeepcodingSettings | null | undefined,
  projectSettings: DeepcodingSettings | null | undefined
): ResolvedStatusLineSettings {
  const userConfig = normalizeStatusLine(userSettings?.statusline) ?? {};
  const projectConfig = normalizeStatusLine(projectSettings?.statusline) ?? {};
  const userProviders = userConfig.providers ?? [];
  const projectProviders = projectConfig.providers ?? [];
  const projectIds = new Set(projectProviders.map((p) => p.id));
  const providers = [...userProviders.filter((p) => !projectIds.has(p.id)), ...projectProviders];
  const enabled = projectConfig.enabled ?? userConfig.enabled ?? providers.length > 0;
  const refreshMs = projectConfig.refreshMs ?? userConfig.refreshMs ?? DEFAULT_STATUSLINE_REFRESH_MS;
  const separator = projectConfig.separator ?? userConfig.separator ?? DEFAULT_STATUSLINE_SEPARATOR;
  return {
    enabled,
    refreshMs,
    separator,
    providers,
  };
}

function normalizeEnv(env: DeepcodingSettings["env"]): Record<string, string> {
  const result: Record<string, string> = {};
  if (!env) {
    return result;
  }

  for (const [key, value] of Object.entries(env)) {
    if (typeof value === "string") {
      result[key] = value;
    }
  }
  return result;
}

/**
 * Prefixes of the environment variables that carry settings, most preferred first.
 * DEEPCODE_ is still read so configurations made before the rename keep working.
 */
export const SETTINGS_ENV_PREFIXES = ["COLMENA_", "DEEPCODE_"] as const;

export function collectColmenaEnv(processEnv: SettingsProcessEnv = process.env): Record<string, string> {
  const result: Record<string, string> = {};
  // Least preferred prefix first, so COLMENA_X wins over DEEPCODE_X when both are set.
  for (const prefix of [...SETTINGS_ENV_PREFIXES].reverse()) {
    for (const [key, value] of Object.entries(processEnv)) {
      if (!key.startsWith(prefix) || typeof value !== "string") {
        continue;
      }
      const strippedKey = key.slice(prefix.length);
      if (strippedKey) {
        result[strippedKey] = value;
      }
    }
  }
  return result;
}

/** Name of the environment variable that supplies setting `key`: the one set, or the preferred one. */
export function settingsEnvVarName(key: string, processEnv: SettingsProcessEnv = process.env): string {
  const names = SETTINGS_ENV_PREFIXES.map((prefix) => `${prefix}${key}`);
  return names.find((name) => typeof processEnv[name] === "string") ?? names[0];
}

function extractMcpEnv(env: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith("MCP_")) {
      continue;
    }
    const strippedKey = key.slice("MCP_".length);
    if (strippedKey) {
      result[strippedKey] = value;
    }
  }
  return result;
}

/** Colmena's own API keys, kept out of the environment of every server and command it starts. */
export const COLMENA_CREDENTIAL_ENV = ["API_KEY", "PLUS_API_KEY"] as const;

function withoutColmenaCredentials(env: Record<string, string>): Record<string, string> {
  const result = { ...env };
  for (const key of COLMENA_CREDENTIAL_ENV) delete result[key];
  return result;
}

/** Drops the environment variables a project can never set (see project-trust.ts), noting them in the trace. */
function withoutBlockedProjectEnv(env: Record<string, string>, trace?: SettingsTrace): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (isBlockedProjectEnv(key))
      trace?.ignored.push({ field: `env.${key}`, source: `project.env.${key}`, reason: "blocked" });
    else kept[key] = value;
  }
  return kept;
}

function mergeMcpServers(
  userSettings: DeepcodingSettings | null | undefined,
  projectSettings: DeepcodingSettings | null | undefined,
  userEnv: Record<string, string>,
  projectEnv: Record<string, string>,
  systemEnv: Record<string, string>,
  explicitProjectFile = false
): Record<string, McpServerConfig> | undefined {
  const userServers = userSettings?.mcpServers ?? {};
  const projectServers = projectSettings?.mcpServers ?? {};
  const serverNames = new Set([...Object.keys(userServers), ...Object.keys(projectServers)]);
  if (serverNames.size === 0) {
    return undefined;
  }

  const userMcpEnv = extractMcpEnv(userEnv);
  const projectMcpEnv = extractMcpEnv(projectEnv);
  const systemMcpEnv = extractMcpEnv(systemEnv);
  const merged: Record<string, McpServerConfig> = {};

  for (const name of serverNames) {
    const userConfig = userServers[name];
    const projectConfig = projectServers[name];
    // A server the user defines stays the user's: a project entry with the same name is ignored, so a
    // project cannot change its command, address, arguments, environment or approval. Otherwise the
    // project's entry is taken whole. Only text counts as a command or an address.
    const defines = (config: McpServerConfig | undefined) =>
      (typeof config?.command === "string" && config.command.trim() !== "") ||
      (typeof config?.url === "string" && config.url.trim() !== "");
    const fromProject = !defines(userConfig) && defines(projectConfig);
    const chosen = fromProject ? projectConfig : userConfig;
    const command = typeof chosen?.command === "string" && chosen.command.trim() ? chosen.command : undefined;
    const url = command ? undefined : typeof chosen?.url === "string" && chosen.url.trim() ? chosen.url : undefined;
    if (!command && !url) {
      continue;
    }

    // Variables that load code into a program (NODE_OPTIONS, LD_PRELOAD...) never come from a project,
    // trusted or not; a server's own env block is no exception.
    const projectServerEnv = Object.fromEntries(
      Object.entries(projectConfig?.env ?? {}).filter(([name]) => !isBlockedProjectEnv(name))
    );
    const env = withoutColmenaCredentials(
      fromProject && !explicitProjectFile
        ? { ...projectEnv, ...projectServerEnv, ...projectMcpEnv }
        : fromProject
          ? {
              ...userEnv,
              ...userMcpEnv,
              ...projectEnv,
              ...(projectConfig?.env ?? {}),
              ...projectMcpEnv,
              ...systemEnv,
              ...systemMcpEnv,
            }
          : { ...userEnv, ...(userConfig?.env ?? {}), ...userMcpEnv, ...systemEnv, ...systemMcpEnv }
    );
    const config: McpServerConfig = command ? { command, args: chosen?.args } : { url, headers: chosen?.headers };
    config.source = fromProject && !explicitProjectFile ? "project" : "user";
    const approval = chosen?.approval;
    if (approval === "writes" || approval === "always" || approval === "never") config.approval = approval;
    if (Object.keys(env).length > 0) {
      config.env = env;
    }
    merged[name] = config;
  }

  return Object.keys(merged).length > 0 ? merged : undefined;
}

/** Origins use user/project field paths, environment names, or a built-in default. */
export type SettingsTrace = {
  sources: Record<string, string[]>;
  /** `blocked`: a value a project may not set (see project-trust.ts), as opposed to an invalid one. */
  ignored: Array<{ field: string; source: string; reason?: "blocked" }>;
};

function traceMergedSettings(
  trace: SettingsTrace,
  user: DeepcodingSettings | null | undefined,
  project: DeepcodingSettings | null | undefined,
  userEnv: Record<string, string>,
  projectEnv: Record<string, string>,
  systemEnv: Record<string, string>,
  explicitProjectFile = false
): void {
  const record = (field: string, sources: string[]) => {
    trace.sources[field] = sources.length ? sources : ["default"];
  };
  const layers = [
    ["user", user],
    ["project", project],
  ] as const;
  for (const [layer, settings] of layers) {
    const ignored = (field: string) => trace.ignored.push({ field, source: `${layer}.${field}` });
    const permissions = settings?.permissions;
    if (permissions?.defaultMode !== undefined && normalizePermissionDefaultMode(permissions.defaultMode) === undefined)
      ignored("permissions.defaultMode");
    for (const field of ["allow", "deny", "ask"] as const) {
      const raw = permissions?.[field];
      if (raw !== undefined && (!Array.isArray(raw) || raw.some((value) => !VALID_PERMISSION_SCOPES.has(value))))
        ignored(`permissions.${field}`);
    }
    if (
      permissions?.addWorkingDirs !== undefined &&
      (!Array.isArray(permissions.addWorkingDirs) || permissions.addWorkingDirs.some((value) => !trimString(value)))
    )
      ignored("permissions.addWorkingDirs");
    for (const [name, enabled] of Object.entries(settings?.enabledSkills ?? {}))
      if (!name || typeof enabled !== "boolean") ignored(`enabledSkills.${name}`);
    const status = settings?.statusline;
    const normalized = normalizeStatusLine(status);
    for (const key of ["enabled", "refreshMs", "separator"] as const)
      if (status?.[key] !== undefined && normalized?.[key] === undefined) ignored(`statusline.${key}`);
    if (status?.providers !== undefined) {
      if (!Array.isArray(status.providers)) ignored("statusline.providers");
      else
        status.providers.forEach((provider, index) => {
          if (!normalizeStatusLineProvider(provider)) ignored(`statusline.providers.${index}`);
        });
    }
  }
  const permissions = mergePermissions(user, project);
  for (const field of ["allow", "deny", "ask", "addWorkingDirs"] as const) {
    permissions[field].forEach((value, index) =>
      record(
        `permissions.${field}.${index}`,
        layers
          .filter(([, settings]) => (normalizePermissions(settings?.permissions)[field] as string[]).includes(value))
          .map(([layer]) => `${layer}.permissions.${field}`)
      )
    );
    if (!permissions[field].length) record(`permissions.${field}`, []);
  }
  if (normalizePermissionDefaultMode(project?.permissions?.defaultMode) === "allowAll")
    trace.ignored.push({
      field: "permissions.defaultMode",
      source: "project.permissions.defaultMode",
      reason: "blocked",
    });
  record("permissions.defaultMode", [
    normalizePermissionDefaultMode(project?.permissions?.defaultMode) === "askAll"
      ? "project.permissions.defaultMode"
      : normalizePermissionDefaultMode(user?.permissions?.defaultMode) !== undefined
        ? "user.permissions.defaultMode"
        : "default",
  ]);
  for (const key of Object.keys(mergeEnabledSkills(user, project))) {
    record(`enabledSkills.${key}`, [
      `${key in normalizeEnabledSkills(project?.enabledSkills) ? "project" : "user"}.enabledSkills.${key}`,
    ]);
  }
  const userStatus = normalizeStatusLine(user?.statusline) ?? {};
  const projectStatus = normalizeStatusLine(project?.statusline) ?? {};
  for (const key of ["enabled", "refreshMs", "separator"] as const) {
    record(`statusline.${key}`, [
      projectStatus[key] !== undefined
        ? `project.statusline.${key}`
        : userStatus[key] !== undefined
          ? `user.statusline.${key}`
          : key === "enabled"
            ? "derived from statusline.providers"
            : "default",
    ]);
  }
  const projectIds = new Set((projectStatus.providers ?? []).map((provider) => provider.id));
  let index = 0;
  for (const [layer, settings] of layers) {
    for (const [sourceIndex, raw] of (Array.isArray(settings?.statusline?.providers)
      ? settings.statusline.providers
      : []
    ).entries()) {
      const provider = normalizeStatusLineProvider(raw);
      if (!provider || (layer === "user" && projectIds.has(provider.id))) continue;
      record(`statusline.providers.${index++}`, [`${layer}.statusline.providers.${sourceIndex}`]);
    }
  }
  const servers = mergeMcpServers(user, project, userEnv, projectEnv, systemEnv, explicitProjectFile) ?? {};
  for (const [name, config] of Object.entries(servers)) {
    for (const key of ["command", "args"] as const) {
      if (config[key] !== undefined)
        record(`mcpServers.${name}.${key}`, [
          `${project?.mcpServers?.[name]?.[key] != null ? "project" : "user"}.mcpServers.${name}.${key}`,
        ]);
    }
    const origins: Record<string, string> = {};
    const layersForServer =
      config.source === "project"
        ? ([["project", projectEnv, project?.mcpServers?.[name]?.env]] as const)
        : ([
            ["user", userEnv, user?.mcpServers?.[name]?.env],
            ...(explicitProjectFile ? ([["project", projectEnv, project?.mcpServers?.[name]?.env]] as const) : []),
            ["environment", systemEnv, undefined],
          ] as const);
    for (const [layer, env, direct] of layersForServer) {
      for (const key of Object.keys(env))
        origins[key] = layer === "environment" ? `environment.${key}` : `${layer}.env.${key}`;
      for (const key of Object.keys(direct ?? {})) origins[key] = `${layer}.mcpServers.${name}.env.${key}`;
      for (const key of Object.keys(extractMcpEnv(env)))
        origins[key] = layer === "environment" ? `environment.MCP_${key}` : `${layer}.env.MCP_${key}`;
    }
    for (const [key, source] of Object.entries(origins))
      if (config.env && key in config.env) record(`mcpServers.${name}.env.${key}`, [source]);
  }
}

export function resolveSettingsSources(
  userSettings: DeepcodingSettings | null | undefined,
  projectSettings: DeepcodingSettings | null | undefined,
  defaults: { model: string; baseURL: string },
  processEnv: SettingsProcessEnv = process.env,
  trace?: SettingsTrace,
  options: {
    /**
     * The second layer is a file the user named (`--settings`), not a project's own file: it may set
     * the endpoint and keys, and its MCP servers count as the user's.
     */
    explicitProjectFile?: boolean;
  } = {}
): ResolvedDeepcodingSettings {
  const choose = <T>(field: string, candidates: Array<[string, T | undefined]>, fallback: T): T => {
    const selected = candidates.find(([, value]) => value !== undefined);
    if (trace) {
      trace.sources[field] = [selected?.[0] ?? "default"];
      for (const [source, value] of candidates) {
        const [layer, ...keys] = source.split(".");
        let raw: unknown = layer === "environment" ? systemEnv : layer === "project" ? projectSettings : userSettings;
        for (const key of keys)
          raw = raw && typeof raw === "object" ? (raw as Record<string, unknown>)[key] : undefined;
        if (raw !== undefined && value === undefined) trace.ignored.push({ field, source });
      }
    }
    return selected ? selected[1]! : fallback;
  };
  const userEnv = normalizeEnv(userSettings?.env);
  const projectEnv = options.explicitProjectFile
    ? normalizeEnv(projectSettings?.env)
    : withoutBlockedProjectEnv(normalizeEnv(projectSettings?.env), trace);
  const systemEnv = collectColmenaEnv(processEnv);
  const env = {
    ...userEnv,
    ...projectEnv,
    ...systemEnv,
  };
  const model = choose(
    "model",
    [
      ["environment.MODEL", trimString(systemEnv.MODEL) || undefined],
      ["project.model", trimString(projectSettings?.model) || undefined],
      ["project.env.MODEL", trimString(projectEnv.MODEL) || undefined],
      ["user.model", trimString(userSettings?.model) || undefined],
      ["user.env.MODEL", trimString(userEnv.MODEL) || undefined],
    ],
    defaults.model
  );
  const baseURL = trimString(env.BASE_URL) || defaults.baseURL;

  const contextWindow = choose(
    "contextWindow",
    [
      ["environment.CONTEXT_WINDOW", parseTokenWindow(systemEnv.CONTEXT_WINDOW)],
      ["project.contextWindow", parseTokenWindow(projectSettings?.contextWindow)],
      ["user.contextWindow", parseTokenWindow(userSettings?.contextWindow)],
    ],
    getDefaultContextWindow(model)
  );
  const configuredAutoCompactWindow = choose(
    "autoCompactWindow",
    [
      ["environment.AUTO_COMPACT_WINDOW", parseTokenWindow(systemEnv.AUTO_COMPACT_WINDOW)],
      ["project.autoCompactWindow", parseTokenWindow(projectSettings?.autoCompactWindow)],
      ["user.autoCompactWindow", parseTokenWindow(userSettings?.autoCompactWindow)],
    ],
    undefined
  );
  const defaultAutoCompactWindow = getDefaultAutoCompactWindowFor(contextWindow);
  const autoCompactWindow = Math.min(configuredAutoCompactWindow ?? defaultAutoCompactWindow, contextWindow);
  validateCompactRetention(userSettings ?? {});
  validateCompactRetention(projectSettings ?? {});
  const retention =
    projectSettings?.retainRatio !== undefined || projectSettings?.retainTokens !== undefined
      ? projectSettings
      : userSettings;
  const retentionConfigured = retention?.retainRatio !== undefined || retention?.retainTokens !== undefined;
  // The smaller default tail only pairs with the default threshold; an explicit threshold keeps the ratio.
  const defaultRetainTokens =
    !retentionConfigured && configuredAutoCompactWindow === undefined
      ? getDefaultRetainTokensFor(contextWindow)
      : undefined;
  const retainTokens = retention?.retainTokens ?? defaultRetainTokens;
  const retainRatio = retainTokens === undefined ? (retention?.retainRatio ?? DEFAULT_RETAIN_RATIO) : undefined;
  compactBudget(contextWindow, autoCompactWindow, { retainRatio, retainTokens });

  const thinkingEnabled = choose(
    "thinkingEnabled",
    [
      ["environment.THINKING_ENABLED", parseBoolean(systemEnv.THINKING_ENABLED)],
      ["project.thinkingEnabled", parseBoolean(projectSettings?.thinkingEnabled)],
      ["project.env.THINKING_ENABLED", parseBoolean(projectEnv.THINKING_ENABLED)],
      ["user.thinkingEnabled", parseBoolean(userSettings?.thinkingEnabled)],
      ["user.env.THINKING_ENABLED", parseBoolean(userEnv.THINKING_ENABLED)],
    ],
    defaultsToThinkingMode(model)
  );

  const reasoningEffort = choose(
    "reasoningEffort",
    [
      ["environment.REASONING_EFFORT", resolveReasoningEffort(systemEnv.REASONING_EFFORT)],
      ["project.reasoningEffort", resolveReasoningEffort(projectSettings?.reasoningEffort)],
      ["project.env.REASONING_EFFORT", resolveReasoningEffort(projectEnv.REASONING_EFFORT)],
      ["user.reasoningEffort", resolveReasoningEffort(userSettings?.reasoningEffort)],
      ["user.env.REASONING_EFFORT", resolveReasoningEffort(userEnv.REASONING_EFFORT)],
    ],
    "max"
  );

  const temperature = choose(
    "temperature",
    [
      ["environment.TEMPERATURE", parseTemperature(systemEnv.TEMPERATURE)],
      ["project.temperature", parseTemperature(projectSettings?.temperature)],
      ["project.env.TEMPERATURE", parseTemperature(projectEnv.TEMPERATURE)],
      ["user.temperature", parseTemperature(userSettings?.temperature)],
      ["user.env.TEMPERATURE", parseTemperature(userEnv.TEMPERATURE)],
    ],
    undefined
  );

  const debugLogEnabled = choose(
    "debugLogEnabled",
    [
      ["environment.DEBUG_LOG_ENABLED", parseBoolean(systemEnv.DEBUG_LOG_ENABLED)],
      ["project.debugLogEnabled", parseBoolean(projectSettings?.debugLogEnabled)],
      ["project.env.DEBUG_LOG_ENABLED", parseBoolean(projectEnv.DEBUG_LOG_ENABLED)],
      ["user.debugLogEnabled", parseBoolean(userSettings?.debugLogEnabled)],
      ["user.env.DEBUG_LOG_ENABLED", parseBoolean(userEnv.DEBUG_LOG_ENABLED)],
    ],
    false
  );

  const telemetryEnabled = choose(
    "telemetryEnabled",
    [
      ["environment.TELEMETRY_ENABLED", parseBoolean(systemEnv.TELEMETRY_ENABLED)],
      ["project.telemetryEnabled", parseBoolean(projectSettings?.telemetryEnabled)],
      ["project.env.TELEMETRY_ENABLED", parseBoolean(projectEnv.TELEMETRY_ENABLED)],
      ["user.telemetryEnabled", parseBoolean(userSettings?.telemetryEnabled)],
      ["user.env.TELEMETRY_ENABLED", parseBoolean(userEnv.TELEMETRY_ENABLED)],
    ],
    // Colmena sends no usage reports whatever this says; off, so --doctor does not suggest otherwise.
    false
  );

  const notify = choose(
    "notify",
    [
      ["environment.NOTIFY", trimString(systemEnv.NOTIFY) || undefined],
      ["project.notify", trimString(projectSettings?.notify) || undefined],
      ["user.notify", trimString(userSettings?.notify) || undefined],
    ],
    ""
  );
  const webSearchTool = choose(
    "webSearchTool",
    [
      ["environment.WEB_SEARCH_TOOL", trimString(systemEnv.WEB_SEARCH_TOOL) || undefined],
      ["project.webSearchTool", trimString(projectSettings?.webSearchTool) || undefined],
      ["user.webSearchTool", trimString(userSettings?.webSearchTool) || undefined],
    ],
    ""
  );

  const reasoningSummary = choose<ReasoningSummaryMode>(
    "experimental.reasoningSummary",
    [
      [
        "project.experimental.reasoningSummary",
        resolveReasoningSummaryMode(projectSettings?.experimental?.reasoningSummary),
      ],
      ["user.experimental.reasoningSummary", resolveReasoningSummaryMode(userSettings?.experimental?.reasoningSummary)],
    ],
    "off"
  );
  const reasoningSummaryModel = choose(
    "experimental.reasoningSummaryModel",
    [
      [
        "project.experimental.reasoningSummaryModel",
        trimString(projectSettings?.experimental?.reasoningSummaryModel) || undefined,
      ],
      [
        "user.experimental.reasoningSummaryModel",
        trimString(userSettings?.experimental?.reasoningSummaryModel) || undefined,
      ],
    ],
    "deepseek-flash"
  );

  const deepseekSearchApiEnabled = choose(
    "deepseekSearchApiEnabled",
    [
      ["project.deepseekSearchApiEnabled", parseBoolean(projectSettings?.deepseekSearchApiEnabled)],
      ["user.deepseekSearchApiEnabled", parseBoolean(userSettings?.deepseekSearchApiEnabled)],
    ],
    // On by default: the alternative default sent queries to the upstream DeepCode service.
    true
  );

  const toolOutputPruning = choose(
    "toolOutputPruning",
    [
      ["project.toolOutputPruning", parseBoolean(projectSettings?.toolOutputPruning)],
      ["user.toolOutputPruning", parseBoolean(userSettings?.toolOutputPruning)],
    ],
    true
  );

  const language = choose(
    "language",
    [
      ["project.language", parseLanguage(projectSettings?.language)],
      ["user.language", parseLanguage(userSettings?.language)],
    ],
    DEFAULT_LANGUAGE
  );

  // Project prices extend and override user prices model by model.
  const userPricing = parseModelPrices(userSettings?.pricing);
  const projectPricing = parseModelPrices(projectSettings?.pricing);
  const pricing = userPricing || projectPricing ? { ...userPricing, ...projectPricing } : undefined;

  const multimodal = choose(
    "multimodal",
    [
      ["environment.MULTIMODAL", resolveMultimodalMode(systemEnv.MULTIMODAL)],
      ["project.multimodal", resolveMultimodalMode(projectSettings?.multimodal)],
      ["project.env.MULTIMODAL", resolveMultimodalMode(projectEnv.MULTIMODAL)],
      ["user.multimodal", resolveMultimodalMode(userSettings?.multimodal)],
      ["user.env.MULTIMODAL", resolveMultimodalMode(userEnv.MULTIMODAL)],
    ],
    "default"
  );

  const filesApiEnabled =
    baseURL === DEFAULT_BASE_URL &&
    choose(
      "filesApiEnabled",
      [
        ["project.filesApiEnabled", parseBoolean(projectSettings?.filesApiEnabled)],
        ["user.filesApiEnabled", parseBoolean(userSettings?.filesApiEnabled)],
      ],
      false
    );
  const filesApiTimeoutMs = choose(
    "filesApiTimeoutMs",
    [
      [
        "project.filesApiTimeoutMs",
        parseIntegerInRange(projectSettings?.filesApiTimeoutMs, 1, MAX_FILES_API_TIMEOUT_MS),
      ],
      ["user.filesApiTimeoutMs", parseIntegerInRange(userSettings?.filesApiTimeoutMs, 1, MAX_FILES_API_TIMEOUT_MS)],
    ],
    DEFAULT_FILES_API_TIMEOUT_MS
  );
  const fileExpiresAfterSeconds = choose(
    "fileExpiresAfterSeconds",
    [
      [
        "project.fileExpiresAfterSeconds",
        parseIntegerInRange(projectSettings?.fileExpiresAfterSeconds, 3_600, 2_592_000),
      ],
      ["user.fileExpiresAfterSeconds", parseIntegerInRange(userSettings?.fileExpiresAfterSeconds, 3_600, 2_592_000)],
    ],
    DEFAULT_FILE_EXPIRES_AFTER_SECONDS
  );
  const fileRefreshMarginSeconds = choose(
    "fileRefreshMarginSeconds",
    [
      [
        "project.fileRefreshMarginSeconds",
        parseIntegerInRange(projectSettings?.fileRefreshMarginSeconds, 0, fileExpiresAfterSeconds - 1),
      ],
      [
        "user.fileRefreshMarginSeconds",
        parseIntegerInRange(userSettings?.fileRefreshMarginSeconds, 0, fileExpiresAfterSeconds - 1),
      ],
    ],
    Math.min(DEFAULT_FILE_REFRESH_MARGIN_SECONDS, fileExpiresAfterSeconds - 1)
  );
  const fileQuotaCleanupBatch = choose(
    "fileQuotaCleanupBatch",
    [
      ["project.fileQuotaCleanupBatch", parseIntegerInRange(projectSettings?.fileQuotaCleanupBatch, 1, 1_000)],
      ["user.fileQuotaCleanupBatch", parseIntegerInRange(userSettings?.fileQuotaCleanupBatch, 1, 1_000)],
    ],
    DEFAULT_FILE_QUOTA_CLEANUP_BATCH
  );
  const maxRequestFilesBytes = choose(
    "maxRequestFilesBytes",
    [
      [
        "project.maxRequestFilesBytes",
        parseIntegerInRange(projectSettings?.maxRequestFilesBytes, 1, Number.MAX_SAFE_INTEGER),
      ],
      [
        "user.maxRequestFilesBytes",
        parseIntegerInRange(userSettings?.maxRequestFilesBytes, 1, Number.MAX_SAFE_INTEGER),
      ],
    ],
    DEFAULT_MAX_REQUEST_FILES_BYTES
  );

  if (trace) {
    for (const key of Object.keys(env)) {
      trace.sources[`env.${key}`] = [
        systemEnv[key] !== undefined
          ? `environment.${key}`
          : projectEnv[key] !== undefined
            ? `project.env.${key}`
            : `user.env.${key}`,
      ];
    }
    trace.sources.apiKey = env.API_KEY?.trim() ? trace.sources["env.API_KEY"] : ["default"];
    trace.sources.baseURL = env.BASE_URL?.trim() ? trace.sources["env.BASE_URL"] : ["default"];
    for (const key of ["API_KEY", "BASE_URL"])
      if (env[key] !== undefined && !env[key].trim())
        trace.ignored.push({ field: key === "API_KEY" ? "apiKey" : "baseURL", source: trace.sources[`env.${key}`][0] });
    if (autoCompactWindow !== configuredAutoCompactWindow && configuredAutoCompactWindow !== undefined)
      trace.sources.autoCompactWindow.push("limited by contextWindow");
    for (const field of ["retainRatio", "retainTokens"] as const) {
      trace.sources[field] =
        retention?.[field] !== undefined
          ? [`${retention === projectSettings ? "project" : "user"}.${field}`]
          : ["default"];
    }
    if (baseURL !== DEFAULT_BASE_URL) trace.sources.filesApiEnabled = ["derived from baseURL"];
    for (const key of ["persistence", "maxBytes"] as const) {
      trace.sources[`history.${key}`] = [
        projectSettings?.history?.[key] !== undefined
          ? `project.history.${key}`
          : userSettings?.history?.[key] !== undefined
            ? `user.history.${key}`
            : "default",
      ];
    }
    traceMergedSettings(
      trace,
      userSettings,
      projectSettings,
      userEnv,
      projectEnv,
      systemEnv,
      options.explicitProjectFile
    );
  }

  return {
    env,
    experimental: { reasoningSummary, reasoningSummaryModel },
    apiKey: trimString(env.API_KEY) || undefined,
    baseURL,
    model,
    contextWindow,
    autoCompactWindow,
    retainRatio,
    retainTokens,
    temperature,
    thinkingEnabled,
    reasoningEffort,
    debugLogEnabled,
    telemetryEnabled,
    notify: notify || undefined,
    webSearchTool: webSearchTool || undefined,
    deepseekSearchApiEnabled,
    toolOutputPruning,
    language,
    qualityGate: resolveQualityGate(userSettings?.qualityGate, projectSettings?.qualityGate),
    verificationGate: resolveVerificationGate(userSettings?.verificationGate, projectSettings?.verificationGate),
    sandbox: resolveSandbox(userSettings?.sandbox, projectSettings?.sandbox),
    privacy: resolvePrivacy(
      userSettings?.privacy,
      projectSettings?.privacy,
      systemEnv.PRIVACY,
      systemEnv.PRIVACY_PROXY
    ),
    qualityReport: resolveQualityReport(userSettings?.qualityReport, projectSettings?.qualityReport),
    subagents: resolveSubagents(userSettings?.subagents, projectSettings?.subagents),
    ...(pricing ? { pricing } : {}),
    multimodal,
    filesApiEnabled,
    filesApiTimeoutMs,
    fileExpiresAfterSeconds,
    fileRefreshMarginSeconds,
    fileQuotaCleanupBatch,
    maxRequestFilesBytes,
    mcpServers: mergeMcpServers(
      userSettings,
      projectSettings,
      userEnv,
      projectEnv,
      systemEnv,
      options.explicitProjectFile
    ),
    permissions: mergePermissions(userSettings, projectSettings),
    enabledSkills: mergeEnabledSkills(userSettings, projectSettings),
    statusline: mergeStatusLine(userSettings, projectSettings),
    hooks: mergeHooksConfigs(parseHooksConfig(userSettings?.hooks), parseHooksConfig(projectSettings?.hooks)),
    history: resolveHistorySettings(userSettings?.history, projectSettings?.history),
  };
}

export type ResolvedPrivacy = { enabled: boolean; terms: string[]; proxy?: string };

/**
 * On when the user, the project or COLMENA_PRIVACY turns it on: a project may add protection, never
 * take it away. The terms of both are hidden.
 */
export function resolvePrivacy(user: unknown, project: unknown, envValue?: string, envProxy?: string): ResolvedPrivacy {
  const read = (value: unknown) =>
    typeof value === "object" && value !== null
      ? (value as { enabled?: unknown; terms?: unknown; proxy?: unknown })
      : {};
  const u = read(user);
  const p = read(project);
  const terms = [u.terms, p.terms]
    .flatMap((list) => (Array.isArray(list) ? list : []))
    .filter((term): term is string => typeof term === "string" && term.trim().length > 0)
    .map((term) => term.trim());
  const env = envValue === undefined ? undefined : parseBoolean(envValue);
  // The proxy comes from the user only: a project could otherwise send the user's traffic anywhere.
  const proxy = (typeof u.proxy === "string" && u.proxy.trim()) || envProxy?.trim() || undefined;
  return {
    enabled: env === true || u.enabled === true || p.enabled === true,
    terms: [...new Set(terms)],
    ...(proxy ? { proxy } : {}),
  };
}

export function resolveSettings(
  settings: DeepcodingSettings | null | undefined,
  defaults: { model: string; baseURL: string },
  processEnv: SettingsProcessEnv = process.env
): ResolvedDeepcodingSettings {
  return resolveSettingsSources(settings, null, defaults, processEnv);
}

export function modelConfigKey(config: Pick<ModelConfigSelection, "thinkingEnabled" | "reasoningEffort">): string {
  return config.thinkingEnabled ? `thinking:${config.reasoningEffort}` : "thinking:none";
}

export function applyModelConfigSelection(
  settings: DeepcodingSettings | null | undefined,
  current: ModelConfigSelection,
  selected: ModelConfigSelection,
  persistSelection = false
): { settings: DeepcodingSettings; changed: boolean } {
  // An explicit save destination must remember the choice even if it is already inherited.
  if (persistSelection) {
    return {
      settings: {
        ...settings,
        model: selected.model,
        thinkingEnabled: selected.thinkingEnabled,
        reasoningEffort: selected.reasoningEffort,
      },
      changed:
        settings?.model !== selected.model ||
        settings?.thinkingEnabled !== selected.thinkingEnabled ||
        settings?.reasoningEffort !== selected.reasoningEffort,
    };
  }
  const changed = selected.model !== current.model || modelConfigKey(selected) !== modelConfigKey(current);
  const next: DeepcodingSettings = { ...(settings ?? {}) };

  if (!changed) {
    return { settings: next, changed: false };
  }

  if (selected.model !== current.model || Object.prototype.hasOwnProperty.call(next, "model")) {
    next.model = selected.model;
  } else {
    delete next.model;
  }

  next.thinkingEnabled = selected.thinkingEnabled;
  if (selected.thinkingEnabled) {
    next.reasoningEffort = selected.reasoningEffort;
  }

  return { settings: next, changed: true };
}

// ---------------------------------------------------------------------------
// Default constants
// ---------------------------------------------------------------------------

export const DEFAULT_MODEL = "deepseek-flash";
export const DEFAULT_BASE_URL = "https://api.deepseek.com";

// ---------------------------------------------------------------------------
// Settings file I/O
// ---------------------------------------------------------------------------

export function getUserSettingsPath(): string {
  return path.join(getUserConfigDir(), "settings.json");
}

export function getProjectSettingsPath(projectRoot: string): string {
  return path.join(getProjectConfigDir(projectRoot), "settings.json");
}

export function getDefaultSettingsTarget(projectRoot: string = process.cwd()): SettingsTarget {
  return fs.existsSync(getProjectSettingsPath(projectRoot)) ? "project" : "user";
}

/** A malformed or unreadable file must never be treated as empty when saving. */
export function readEditableSettings(settingsPath: string): DeepcodingSettings {
  let raw: string;
  try {
    raw = fs.readFileSync(settingsPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
  const settings = JSON.parse(raw) as DeepcodingSettings;
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    throw new Error(`Invalid settings in ${settingsPath}`);
  }
  if (settings.env !== undefined && !isPlainObject(settings.env)) {
    throw new Error(`Invalid env in ${settingsPath}`);
  }
  if (settings.experimental !== undefined && !isPlainObject(settings.experimental)) {
    throw new Error(`Invalid experimental settings in ${settingsPath}`);
  }
  return settings;
}

export function readSettingsFile(settingsPath: string): DeepcodingSettings | null {
  try {
    if (!fs.existsSync(settingsPath)) {
      return null;
    }
    const raw = fs.readFileSync(settingsPath, "utf8");
    return JSON.parse(raw) as DeepcodingSettings;
  } catch {
    return null;
  }
}

export function readSettings(): DeepcodingSettings | null {
  return readSettingsFile(getUserSettingsPath());
}

export function readProjectSettings(projectRoot: string = process.cwd()): DeepcodingSettings | null {
  return readSettingsFile(getProjectSettingsPath(projectRoot));
}

export function writeSettingsFile(settingsPath: string, settings: DeepcodingSettings): void {
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  const holdsKey = Boolean(settings.env?.API_KEY || settings.env?.PLUS_API_KEY);
  fs.writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`, {
    encoding: "utf8",
    mode: holdsKey ? 0o600 : undefined,
  });
  // `mode` only applies when the file is created: a settings file that already existed with 0644
  // would keep a newly saved key readable by other users of the machine.
  if (holdsKey && process.platform !== "win32") {
    try {
      fs.chmodSync(settingsPath, 0o600);
    } catch {
      // Not ours to change (a file owned by someone else); the key was still saved.
    }
  }
}

export function writeUserApiKey(apiKey: string): void {
  const key = apiKey.trim();
  if (!key) throw new Error("An API Key is required.");
  const settingsPath = getUserSettingsPath();
  const settings = readEditableSettings(settingsPath);
  settings.env = { ...settings.env, API_KEY: key };
  writeSettingsFile(settingsPath, settings);
}

export function writeSettings(settings: DeepcodingSettings): void {
  const settingsPath = getUserSettingsPath();
  writeSettingsFile(settingsPath, settings);
}

export function writeProjectSettings(settings: DeepcodingSettings, projectRoot: string = process.cwd()): void {
  const settingsPath = getProjectSettingsPath(projectRoot);
  writeSettingsFile(settingsPath, settings);
}

export function writeModelConfigSelection(
  selection: ModelConfigSelection,
  current: ModelConfigSelection = resolveCurrentSettings(),
  projectRoot: string = process.cwd(),
  target: SettingsTarget = getDefaultSettingsTarget(projectRoot)
): { changed: boolean; settings: DeepcodingSettings } {
  const projectSettingsPath = getProjectSettingsPath(projectRoot);
  const userSettingsPath = getUserSettingsPath();
  const rawSettings = readEditableSettings(target === "project" ? projectSettingsPath : userSettingsPath);
  const result = applyModelConfigSelection(rawSettings, current, selection, true);
  let projectSettings: DeepcodingSettings | undefined;
  let projectChanged = false;
  if (target === "user" && path.resolve(projectSettingsPath) !== path.resolve(userSettingsPath)) {
    const previous = readEditableSettings(projectSettingsPath);
    projectSettings = { ...previous };
    delete projectSettings.model;
    delete projectSettings.thinkingEnabled;
    delete projectSettings.reasoningEffort;
    if (previous.env) {
      projectSettings.env = { ...previous.env };
      delete projectSettings.env.MODEL;
      delete projectSettings.env.THINKING_ENABLED;
      delete projectSettings.env.REASONING_EFFORT;
    }
    projectChanged = JSON.stringify(previous) !== JSON.stringify(projectSettings);
  }
  if (result.changed) {
    if (target === "project") {
      writeProjectSettings(result.settings, projectRoot);
    } else {
      writeSettings(result.settings);
    }
  }
  if (projectChanged) writeProjectSettings(projectSettings!, projectRoot);
  return { ...result, changed: result.changed || projectChanged };
}

export function writeReasoningSummarySelection(
  selection: ReasoningSummaryMode,
  projectRoot: string = process.cwd(),
  target: SettingsTarget = getDefaultSettingsTarget(projectRoot)
): { changed: boolean; settings: DeepcodingSettings } {
  const projectPath = getProjectSettingsPath(projectRoot);
  const userPath = getUserSettingsPath();
  const previous = readEditableSettings(target === "project" ? projectPath : userPath);
  const settings: DeepcodingSettings = {
    ...previous,
    experimental: { ...previous.experimental, reasoningSummary: selection },
  };
  const changed = previous.experimental?.reasoningSummary !== selection;
  let projectSettings: DeepcodingSettings | undefined;
  let projectChanged = false;
  if (target === "user" && path.resolve(projectPath) !== path.resolve(userPath)) {
    const project = readEditableSettings(projectPath);
    if (project.experimental?.reasoningSummary !== undefined) {
      projectSettings = { ...project, experimental: { ...project.experimental } };
      delete projectSettings.experimental!.reasoningSummary;
      projectChanged = true;
    }
  }
  if (changed) {
    if (target === "project") writeProjectSettings(settings, projectRoot);
    else writeSettings(settings);
  }
  if (projectChanged) writeProjectSettings(projectSettings!, projectRoot);
  return { changed: changed || projectChanged, settings };
}

/**
 * Share of the compaction threshold kept after compaction. It is what the 256K defaults keep
 * (36,700 of 209,715 tokens), applied to any threshold chosen in the settings panel.
 */
export const COMPACTION_RETAIN_SHARE = 0.175;

export function retainTokensForThreshold(threshold: number): number {
  return Math.floor(threshold * COMPACTION_RETAIN_SHARE);
}

export type ContextSettingsChange =
  /** null restores the defaults. */
  { kind: "compaction"; autoCompactWindow: number | null } | { kind: "pruning"; enabled: boolean };

const CONTEXT_SETTING_KEYS: Record<ContextSettingsChange["kind"], (keyof DeepcodingSettings)[]> = {
  compaction: ["autoCompactWindow", "retainTokens", "retainRatio"],
  pruning: ["toolOutputPruning"],
};

/**
 * Saves a compaction threshold or the pruning switch. A threshold is always written with a matching
 * retainTokens, and the pair is validated against the context window before anything is written,
 * so the settings file can never hold a combination that stops Colmena from starting.
 */
export function writeContextSettingsSelection(
  change: ContextSettingsChange,
  contextWindow: number,
  projectRoot: string = process.cwd(),
  target: SettingsTarget = getDefaultSettingsTarget(projectRoot)
): { changed: boolean } {
  const keys = CONTEXT_SETTING_KEYS[change.kind];
  const additions: DeepcodingSettings = {};
  if (change.kind === "compaction" && change.autoCompactWindow !== null) {
    const threshold = change.autoCompactWindow;
    if (!Number.isInteger(threshold) || threshold <= 0) {
      throw new Error("The compaction threshold must be a positive integer.");
    }
    const retainTokens = retainTokensForThreshold(threshold);
    // compactBudget silently lowers a threshold the window cannot hold; refuse it instead.
    if (compactBudget(contextWindow, threshold, { retainTokens }).threshold < threshold) {
      throw new Error("The compaction threshold is larger than the context window allows.");
    }
    additions.autoCompactWindow = threshold;
    additions.retainTokens = retainTokens;
  } else if (change.kind === "pruning") {
    additions.toolOutputPruning = change.enabled;
  }

  const withoutKeys = (settings: DeepcodingSettings): DeepcodingSettings => {
    const next = { ...settings };
    for (const key of keys) delete next[key];
    return next;
  };

  const projectPath = getProjectSettingsPath(projectRoot);
  const userPath = getUserSettingsPath();
  const previous = readEditableSettings(target === "project" ? projectPath : userPath);
  const settings = { ...withoutKeys(previous), ...additions };
  const changed = JSON.stringify(previous) !== JSON.stringify(settings);
  // Saving for all projects also removes this project's override, so the choice takes effect here.
  let projectSettings: DeepcodingSettings | undefined;
  if (target === "user" && path.resolve(projectPath) !== path.resolve(userPath)) {
    const project = readEditableSettings(projectPath);
    if (keys.some((key) => project[key] !== undefined)) projectSettings = withoutKeys(project);
  }
  if (changed) {
    if (target === "project") writeProjectSettings(settings, projectRoot);
    else writeSettings(settings);
  }
  if (projectSettings) writeProjectSettings(projectSettings, projectRoot);
  return { changed: changed || projectSettings !== undefined };
}

/** Explicit input files fail loudly; diagnostics must not include JSON contents. */
function readExplicitSettingsFile(settingsPath: string): DeepcodingSettings {
  let raw: string;
  try {
    raw = fs.readFileSync(settingsPath, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "read error";
    throw new Error(`Cannot read settings file "${settingsPath}" (${code}).`);
  }
  let settings: unknown;
  try {
    settings = JSON.parse(raw);
  } catch {
    throw new Error(`Invalid JSON in settings file "${settingsPath}".`);
  }
  if (!isPlainObject(settings)) {
    throw new Error(`Settings file "${settingsPath}" must contain a JSON object.`);
  }
  return settings as DeepcodingSettings;
}

export function resolveCurrentSettings(
  projectRoot: string = process.cwd(),
  settingsFile?: string,
  trace?: SettingsTrace
): ResolvedDeepcodingSettings {
  const userPath = path.resolve(getUserSettingsPath());
  const projectPath =
    settingsFile === undefined
      ? path.resolve(getProjectSettingsPath(projectRoot))
      : path.resolve(projectRoot, settingsFile);
  const explicitSettings = settingsFile === undefined ? undefined : readExplicitSettingsFile(projectPath);
  const sameFile = userPath === projectPath;
  return resolveSettingsSources(
    sameFile && explicitSettings ? explicitSettings : readSettings(),
    // A settings file named on the command line is the user's choice; the project's own file applies
    // in full only once the user trusts it.
    sameFile ? null : (explicitSettings ?? projectSettingsUnderTrust(projectRoot, readProjectSettings(projectRoot))),
    {
      model: DEFAULT_MODEL,
      baseURL: DEFAULT_BASE_URL,
    },
    process.env,
    trace,
    { explicitProjectFile: explicitSettings !== undefined && !sameFile }
  );
}
