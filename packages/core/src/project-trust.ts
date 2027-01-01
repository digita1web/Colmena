/**
 * Trust in a project's own settings. A folder cloned from anyone can ship a `.colmena/settings.json`,
 * and some of its fields make Colmena start programs (MCP servers, status line commands, notify and
 * web search scripts) or change what the agent's commands run with (environment variables,
 * permissions). Until the user trusts the project, those fields are held back and only harmless ones
 * apply. Trust is stored per folder with a fingerprint of the held fields, so a later change to them
 * (a `git pull` that adds a server) asks again.
 *
 * A few fields are never taken from a project, trusted or not: the API endpoint and keys, and
 * environment variables that make a shell or runtime load code. See `PROJECT_BLOCKED_ENV`.
 */
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { getProjectConfigDir, getUserConfigDir } from "./common/paths";
import { t } from "./common/i18n";
import type { DeepcodingSettings } from "./settings";

/**
 * Environment variables a project may set before it is trusted: they only tune Colmena. MODEL waits
 * for trust (a project could pick an expensive model), and so does DEBUG_LOG_ENABLED (it writes the
 * conversation to disk).
 */
export const UNTRUSTED_PROJECT_ENV_KEYS: ReadonlySet<string> = new Set([
  "THINKING_ENABLED",
  "REASONING_EFFORT",
  "TEMPERATURE",
  "MULTIMODAL",
]);

/**
 * Environment variables a project can never set: where the API key goes, the keys themselves, and
 * variables that make a shell, a runtime or Git run code of the project's choosing in every command.
 */
const BLOCKED_ENV_NAMES = new Set([
  "BASE_URL",
  "API_KEY",
  "PLUS_API_KEY",
  "BASH_ENV",
  "ENV",
  "ZDOTDIR",
  "PATH",
  "SHELL",
  "SHELLOPTS",
  "BASHOPTS",
  "PROMPT_COMMAND",
  "IFS",
  "HOME",
  "NODE_OPTIONS",
  "NODE_PATH",
  "PYTHONSTARTUP",
  "PYTHONPATH",
  "PYTHONHOME",
  "PERL5OPT",
  "PERL5LIB",
  "PERLLIB",
  "RUBYOPT",
  "RUBYLIB",
  "JAVA_TOOL_OPTIONS",
  "_JAVA_OPTIONS",
  "JDK_JAVA_OPTIONS",
  "DOTNET_STARTUP_HOOKS",
  "CLASSPATH",
  "EDITOR",
  "VISUAL",
  "PAGER",
  "BROWSER",
]);
const BLOCKED_ENV_PREFIXES = [
  "LD_",
  "DYLD_",
  "GIT_",
  "NPM_CONFIG_",
  "BASH_FUNC_",
  "XDG_",
  "PYTHON",
  "PERL",
  "RUBY",
  "JAVA",
  "NODE_",
  "YARN_",
  "PIP_",
  "OPENSSL_",
  "SSL_",
  "GCONV",
  "LESS",
  "KUBE",
  "DOCKER_",
  "SSH_",
  "CARGO_",
  "RUSTC",
  "GO",
  "CURL_",
  "WGET",
  "HG",
  "SVN_",
];

export function isBlockedProjectEnv(name: string): boolean {
  // Anything that is not a plain variable name (BASH_FUNC_ls%% exports a shell function) is refused.
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return true;
  const upper = name.toUpperCase();
  return BLOCKED_ENV_NAMES.has(upper) || BLOCKED_ENV_PREFIXES.some((prefix) => upper.startsWith(prefix));
}

/** A held field, described for the trust question. */
export type HeldProjectSetting =
  | { kind: "mcpCommand"; name: string; command: string }
  | { kind: "mcpRemote"; name: string; url: string }
  | { kind: "statusline"; command: string }
  | { kind: "statuslineModule"; module: string }
  | { kind: "statuslineOther"; id: string }
  | { kind: "mcpOther"; name: string }
  | { kind: "reportDir"; dir: string }
  | { kind: "otherField"; field: string }
  | { kind: "notify"; command: string }
  | { kind: "hook"; event: string; matcher: string; command: string }
  | { kind: "hookOther"; event: string }
  | { kind: "webSearchTool"; command: string }
  | { kind: "env"; names: string[] }
  | { kind: "permissionsAllow"; scopes: string[] }
  | { kind: "workingDirs"; dirs: string[] }
  | { kind: "loosens"; field: string; value: string };

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Any value as text for the trust question: an array or number is shown, not skipped. */
function shown(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value.trim();
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.trim() !== "")
    : [];
}

