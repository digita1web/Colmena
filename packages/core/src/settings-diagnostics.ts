import { describeHeldSetting, getProjectTrust, projectSettingsUnderTrust } from "./project-trust";
import { t } from "./common/i18n";
import { getProjectConfigDir, getUserConfigDir } from "./common/paths";
import { resolveHistorySettings, type HistorySettings } from "./common/message-history";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { validateCompactRetention } from "./common/compaction";
import {
  resolveSettingsSources,
  settingsEnvVarName,
  SETTINGS_ENV_PREFIXES,
  DEFAULT_MODEL,
  DEFAULT_BASE_URL,
  type DeepcodingSettings,
  type ResolvedDeepcodingSettings,
  type SettingsTrace,
} from "./settings";
import { normalizePlusApiKey, type DeepcodePlusSettings } from "./common/plus-subscription";

export type DiagnosticCheck = {
  status: "PASS" | "WARN" | "FAIL" | "SKIP";
  name: string;
  detail: string;
};
export type InspectedFile = {
  path: string;
  status: "loaded" | "missing" | "unreadable" | "invalid";
  value?: Record<string, unknown>;
  detail: string;
};
const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** Never return parser messages: they can contain fragments of credentials. */
export function inspectJsonFile(filePath: string): InspectedFile {
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return {
      path: filePath,
      status: code === "ENOENT" ? "missing" : "unreadable",
      detail: code ?? t("settingsDoctor.readFailed"),
    };
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { path: filePath, status: "invalid", detail: t("settingsDoctor.invalidJson") };
  }
  if (!isObject(value)) return { path: filePath, status: "invalid", detail: t("settingsDoctor.expectedObject") };
  return { path: filePath, status: "loaded", value, detail: t("settingsDoctor.loaded") };
}

export function collectSecrets(value: unknown, secrets: Set<string>, parent = ""): void {
  if (!isObject(value) && !Array.isArray(value)) return;
  for (const [key, entry] of Object.entries(value)) {
    if (
      typeof entry === "string" &&
      entry &&
      (/key|token|password|secret|authorization/i.test(key) ||
        (parent === "env" &&
          !/^(MODEL|BASE_URL|TEMPERATURE|THINKING_ENABLED|REASONING_EFFORT|DEBUG_LOG_ENABLED|TELEMETRY_ENABLED|MULTIMODAL|CONTEXT_WINDOW|AUTO_COMPACT_WINDOW)$/.test(
            key
          )))
    )
      secrets.add(entry);
    if (typeof entry === "object") collectSecrets(entry, secrets, key);
  }
}

