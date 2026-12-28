import { t } from "colmena-core";
import type { spawnSync } from "child_process";
import { spawnCheckerSync } from "colmena-core/common/quality-gate-runner";
import { hasProxyEnv } from "colmena-core/common/network-dispatcher";
import os from "node:os";
import { inspectSettings, type DiagnosticCheck } from "colmena-core/settings-diagnostics";
import { probeModels, type ModelsProbe } from "colmena-core/common/doctor-api";
import {
  DEFAULT_VERIFICATION_GATE,
  detectVerificationChecks,
  type ResolvedVerificationGate,
} from "colmena-core/common/verification-gate";
import { detectSandboxSupport, type ResolvedSandbox, type SandboxSupport } from "colmena-core/common/sandbox";
import {
  resolveOpenAIConnection,
  resolvePlusLlmHost,
  type PlusSubscriptionStatus,
} from "colmena-core/common/plus-subscription";
import { inspectRuntime, inspectUpdates } from "./doctor-system";
import { getDefaultMcpAuthStore, mcpAuthKey, type McpAuthStore } from "colmena-core/mcp/mcp-auth-store";
import { parseRemoteMcpUrl } from "colmena-core/mcp/mcp-remote-client";
import type { McpServerConfig } from "colmena-core/settings";
import { getCliVersion } from "./utils/version";
import { getPackageJson } from "./utils/package";
import { isUpdateCheckEnabled } from "./common/update-check";

export type DoctorSection = { name: string; checks: DiagnosticCheck[] };
export type DoctorOptions = { settingsFile?: string; projectRoot?: string; home?: string; env?: NodeJS.ProcessEnv };
type SettingsInspection = ReturnType<typeof inspectSettings>;

/** Sanitize URLs even when they occur in an error or a configured string. */
export function redactDoctorText(text: string, secrets: Iterable<string> = []): string {
  text = text.replace(/https?:\/\/[^\s<>"']+/gi, (raw) => {
    try {
      const url = new URL(raw);
      if (url.username || url.password) {
        url.username = "redacted";
        url.password = "";
      }
      for (const key of [...url.searchParams.keys()]) url.searchParams.set(key, "redacted");
      if (url.hash) url.hash = "redacted";
      return url.toString();
    } catch {
      return "[redacted URL]";
    }
  });
  for (const secret of [...secrets].filter(Boolean).sort((a, b) => b.length - a.length)) {
    text = text.split(secret).join("[redacted]");
    text = text.split(encodeURIComponent(secret)).join("[redacted]");
  }
  return text.replace(/\bsk-[A-Za-z0-9_-]+/g, "[redacted]").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");
}

const visibleEnv =
  /^(MODEL|BASE_URL|TEMPERATURE|THINKING_ENABLED|REASONING_EFFORT|DEBUG_LOG_ENABLED|TELEMETRY_ENABLED|MULTIMODAL|CONTEXT_WINDOW|AUTO_COMPACT_WINDOW)$/;
function displayValue(field: string, value: unknown): string {
  if (value === undefined) return t("doctor.notConfigured");
  if (
    field === "apiKey" ||
    field === "notify" ||
    field === "webSearchTool" ||
    field.startsWith("statusline.providers.") ||
    field.startsWith("mcpServers.") ||
    (field.startsWith("env.") && !visibleEnv.test(field.slice(4)))
  )
    return t("doctor.hidden");
  if (typeof value === "object")
    return Array.isArray(value) ? t("doctor.entries", { count: value.length }) : t("doctor.configured");
  return String(value);
}

function effectiveSettingsChecks(inspection: SettingsInspection): DiagnosticCheck[] {
  if (!inspection.settings)
    return [
      {
        status: "SKIP",
        name: t("doctor.effectiveValues"),
        detail: t("doctor.unresolved"),
      },
    ];
  const values: Record<string, unknown> = {};
  const flatten = (value: unknown, field = "") => {
    values[field] = value;
    if (value && typeof value === "object")
      for (const [key, child] of Object.entries(value)) flatten(child, field ? `${field}.${key}` : key);
  };
  flatten(inspection.settings);
  return Object.entries(inspection.trace.sources).map(([field, sources]) => ({
    status: "PASS",
    name: field,
    detail: t("doctor.valueSource", {
      value: displayValue(field, values[field]),
      sources: sources.map(inspection.sourceName).join(", "),
    }),
  }));
}