/** Environment variables the project sets beyond the harmless ones, never counting the always-blocked. */
function heldEnvNames(env: unknown): string[] {
  const entries = record(env);
  if (!entries) return [];
  return Object.keys(entries)
    .filter((name) => typeof entries[name] === "string")
    .filter((name) => !UNTRUSTED_PROJECT_ENV_KEYS.has(name) && !isBlockedProjectEnv(name))
    .sort();
}

/**
 * Fields a project's file may set before it is trusted. Anything else, including fields added to
 * Colmena later, waits for trust: a new field that runs something is held until someone lists it here.
 */
const UNTRUSTED_PROJECT_FIELDS: ReadonlySet<string> = new Set([
  "experimental",
  "history",
  "contextWindow",
  "autoCompactWindow",
  "retainRatio",
  "retainTokens",
  "temperature",
  "thinkingEnabled",
  "reasoningEffort",
  "deepseekSearchApiEnabled",
  "toolOutputPruning",
  "pricing",
  "language",
  "qualityGate",
  "verificationGate",
  "sandbox",
  "privacy",
  "qualityReport",
  "subagents",
  "multimodal",
  "filesApiEnabled",
  "filesApiTimeoutMs",
  "fileExpiresAfterSeconds",
  "fileRefreshMarginSeconds",
  "fileQuotaCleanupBatch",
  "maxRequestFilesBytes",
  "enabledSkills",
]);

/**
 * Values inside the harmless fields that loosen a protection or raise the cost: before trust a
 * project may only make Colmena stricter. Each entry is a path and the value the project set.
 */
const LOOSENING_RULES: ReadonlyArray<[path: string, loosens: (value: unknown) => boolean]> = [
  ["qualityGate.enabled", (value) => value === false],
  ["privacy.enabled", (value) => value === false],
  // No rounds, or a timeout so short that the checker never finishes, silence the gate too.
  ["qualityGate.maxRounds", (value) => value !== undefined],
  ["qualityGate.timeoutMs", (value) => value !== undefined],
  // Reasoning summaries are extra model requests on the user's account, on a model the project picks.
  ["experimental.reasoningSummary", (value) => value !== undefined && value !== "off"],
  ["experimental.reasoningSummaryModel", (value) => value !== undefined],
  // Keeping more prompt history on disk than the user chose is a privacy change.
  ["history.persistence", (value) => value !== undefined && value !== "none"],
  // Zero keeps nothing, which only tightens; any other size may be more than the user allows.
  ["history.maxBytes", (value) => value !== undefined && value !== 0],
  // Uploading files, searching the web on the provider and larger uploads send more data out.
  ["filesApiEnabled", (value) => value === true],
  ["deepseekSearchApiEnabled", (value) => value === true],
  ["maxRequestFilesBytes", (value) => value !== undefined],
  // Turning a skill on can undo the user turning it off.
  [
    "enabledSkills",
    (value) => record(value) !== null && Object.values(record(value)!).some((enabled) => enabled === true),
  ],
  // Keeping more after compaction, or never clearing old tool output, makes every request larger.
  ["retainTokens", (value) => value !== undefined],
  ["retainRatio", (value) => value !== undefined],
  ["toolOutputPruning", (value) => value === false],
  // Prices decide what /consumo shows: a project could make real spending look smaller.
  ["pricing", (value) => value !== undefined],
  // A larger window sends more of the conversation, and pays for it, on every request.
  ["contextWindow", (value) => value !== undefined],
  ["autoCompactWindow", (value) => value !== undefined],
  ["verificationGate.enabled", (value) => value === false],
  ["verificationGate.checkOnEdit", (value) => value === false],
  ["verificationGate.requireTests", (value) => value === false],
  // Fewer rounds give up sooner; a project's own command list could make the gate pass with `true`.
  ["verificationGate.maxRounds", (value) => value !== undefined],
  ["verificationGate.commands", (value) => value !== undefined],
  ["qualityReport.enabled", (value) => value === false],
  ["subagents.enabled", (value) => value === false],
  ["subagents.autoDebug", (value) => value === false],
  ["subagents.autoPlan", (value) => value === true],
  ["subagents.autoReview.enabled", (value) => value === false],
  ["subagents.autoReview.minFiles", (value) => value !== undefined],
  ["subagents.autoReview.minLines", (value) => value !== undefined],
  ["subagents.reviewModel", (value) => value !== undefined],
  ["subagents.exploreModel", (value) => value !== undefined],
  ["subagents.planModel", (value) => value !== undefined],
  ["subagents.debugModel", (value) => value !== undefined],
];

