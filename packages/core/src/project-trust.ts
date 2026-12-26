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
import { getUserConfigDir } from "./common/paths";
import { t } from "./common/i18n";
import type { DeepcodingSettings } from "./settings";

/** Environment variables a project may set before it is trusted: they only choose Colmena settings. */
export const UNTRUSTED_PROJECT_ENV_KEYS: ReadonlySet<string> = new Set([
  "MODEL",
  "THINKING_ENABLED",
  "REASONING_EFFORT",
  "TEMPERATURE",
  "MULTIMODAL",
  "DEBUG_LOG_ENABLED",
  "TELEMETRY_ENABLED",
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
const BLOCKED_ENV_PREFIXES = ["LD_", "DYLD_", "GIT_", "NPM_CONFIG_"];

export function isBlockedProjectEnv(name: string): boolean {
  const upper = name.toUpperCase();
  return BLOCKED_ENV_NAMES.has(upper) || BLOCKED_ENV_PREFIXES.some((prefix) => upper.startsWith(prefix));
}

/** A held field, described for the trust question. */
export type HeldProjectSetting =
  | { kind: "mcpCommand"; name: string; command: string }
  | { kind: "mcpRemote"; name: string; url: string }
  | { kind: "statusline"; command: string }
  | { kind: "statuslineModule"; module: string }
  | { kind: "notify"; command: string }
  | { kind: "webSearchTool"; command: string }
  | { kind: "env"; names: string[] }
  | { kind: "permissionsAllow"; scopes: string[] }
  | { kind: "workingDirs"; dirs: string[] };

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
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

/** The fields of a project's settings that wait for trust, in a stable order. */
export function heldProjectSettings(project: DeepcodingSettings | null | undefined): HeldProjectSetting[] {
  if (!project) return [];
  const held: HeldProjectSetting[] = [];
  const servers = record(project.mcpServers) ?? {};
  for (const name of Object.keys(servers).sort()) {
    const server = record(servers[name]);
    if (!server) continue;
    const command = text(server.command);
    if (command) {
      const args = stringList(server.args);
      held.push({ kind: "mcpCommand", name, command: [command, ...args].join(" ") });
    } else if (text(server.url)) {
      held.push({ kind: "mcpRemote", name, url: text(server.url) });
    }
  }
  const providers = Array.isArray(record(project.statusline)?.providers)
    ? (record(project.statusline)!.providers as unknown[])
    : [];
  for (const provider of providers) {
    const entry = record(provider);
    if (!entry) continue;
    if (text(entry.command)) held.push({ kind: "statusline", command: text(entry.command) });
    else if (text(entry.module)) held.push({ kind: "statuslineModule", module: text(entry.module) });
  }
  if (text(project.notify)) held.push({ kind: "notify", command: text(project.notify) });
  if (text(project.webSearchTool)) held.push({ kind: "webSearchTool", command: text(project.webSearchTool) });
  const envNames = heldEnvNames(project.env);
  if (envNames.length > 0) held.push({ kind: "env", names: envNames });
  const permissions = record(project.permissions);
  const allow = stringList(permissions?.allow);
  if (allow.length > 0) held.push({ kind: "permissionsAllow", scopes: allow });
  const dirs = stringList(permissions?.addWorkingDirs);
  if (dirs.length > 0) held.push({ kind: "workingDirs", dirs });
  return held;
}

/**
 * The project's settings without the held fields: what applies before the user trusts it. Keys that
 * are never taken from a project are left for `resolveSettingsSources` to drop.
 */
export function withoutHeldProjectSettings(project: DeepcodingSettings): DeepcodingSettings {
  const safe: DeepcodingSettings = { ...project };
  delete safe.mcpServers;
  delete safe.statusline;
  delete safe.notify;
  delete safe.webSearchTool;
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

/** Fingerprint of the held fields: trust given to one version does not carry over to another. */
export function projectTrustFingerprint(project: DeepcodingSettings | null | undefined): string {
  const held = heldProjectSettings(project);
  // The full held values, not just their summaries: a changed argument or header changes the fingerprint.
  const raw = project
    ? {
        mcpServers: project.mcpServers ?? null,
        statusline: record(project.statusline)?.providers ?? null,
        notify: project.notify ?? null,
        webSearchTool: project.webSearchTool ?? null,
        env: Object.fromEntries(
          Object.entries(record(project.env) ?? {}).filter(([name]) => heldEnvNames(project.env).includes(name))
        ),
        allow: record(project.permissions)?.allow ?? null,
        addWorkingDirs: record(project.permissions)?.addWorkingDirs ?? null,
      }
    : null;
  return crypto.createHash("sha256").update(JSON.stringify({ held, raw })).digest("hex");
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

export function getProjectTrust(
  projectRoot: string,
  project: DeepcodingSettings | null | undefined,
  home?: string
): ProjectTrust {
  const held = heldProjectSettings(project);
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
  const trust = getProjectTrust(projectRoot, project, home);
  return trust.held.length === 0 || trust.trusted ? project : withoutHeldProjectSettings(project);
}

/** Text safe to show in a terminal: control characters could disguise what a command runs. */
function printable(value: string, max = 240): string {
  const clean = value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, "?");
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

/** One line per held setting, in the interface language, with control characters replaced. */
export function describeHeldSetting(item: HeldProjectSetting): string {
  return printable(describeHeldSettingRaw(item), 400);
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
    case "notify":
      return t("projectTrust.notify", { command: item.command });
    case "webSearchTool":
      return t("projectTrust.webSearchTool", { command: item.command });
    case "env":
      return t("projectTrust.env", { names: item.names.join(", ") });
    case "permissionsAllow":
      return t("projectTrust.permissionsAllow", { scopes: item.scopes.join(", ") });
    case "workingDirs":
      return t("projectTrust.workingDirs", { dirs: item.dirs.join(", ") });
  }
}