export async function inspectApi(
  inspection: SettingsInspection,
  probe: typeof probeModels = probeModels
): Promise<DiagnosticCheck[]> {
  const { settings, plusSettings } = inspection;
  if (!settings) return [{ status: "SKIP", name: t("doctor.apiChecks"), detail: t("doctor.fixConfigFirst") }];
  const checks: DiagnosticCheck[] = [];
  const proxyVariables = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"].filter(
    (key) => process.env[key]
  );
  if (proxyVariables.length) {
    // HTTP(S)_PROXY are honored (see core network-dispatcher); ALL_PROXY alone is not.
    const used = hasProxyEnv();
    checks.push({
      status: used ? "PASS" : "WARN",
      name: t("doctor.proxyName"),
      detail: used
        ? t("doctor.proxyUsed", { vars: proxyVariables.join(", ") })
        : t("doctor.proxyIgnored", { vars: proxyVariables.join(", ") }),
    });
  }
  const regularURL = settings.baseURL;
  const plusURL = plusSettings?.apiKey ? `${resolvePlusLlmHost(plusSettings.apiKey)}/plugin/openai` : undefined;
  const validURL = (baseURL: string) => {
    try {
      const url = new URL(baseURL);
      return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password;
    } catch {
      return false;
    }
  };
  const safeProbe = async (apiKey: string | undefined, baseURL: string): Promise<ModelsProbe | undefined> => {
    if (!apiKey || !validURL(baseURL)) return undefined;
    try {
      return await probe({ apiKey, baseURL, model: settings.model });
    } catch {
      return {
        outcome: "unavailable",
        detail: t("doctor.apiCheckIncomplete"),
      };
    }
  };
  const [regularResult, plusResult] = await Promise.all([
    safeProbe(settings.apiKey, regularURL),
    plusURL ? safeProbe(plusSettings?.apiKey, plusURL) : Promise.resolve(undefined),
  ]);
  // Match runtime's HTTP-only subscription decision even when a 200 body is malformed.
  const subscriptionStatus: PlusSubscriptionStatus =
    plusResult?.httpStatus === 200
      ? "full ability"
      : plusResult?.httpStatus === 401 || plusResult?.httpStatus === 403
        ? "api only"
        : "unknown";
  const connection = plusSettings
    ? resolveOpenAIConnection(settings, plusSettings.apiKey, plusSettings.subscriptionPlan, subscriptionStatus)
    : undefined;
  if (connection) {
    checks.push({
      status: connection.apiKey && !connection.configurationError ? "PASS" : "FAIL",
      name: t("doctor.selectedApi"),
      detail: t("doctor.selectedDetail", {
        service:
          connection.usingPlus || plusSettings!.subscriptionPlan === "on" ? "DeepCode Plus" : t("doctor.regularApi"),
        url: connection.baseURL,
        plan: plusSettings!.subscriptionPlan,
        access: subscriptionStatus,
        extra: connection.configurationError
          ? ` ${connection.configurationError}`
          : !connection.apiKey
            ? t("doctor.noCredential")
            : "",
      }),
    });
  } else
    checks.push({
      status: "FAIL",
      name: t("doctor.selectedApi"),
      detail: t("doctor.invalidPlus"),
    });
  const add = (
    name: string,
    apiKey: string | undefined,
    baseURL: string,
    result: ModelsProbe | undefined,
    selected: boolean,
    isPlus: boolean
  ) => {
    if (!validURL(baseURL)) {
      checks.push({
        status: selected ? "FAIL" : "WARN",
        name,
        detail: t("doctor.invalidBaseUrl"),
      });
      return;
    }
    if (!apiKey) {
      checks.push({ status: "SKIP", name, detail: t("doctor.noKey") });
      return;
    }
    if (!result) return;
    const rejected = result.outcome === "authentication" || result.outcome === "forbidden";
    checks.push({
      status: result.outcome === "available" ? "PASS" : selected && rejected ? "FAIL" : "WARN",
      name,
      detail: `${baseURL}: ${result.detail}${isPlus && rejected ? t("doctor.plusNotConclusive") : ""}`,
    });
    if (result.modelListed !== undefined)
      checks.push({
        status: result.modelListed ? "PASS" : "WARN",
        name: t("doctor.modelName", { name }),
        detail: result.modelListed
          ? t("doctor.modelListed", { model: settings.model })
          : t("doctor.modelNotListed", { model: settings.model }),
      });
    else
      checks.push({
        status: "SKIP",
        name: t("doctor.modelName", { name }),
        detail: t("doctor.modelUnverified"),
      });
  };
  add(
    t("doctor.regularApi"),
    settings.apiKey,
    regularURL,
    regularResult,
    connection?.usingPlus === false && !connection.configurationError,
    false
  );
  if (plusURL) add("Plus API", plusSettings?.apiKey, plusURL, plusResult, connection?.usingPlus === true, true);
  else checks.push({ status: "SKIP", name: "Plus API", detail: t("doctor.noPlusKey") });
  return checks;
}