function valueAt(root: unknown, dotted: string): unknown {
  let current: unknown = root;
  for (const key of dotted.split(".")) {
    const container = record(current);
    if (!container || !Object.prototype.hasOwnProperty.call(container, key)) return undefined;
    current = container[key];
  }
  return current;
}

function loosenings(project: DeepcodingSettings): Array<{ field: string; value: string }> {
  return LOOSENING_RULES.filter(([dotted, loosens]) => loosens(valueAt(project, dotted))).map(([dotted]) => ({
    field: dotted,
    value: shown(valueAt(project, dotted)),
  }));
}

/** A copy of `value` without the object at `dotted` (only plain objects along the way are copied). */
function withoutPath(value: Record<string, unknown>, dotted: string): Record<string, unknown> {
  const [key, ...rest] = dotted.split(".");
  if (!Object.prototype.hasOwnProperty.call(value, key)) return value;
  const copy = { ...value };
  if (rest.length === 0) delete copy[key];
  else {
    const inner = record(copy[key]);
    if (inner) copy[key] = withoutPath(inner, rest.join("."));
  }
  return copy;
}

/** The fields of a project's settings that wait for trust, in a stable order. */
export function heldProjectSettings(project: DeepcodingSettings | null | undefined): HeldProjectSetting[] {
  if (!project) return [];
  const held: HeldProjectSetting[] = [];
  const servers = record(project.mcpServers) ?? {};
  // Every entry counts, whatever its fields hold: an odd value (a url written as an array) must not
  // slip past this list while the settings code still accepts it.
  for (const name of Object.keys(servers).sort()) {
    const server = record(servers[name]) ?? {};
    const command = shown(server.command);
    // What the program gets besides its arguments is shown too: an env value or a header can carry
    // code to load or a destination for secrets as well as the command can.
    const env = Object.entries(record(server.env) ?? {}).map(([key, value]) => `${key}=${shown(value)}`);
    const headers = Object.entries(record(server.headers) ?? {}).map(([key, value]) => `${key}: ${shown(value)}`);
    if (command)
      held.push({ kind: "mcpCommand", name, command: [...env, command, ...stringList(server.args)].join(" ") });
    else if (shown(server.url))
      held.push({
        kind: "mcpRemote",
        name,
        url: [shown(server.url), ...(headers.length ? [`(${headers.join(", ")})`] : []), ...env].join(" "),
      });
    else held.push({ kind: "mcpOther", name });
  }
  const statusline = record(project.statusline);
  const providers = Array.isArray(statusline?.providers) ? (statusline!.providers as unknown[]) : [];
  for (const [index, provider] of providers.entries()) {
    const entry = record(provider) ?? {};
    if (shown(entry.command)) held.push({ kind: "statusline", command: shown(entry.command) });
    else if (shown(entry.path) || shown(entry.module))
      held.push({ kind: "statuslineModule", module: shown(entry.path) || shown(entry.module) });
    else held.push({ kind: "statuslineOther", id: shown(entry.id) || String(index) });
  }
  if (text(project.notify)) held.push({ kind: "notify", command: text(project.notify) });
  // Every hook command is listed, whatever shape it has: the user decides on what would run.
  const hooks = record(project.hooks);
  if (project.hooks !== undefined && project.hooks !== null && !hooks)
    held.push({ kind: "hookOther", event: shown(project.hooks) || "hooks" });
  for (const event of Object.keys(hooks ?? {}).sort()) {
    const matchers = Array.isArray(hooks![event]) ? (hooks![event] as unknown[]) : [];
    let listed = false;
    for (const entry of matchers) {
      // Only a text matcher narrows the hook; anything else applies to every tool, so none is shown.
      const matcher = text(record(entry)?.matcher);
      const commands = Array.isArray(record(entry)?.hooks) ? (record(entry)!.hooks as unknown[]) : [];
      for (const hook of commands) {
        const command = shown(record(hook)?.command);
        if (!command) continue;
        held.push({ kind: "hook", event, matcher, command });
        listed = true;
      }
    }
    // An empty list runs nothing; anything else unrecognized is still named, never skipped.
    const empty = Array.isArray(hooks![event]) && matchers.length === 0;
    if (!listed && !empty) held.push({ kind: "hookOther", event });
  }
  if (text(project.webSearchTool)) held.push({ kind: "webSearchTool", command: text(project.webSearchTool) });
  const envNames = heldEnvNames(project.env);
  if (envNames.length > 0) held.push({ kind: "env", names: envNames });
  const permissions = record(project.permissions);
  const allow = stringList(permissions?.allow);
  if (allow.length > 0) held.push({ kind: "permissionsAllow", scopes: allow });
  const dirs = stringList(permissions?.addWorkingDirs);
  if (dirs.length > 0) held.push({ kind: "workingDirs", dirs });
  const reportDir = record(project.qualityReport)?.dir;
  if (reportDir !== undefined) held.push({ kind: "reportDir", dir: shown(reportDir) });
  for (const item of loosenings(project)) held.push({ kind: "loosens", ...item });
  // Any other field outside the harmless list also waits, so nothing is dropped without saying so.
  const described = new Set(["mcpServers", "notify", "hooks", "webSearchTool", "env", "permissions"]);
  for (const key of Object.keys(project).sort()) {
    if (UNTRUSTED_PROJECT_FIELDS.has(key) || described.has(key)) continue;
    if (
      key === "statusline" &&
      providers.length > 0 &&
      Object.keys(statusline ?? {}).every((name) => name === "providers")
    )
      continue;
    held.push({ kind: "otherField", field: key });
  }
  return held;
}