export function inspectSettings(options: {
  projectRoot: string;
  home?: string;
  settingsFile?: string;
  env?: NodeJS.ProcessEnv;
}) {
  const home = options.home ?? os.homedir();
  const processEnv = options.env ?? process.env;
  const userPath = path.join(getUserConfigDir(home), "settings.json");
  const defaultProjectPath = path.join(getProjectConfigDir(path.resolve(options.projectRoot)), "settings.json");
  const projectPath =
    options.settingsFile === undefined ? defaultProjectPath : path.resolve(options.projectRoot, options.settingsFile);
  const plusPath = path.join(home, ".deepcode-plus/settings.json");
  const checks: DiagnosticCheck[] = [];
  const secrets = new Set<string>();
  for (const [key, value] of Object.entries(processEnv)) {
    if (value && /key|token|password|secret|authorization/i.test(key)) secrets.add(value);
  }
  const files = new Map<string, InspectedFile>();
  const inspect = (filePath: string, name: string, explicit = false) => {
    let file = files.get(filePath);
    if (!file) {
      file = inspectJsonFile(filePath);
      files.set(filePath, file);
      collectSecrets(file.value, secrets);
      checks.push({
        status: file.status === "loaded" ? "PASS" : file.status === "missing" && !explicit ? "SKIP" : "FAIL",
        name,
        detail: `${filePath}: ${file.detail}${!explicit && (file.status === "invalid" || file.status === "unreadable") ? t("settingsDoctor.mayIgnore") : ""}`,
      });
    }
    return file;
  };
  const user = inspect(
    userPath,
    t("settingsDoctor.userSettings"),
    options.settingsFile !== undefined && userPath === projectPath
  );
  const project =
    userPath === projectPath
      ? undefined
      : inspect(
          projectPath,
          options.settingsFile === undefined
            ? t("settingsDoctor.projectSettings")
            : t("settingsDoctor.explicitSettings"),
          options.settingsFile !== undefined
        );
  if (userPath === projectPath)
    checks.push({
      status: "SKIP",
      name: t("settingsDoctor.projectSettings"),
      detail: t("settingsDoctor.sameFile", { path: projectPath }),
    });
  if (options.settingsFile !== undefined && projectPath !== defaultProjectPath)
    checks.push({
      status: "SKIP",
      name: t("settingsDoctor.defaultProject"),
      detail: t("settingsDoctor.replacedBySettings", { path: defaultProjectPath }),
    });
  const plus = inspect(plusPath, t("settingsDoctor.plusSettings"));
  for (const file of [user, project, plus]) {
    if (!file?.value) continue;
    if (file.value.env !== undefined && !isObject(file.value.env))
      checks.push({
        status: "FAIL",
        name: t("settingsDoctor.structure"),
        detail: t("settingsDoctor.envObject", { path: file.path }),
      });
    if (isObject(file.value.env))
      for (const [key, value] of Object.entries(file.value.env)) {
        if (typeof value !== "string")
          checks.push({
            status: key === "PLUS_API_KEY" ? "FAIL" : "WARN",
            name: t("settingsDoctor.value"),
            detail: t("settingsDoctor.envString", { path: file.path, key }),
          });
      }
    if (file === plus) continue;
    try {
      validateCompactRetention(file.value);
    } catch (error) {
      checks.push({
        status: "FAIL",
        name: t("settingsDoctor.compaction"),
        detail: `${file.path}: ${error instanceof Error ? error.message : t("settingsDoctor.invalidRetention")}`,
      });
    }
    try {
      resolveHistorySettings(file.value.history as HistorySettings | undefined);
    } catch (error) {
      checks.push({
        status: "FAIL",
        name: t("settingsDoctor.history"),
        detail: `${file.path}: ${error instanceof Error ? error.message : t("settingsDoctor.invalidHistory")}`,
      });
    }
    const knownFields = new Set([
      "env",
      "contextWindow",
      "autoCompactWindow",
      "retainRatio",
      "retainTokens",
      "model",
      "temperature",
      "thinkingEnabled",
      "reasoningEffort",
      "debugLogEnabled",
      "telemetryEnabled",
      "notify",
      "hooks",
      "webSearchTool",
      "deepseekSearchApiEnabled",
      "toolOutputPruning",
      "pricing",
      "language",
      "qualityGate",
      "verificationGate",
      "sandbox",
      "qualityReport",
      "subagents",
      "multimodal",
      "filesApiEnabled",
      "filesApiTimeoutMs",
      "fileExpiresAfterSeconds",
      "fileRefreshMarginSeconds",
      "fileQuotaCleanupBatch",
      "maxRequestFilesBytes",
      "mcpServers",
      "permissions",
      "enabledSkills",
      "statusline",
      "history",
      "experimental",
    ]);
    for (const key of Object.keys(file.value))
      if (!knownFields.has(key))
        checks.push({
          status: "WARN",
          name: t("settingsDoctor.unknownField"),
          detail: t("settingsDoctor.unknownFieldDetail", { path: file.path, key }),
        });
    if (isObject(file.value.experimental)) {
      const experimental = file.value.experimental;
      if (
        experimental.reasoningSummary !== undefined &&
        experimental.reasoningSummary !== "on" &&
        experimental.reasoningSummary !== "off"
      )
        checks.push({
          status: "WARN",
          name: t("settingsDoctor.experimental"),
          detail: t("settingsDoctor.summaryOnOff", { path: file.path }),
        });
      if (
        experimental.reasoningSummaryModel !== undefined &&
        (typeof experimental.reasoningSummaryModel !== "string" || !experimental.reasoningSummaryModel.trim())
      )
        checks.push({
          status: "WARN",
          name: t("settingsDoctor.experimental"),
          detail: t("settingsDoctor.summaryModel", { path: file.path }),
        });
    }
    if (isObject(file.value.mcpServers))
      for (const [name, server] of Object.entries(file.value.mcpServers)) {
        if (
          !isObject(server) ||
          (server.command !== undefined && typeof server.command !== "string") ||
          (server.args !== undefined &&
            (!Array.isArray(server.args) || server.args.some((arg) => typeof arg !== "string"))) ||
          (server.env !== undefined && !isObject(server.env)) ||
          (server.url !== undefined && typeof server.url !== "string") ||
          (server.headers !== undefined &&
            (!isObject(server.headers) || Object.values(server.headers).some((value) => typeof value !== "string"))) ||
          (typeof server.command !== "string" && typeof server.url !== "string") ||
          (server.approval !== undefined && !["writes", "always", "never"].includes(String(server.approval)))
        )
          checks.push({
            status: "WARN",
            name: t("settingsDoctor.mcp"),
            detail: t("settingsDoctor.mcpInvalid", { path: file.path, name }),
          });
      }
    for (const key of ["permissions", "enabledSkills", "mcpServers", "statusline", "experimental"]) {
      if (file.value[key] !== undefined && !isObject(file.value[key]))
        checks.push({
          status: "WARN",
          name: t("settingsDoctor.structure"),
          detail: t("settingsDoctor.mustBeObject", { path: file.path, key }),
        });
    }
  }
  const environmentNames = Object.keys(processEnv)
    .filter((key) => SETTINGS_ENV_PREFIXES.some((prefix) => key.startsWith(prefix)))
    .sort();
  checks.push({
    status: environmentNames.length ? "PASS" : "SKIP",
    name: t("settingsDoctor.environment"),
    detail: environmentNames.join(", ") || t("settingsDoctor.noEnv"),
  });
  for (const key of ["API_KEY", "PLUS_API_KEY", "MODEL", "BASE_URL"]) {
    if (processEnv[key] !== undefined)
      checks.push({
        status: "WARN",
        name: t("settingsDoctor.unusedEnv"),
        detail: t("settingsDoctor.unusedEnvDetail", { key }),
      });
  }
  const trace: SettingsTrace = { sources: {}, ignored: [] };
  const sourceName = (source: string): string =>
    source.startsWith("user.")
      ? `${userPath} → ${source.slice(5)}`
      : source.startsWith("project.")
        ? `${projectPath} → ${source.slice(8)}`
        : source.startsWith("environment.")
          ? settingsEnvVarName(source.slice(12), processEnv)
          : source;
  let settings: ResolvedDeepcodingSettings | undefined;
  // An explicit unreadable input stops real startup: do not invent an effective configuration.
  const explicitFailed = options.settingsFile !== undefined && (project ?? user).status !== "loaded";
  if (!explicitFailed) {
    try {
      settings = resolveSettingsSources(
        user.value as DeepcodingSettings | undefined,
        options.settingsFile === undefined
          ? (projectSettingsUnderTrust(options.projectRoot, project?.value as DeepcodingSettings | undefined, home) ??
              undefined)
          : (project?.value as DeepcodingSettings | undefined),
        { model: DEFAULT_MODEL, baseURL: DEFAULT_BASE_URL },
        processEnv,
        trace,
        { explicitProjectFile: options.settingsFile !== undefined }
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : t("settingsDoctor.resolutionFailed");
      checks.push({
        status: "FAIL",
        name: t("settingsDoctor.effective"),
        detail: message.includes("PLUS_API_KEY")
          ? t("settingsDoctor.invalidPlusKeyAt", {
              sources: (trace.sources["env.PLUS_API_KEY"] ?? []).map(sourceName).join(", "),
            })
          : /retain|retention|context window|compaction/i.test(message)
            ? message
            : t("settingsDoctor.cannotResolve"),
      });
    }
  }
  if (options.settingsFile === undefined && project?.value) {
    const trust = getProjectTrust(options.projectRoot, project.value as DeepcodingSettings, home);
    if (trust.needsDecision)
      checks.push({
        status: "WARN",
        name: t("projectTrust.doctorName"),
        detail: t("projectTrust.doctorHeld", {
          count: trust.held.length,
          items: trust.held.map(describeHeldSetting).join("; "),
        }),
      });
    else if (trust.trusted)
      checks.push({ status: "PASS", name: t("projectTrust.doctorName"), detail: t("projectTrust.doctorTrusted") });
  }
  for (const ignored of trace.ignored)
    checks.push({
      status: "WARN",
      name: t("settingsDoctor.ignoredValue"),
      detail: t(
        ignored.reason === "blocked" ? "settingsDoctor.blockedValueDetail" : "settingsDoctor.ignoredValueDetail",
        {
          source: sourceName(ignored.source),
          field: ignored.field,
        }
      ),
    });
  let plusSettings: DeepcodePlusSettings | undefined;
  const override = settings?.env.PLUS_API_KEY;
  try {
    const apiKey = normalizePlusApiKey(
      override ?? (isObject(plus.value?.env) ? plus.value.env.PLUS_API_KEY : undefined),
      plusPath
    );
    const plan = plus.value?.subscriptionPlan;
    plusSettings = {
      apiKey,
      subscriptionPlan: override !== undefined ? "default" : plan === "on" || plan === "off" ? plan : "default",
    };
    if (plan !== undefined && !["default", "on", "off"].includes(String(plan)))
      checks.push({
        status: "WARN",
        name: t("settingsDoctor.plusPlan"),
        detail: t("settingsDoctor.plusPlanDetail", { path: plusPath }),
      });
    checks.push({
      status: "PASS",
      name: t("settingsDoctor.plusConfig"),
      detail: t("settingsDoctor.plusConfigDetail", {
        key: apiKey ? t("settingsDoctor.configured") : t("settingsDoctor.notConfigured"),
        source:
          override !== undefined
            ? (trace.sources["env.PLUS_API_KEY"] ?? []).map(sourceName).join(", ")
            : plusPath + " → env.PLUS_API_KEY",
        plan: plusSettings.subscriptionPlan,
        planSource:
          override !== undefined
            ? t("settingsDoctor.plusBypassed")
            : t("settingsDoctor.planSource", {
                source: plan === undefined ? t("settingsDoctor.defaultSource") : plusPath + " → subscriptionPlan",
              }),
      }),
    });
  } catch {
    checks.push({
      status: "FAIL",
      name: t("settingsDoctor.plusConfig"),
      detail: t("settingsDoctor.invalidPlusKey", { path: plusPath }),
    });
  }
  // The independent Plus file may be unused, but still diagnose malformed keys in it.
  if (override !== undefined && isObject(plus.value?.env) && plus.value.env.PLUS_API_KEY !== undefined) {
    try {
      normalizePlusApiKey(plus.value.env.PLUS_API_KEY);
    } catch {
      checks.push({
        status: "WARN",
        name: t("settingsDoctor.unusedPlusKey"),
        detail: t("settingsDoctor.unusedPlusKeyDetail", { path: plusPath }),
      });
    }
  }
  return { checks, settings, plusSettings, trace, sourceName, secrets, files };
}