export function formatDoctorReport(sections: DoctorSection[], secrets: Iterable<string>): string {
  const lines = [t("doctor.title"), ""];
  for (const section of sections) {
    lines.push(section.name);
    for (const check of section.checks)
      lines.push(`  ${check.status} ${check.name}: ${check.detail.replace(/\r?\n/g, " ")}`);
    lines.push("");
  }
  const checks = sections.flatMap((section) => section.checks);
  lines.push(
    t("doctor.totals", {
      failed: checks.filter((check) => check.status === "FAIL").length,
      warnings: checks.filter((check) => check.status === "WARN").length,
    })
  );
  return redactDoctorText(lines.join("\n") + "\n", secrets);
}

/** Whether the quality gate can run: the checker is called the same way, with telemetry off. */
export function inspectQualityGate(
  settings: { qualityGate?: { enabled: boolean; command: string } } | null | undefined,
  run: typeof spawnSync = spawnCheckerSync as typeof spawnSync
): DiagnosticCheck[] {
  const gate = settings?.qualityGate ?? { enabled: true, command: "aislop" };
  if (!gate.enabled) {
    return [{ status: "SKIP", name: t("doctor.qualityGate"), detail: t("doctor.qualityOff") }];
  }
  const result = run(gate.command, ["--version"], {
    encoding: "utf8",
    shell: false,
    timeout: 15_000,
    env: { ...process.env, AISLOP_NO_TELEMETRY: "1", DO_NOT_TRACK: "1", NO_COLOR: "1" },
  });
  if ((result.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
    return [
      {
        status: "WARN",
        name: t("doctor.qualityGate"),
        detail: t("doctor.qualityMissing", { command: gate.command }),
      },
    ];
  }
  const version = String(result.stdout ?? "")
    .trim()
    .split(/\r?\n/)[0];
  if (result.error || result.status !== 0 || !version) {
    return [
      {
        status: "WARN",
        name: t("doctor.qualityGate"),
        detail: t("doctor.qualityVersionFailed", { command: gate.command }),
      },
    ];
  }
  return [
    {
      status: "PASS",
      name: t("doctor.qualityGate"),
      detail: t("doctor.qualityOk", { command: gate.command, version }),
    },
  ];
}

/** Whether the agent's shell commands run in the sandbox here, and why not when they do not. */
export function inspectSandbox(
  settings: { sandbox?: ResolvedSandbox } | null | undefined,
  support: SandboxSupport = detectSandboxSupport()
): DiagnosticCheck[] {
  const name = t("doctor.sandbox");
  if (settings?.sandbox && !settings.sandbox.enabled) return [{ status: "SKIP", name, detail: t("doctor.sandboxOff") }];
  if (support.available)
    return [
      { status: "PASS", name, detail: t(support.kind === "seatbelt" ? "doctor.sandboxOkMac" : "doctor.sandboxOk") },
    ];
  const detail =
    support.reason === "seatbeltBlocked"
      ? t("doctor.sandboxBlockedMac")
      : support.reason === "missing"
        ? t("doctor.sandboxMissing")
        : support.reason === "blocked"
          ? t("doctor.sandboxBlocked")
          : t("doctor.sandboxPlatform");
  return [{ status: support.reason === "platform" ? "SKIP" : "WARN", name, detail }];
}

/** Which project checks the agent must pass after editing code in this project. */
export function inspectVerificationGate(
  settings: { verificationGate?: ResolvedVerificationGate } | null | undefined,
  projectRoot: string
): DiagnosticCheck[] {
  const gate = settings?.verificationGate ?? DEFAULT_VERIFICATION_GATE;
  if (!gate.enabled) {
    return [{ status: "SKIP", name: t("doctor.verificationGate"), detail: t("doctor.verificationOff") }];
  }
  const checks = detectVerificationChecks(projectRoot, gate.commands);
  if (checks.length === 0) {
    return [
      {
        status: "WARN",
        name: t("doctor.verificationGate"),
        detail: t("doctor.verificationNone"),
      },
    ];
  }
  const source = gate.commands ? t("doctor.fromCommands") : t("doctor.detected");
  return [
    {
      status: "PASS",
      name: t("doctor.verificationGate"),
      detail: t("doctor.verificationOk", { checks: checks.map((check) => check.command).join(", "), source }),
    },
  ];
}

/**
 * The configured MCP servers, read from the settings only: kind, address, where the key comes from,
 * whether a browser sign-in is saved, and when Colmena asks before using them. Nothing connects.
 */
export function inspectMcpServers(
  settings:
    | {
        mcpServers?: Record<string, McpServerConfig>;
        permissions?: { allow?: string[]; deny?: string[] };
      }
    | null
    | undefined,
  store: Pick<McpAuthStore, "read"> = getDefaultMcpAuthStore(),
  env: Record<string, string | undefined> = process.env
): DiagnosticCheck[] {
  const servers = Object.entries(settings?.mcpServers ?? {});
  if (servers.length === 0) return [{ status: "SKIP", name: "MCP", detail: t("doctorMcp.none") }];
  const allowed = settings?.permissions?.allow?.includes("mcp") === true;
  const denied = settings?.permissions?.deny?.includes("mcp") === true;
  return servers.map(([name, config]): DiagnosticCheck => {
    const approval = denied
      ? t("doctorMcp.approvalDenied")
      : allowed
        ? t("doctorMcp.approvalAllowed")
        : config.approval === "never"
          ? t("doctorMcp.approvalNever")
          : config.approval === "always"
            ? t("doctorMcp.approvalAlways")
            : t("doctorMcp.approvalWrites");
    if (config.command) {
      return {
        status: "PASS",
        name,
        detail: t("doctorMcp.local", { command: [config.command, ...(config.args ?? [])].join(" "), approval }),
      };
    }
    if (!config.url) return { status: "FAIL", name, detail: t("doctorMcp.needsCommandOrUrl") };
    let url: URL;
    try {
      url = parseRemoteMcpUrl(name, config.url);
    } catch (error) {
      return { status: "FAIL", name, detail: error instanceof Error ? error.message : String(error) };
    }
    const values = { ...env, ...config.env };
    const variables = [
      ...new Set(
        Object.values(config.headers ?? {}).flatMap((value) =>
          [...value.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)].map((match) => match[1]!)
        )
      ),
    ];
    const missing = variables.filter((variable) => !values[variable]);
    const hasAuthorization = Object.keys(config.headers ?? {}).some(
      (header) => header.toLowerCase() === "authorization"
    );
    let signedIn = false;
    if (!hasAuthorization) {
      try {
        signedIn = Boolean(store.read(mcpAuthKey(url.href))?.tokens);
      } catch {
        signedIn = false;
      }
    }
    const auth =
      missing.length > 0
        ? t("doctorMcp.tokenMissing", { vars: missing.join(", ") })
        : variables.length > 0
          ? t("doctorMcp.tokenReady", { vars: variables.join(", ") })
          : hasAuthorization
            ? t("doctorMcp.headerKey")
            : signedIn
              ? t("doctorMcp.signedIn")
              : t("doctorMcp.noSignIn");
    return {
      status: missing.length > 0 || denied ? "WARN" : "PASS",
      name,
      detail: t("doctorMcp.remote", { url: url.href, auth, approval }),
    };
  });
}