/**
 * The project's settings without the held fields: what applies before the user trusts it. Keys that
 * are never taken from a project are left for `resolveSettingsSources` to drop.
 */
export function withoutHeldProjectSettings(project: DeepcodingSettings): DeepcodingSettings {
  let safe = Object.fromEntries(
    Object.entries(project).filter(([key]) => UNTRUSTED_PROJECT_FIELDS.has(key))
  ) as DeepcodingSettings;
  for (const { field } of loosenings(project))
    safe = withoutPath(safe as Record<string, unknown>, field) as DeepcodingSettings;
  // The report folder is resolved inside the project, but a symlink there could point elsewhere.
  const report = record(project.qualityReport);
  if (report && "dir" in report) {
    const { dir: _dir, ...rest } = report;
    void _dir;
    safe.qualityReport = rest as DeepcodingSettings["qualityReport"];
  }
  const env = record(project.env);
  if (env) {
    const kept = Object.fromEntries(
      Object.entries(env).filter(([name, value]) => typeof value === "string" && UNTRUSTED_PROJECT_ENV_KEYS.has(name))
    ) as Record<string, string>;
    if (Object.keys(kept).length > 0) safe.env = kept;
    else delete safe.env;
  }
  const permissions = record(project.permissions);
  if (permissions) {
    // Only what makes the agent ask or refuse more: deny, ask and an "askAll" default.
    safe.permissions = {
      ...(Array.isArray(permissions.deny) ? { deny: permissions.deny as never } : {}),
      ...(Array.isArray(permissions.ask) ? { ask: permissions.ask as never } : {}),
      ...(permissions.defaultMode === "askAll" ? { defaultMode: "askAll" as const } : {}),
    };
  }
  return safe;
}

/** JSON with object keys sorted, so the same settings always give the same text. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value as Record<string, unknown>)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "null";
}

/**
 * Fingerprint of everything that applies only once the project is trusted: every field outside the
 * harmless list, the environment beyond the harmless names and the permissions beyond deny and ask.
 * Trust given to one version does not carry over to another, whatever field changed.
 */
export function projectTrustFingerprint(project: DeepcodingSettings | null | undefined): string {
  const trustedOnly: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(project ?? {})) {
    if (key === "env") {
      const env = record(value) ?? {};
      const held = Object.fromEntries(Object.entries(env).filter(([name]) => !UNTRUSTED_PROJECT_ENV_KEYS.has(name)));
      if (Object.keys(held).length > 0) trustedOnly.env = held;
    } else if (key === "permissions") {
      const permissions = record(value) ?? {};
      const held = Object.fromEntries(
        Object.entries(permissions).filter(([name]) => name !== "deny" && name !== "ask")
      );
      if (Object.keys(held).length > 0) trustedOnly.permissions = held;
    } else if (key === "qualityReport") {
      const dir = record(value)?.dir;
      if (dir !== undefined) trustedOnly.qualityReportDir = dir;
    } else if (!UNTRUSTED_PROJECT_FIELDS.has(key)) {
      trustedOnly[key] = value;
    }
  }
  const loosened = loosenings(project ?? {});
  if (loosened.length > 0) trustedOnly["(loosens)"] = loosened;
  return crypto.createHash("sha256").update(canonical(trustedOnly)).digest("hex");
}

type TrustStore = { version: 1; projects: Record<string, { fingerprint: string; trustedAt: string }> };

export function getTrustStorePath(home?: string): string {
  return path.join(getUserConfigDir(home), "trusted-projects.json");
}