export async function runDoctor(options: DoctorOptions = {}): Promise<number> {
  const projectRoot = options.projectRoot ?? process.cwd();
  const home = options.home ?? os.homedir();
  const inspection = inspectSettings({ ...options, projectRoot, home });
  const version = await getCliVersion();
  const safe = async (name: string, operation: () => Promise<DiagnosticCheck[]>): Promise<DoctorSection> => {
    try {
      return { name, checks: await operation() };
    } catch {
      return {
        name,
        checks: [
          {
            status: "WARN",
            name: t("doctor.incomplete"),
            detail: t("doctor.incompleteDetail"),
          },
        ],
      };
    }
  };
  const [runtime, api, updates] = await Promise.all([
    safe(t("doctor.runtime"), () => inspectRuntime({ projectRoot, home, version })),
    safe(t("doctor.apiAccess"), () => inspectApi(inspection)),
    safe(t("doctor.updates"), async () =>
      isUpdateCheckEnabled(await getPackageJson())
        ? inspectUpdates({ home })
        : [
            {
              status: "SKIP",
              name: t("doctor.updates"),
              detail: t("doctor.notPublished"),
            },
          ]
    ),
  ]);
  const sections = [
    runtime,
    { name: t("doctor.configuration"), checks: inspection.checks },
    { name: t("doctor.effectiveSettings"), checks: effectiveSettingsChecks(inspection) },
    api,
    { name: t("doctorMcp.section"), checks: inspectMcpServers(inspection.settings) },
    {
      name: t("doctor.codeQuality"),
      checks: [
        ...inspectQualityGate(inspection.settings),
        ...inspectVerificationGate(inspection.settings, projectRoot),
        ...inspectSandbox(inspection.settings),
      ],
    },
    updates,
  ];
  process.stdout.write(formatDoctorReport(sections, inspection.secrets));
  return sections.some((section) => section.checks.some((check) => check.status === "FAIL")) ? 1 : 0;
}