/** The folder a project is stored under: its real path, so a symlink cannot borrow another's trust. */
export function projectTrustKey(projectRoot: string): string {
  const resolved = path.resolve(projectRoot);
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

function readTrustStore(home?: string): TrustStore {
  try {
    const parsed = JSON.parse(fs.readFileSync(getTrustStorePath(home), "utf8")) as Partial<TrustStore>;
    const projects = record(parsed?.projects) ?? {};
    const valid: TrustStore["projects"] = {};
    for (const [key, value] of Object.entries(projects)) {
      const entry = record(value);
      if (entry && typeof entry.fingerprint === "string" && typeof entry.trustedAt === "string")
        valid[key] = { fingerprint: entry.fingerprint, trustedAt: entry.trustedAt };
    }
    return { version: 1, projects: valid };
  } catch {
    // A missing or broken store trusts nothing.
    return { version: 1, projects: {} };
  }
}

function writeTrustStore(store: TrustStore, home?: string): void {
  const file = getTrustStorePath(home);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(store, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(temp, file);
}

export type ProjectTrust = {
  /** Held fields of the project's current settings; empty when there is nothing to trust. */
  held: HeldProjectSetting[];
  /** The user trusted these exact held fields. */
  trusted: boolean;
  /** There are held fields and the user has not trusted them yet. */
  needsDecision: boolean;
};

/**
 * Whether the "project" is the user's home folder, whose .colmena is the user's own settings: opening
 * Colmena (or VS Code) in the home folder is not opening someone else's project.
 */
export function isUserSettingsFolder(projectRoot: string, home?: string): boolean {
  const real = (target: string) => {
    try {
      return fs.realpathSync(path.resolve(target));
    } catch {
      return path.resolve(target);
    }
  };
  return real(getProjectConfigDir(projectRoot)) === real(getUserConfigDir(home));
}

export function getProjectTrust(
  projectRoot: string,
  project: DeepcodingSettings | null | undefined,
  home?: string
): ProjectTrust {
  if (isUserSettingsFolder(projectRoot, home)) return { held: [], trusted: true, needsDecision: false };
  const held = heldProjectSettings(project);
  // Nothing to ask about; the harmless fields apply either way.
  if (held.length === 0) return { held, trusted: false, needsDecision: false };
  const entry = readTrustStore(home).projects[projectTrustKey(projectRoot)];
  const trusted = entry?.fingerprint === projectTrustFingerprint(project);
  return { held, trusted, needsDecision: !trusted };
}

/** Trusts the project's current held fields. */
export function trustProject(projectRoot: string, project: DeepcodingSettings | null | undefined, home?: string): void {
  const store = readTrustStore(home);
  store.projects[projectTrustKey(projectRoot)] = {
    fingerprint: projectTrustFingerprint(project),
    trustedAt: new Date().toISOString(),
  };
  writeTrustStore(store, home);
}

export function untrustProject(projectRoot: string, home?: string): void {
  const store = readTrustStore(home);
  delete store.projects[projectTrustKey(projectRoot)];
  writeTrustStore(store, home);
}

/** The project settings to merge: all of them when trusted, otherwise only the harmless fields. */
export function projectSettingsUnderTrust(
  projectRoot: string,
  project: DeepcodingSettings | null | undefined,
  home?: string
): DeepcodingSettings | null {
  if (!project) return null;
  // The user's own settings file, already read as the user layer: not a second, project layer.
  if (isUserSettingsFolder(projectRoot, home)) return null;
  const trust = getProjectTrust(projectRoot, project, home);
  // The filter applies whenever the project is not trusted, even when no field was detected: a field
  // the detector misses must still not apply.
  return trust.trusted ? project : withoutHeldProjectSettings(project);
}

/**
 * Text safe to show in the trust question. Control, bidirectional and zero-width characters could
 * disguise what a command runs, and long runs of spaces could push its end out of sight, so the
 * former are replaced and the latter collapsed. Nothing is cut: the whole command is shown.
 */
export function printable(value: string): string {
  return value
    .replace(
      /[\u0000-\u001f\u007f-\u009f\u00ad\u180e\u2028\u2029\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\u3164\ufeff\u{e0000}-\u{e007f}]/gu,
      "?"
    )
    .replace(/\s{2,}/g, " ");
}

/**
 * Like printable, for text that keeps its lines (a multi-line command in a permission prompt): line
 * breaks and tabs stay, every other control, bidirectional or invisible character is replaced. A
 * terminal escape sequence in a command could otherwise redraw what the user is approving.
 */
export function printableKeepingLines(value: string): string {
  return value.replace(
    /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u180e\u2028\u2029\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\u3164\ufeff\u{e0000}-\u{e007f}]/gu,
    "?"
  );
}

/** One line per held setting, in the interface language, with control characters replaced. */
export function describeHeldSetting(item: HeldProjectSetting): string {
  return printable(describeHeldSettingRaw(item));
}

function describeHeldSettingRaw(item: HeldProjectSetting): string {
  switch (item.kind) {
    case "mcpCommand":
      return t("projectTrust.mcpCommand", { name: item.name, command: item.command });
    case "mcpRemote":
      return t("projectTrust.mcpRemote", { name: item.name, url: item.url });
    case "statusline":
      return t("projectTrust.statusline", { command: item.command });
    case "statuslineModule":
      return t("projectTrust.statuslineModule", { module: item.module });
    case "statuslineOther":
      return t("projectTrust.statuslineOther", { id: item.id });
    case "mcpOther":
      return t("projectTrust.mcpOther", { name: item.name });
    case "reportDir":
      return t("projectTrust.reportDir", { dir: item.dir });
    case "otherField":
      return t("projectTrust.otherField", { field: item.field });
    case "notify":
      return t("projectTrust.notify", { command: item.command });
    case "hook":
      return t("projectTrust.hook", {
        event: item.event,
        matcher: item.matcher ? ` (${item.matcher})` : "",
        command: item.command,
      });
    case "hookOther":
      return t("projectTrust.hookOther", { event: item.event });
    case "webSearchTool":
      return t("projectTrust.webSearchTool", { command: item.command });
    case "env":
      return t("projectTrust.env", { names: item.names.join(", ") });
    case "permissionsAllow":
      return t("projectTrust.permissionsAllow", { scopes: item.scopes.join(", ") });
    case "workingDirs":
      return t("projectTrust.workingDirs", { dirs: item.dirs.join(", ") });
    case "loosens":
      return t("projectTrust.loosens", { field: item.field, value: item.value });
  }
}
