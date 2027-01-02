/**
 * The settings the VS Code panel's settings page edits, described once: where each one lives in
 * settings.json, what values it takes and its default. The page only draws them; reading where a
 * value comes from and writing it are here, where they are tested.
 *
 * The layout follows Cline's and Roo Code's settings views (docs/investigacion/ajustes-vscode.md):
 * sections, and each change saved at once, as in Cline. Everything is written to the user's own
 * settings, never to a project's, which can end up in a repository. Permissions, the model, the
 * compaction threshold and connectors keep their own writers (permission-settings.ts,
 * writeModelConfigSelection, writeContextSettingsSelection, mcp/connector-catalog.ts).
 */
import { parsePrivacyProxy } from "./common/network-dispatcher";
import { DEFAULT_HISTORY_SETTINGS } from "./common/message-history";
import { DEFAULT_LANGUAGE } from "./common/i18n";
import { DEFAULT_QUALITY_GATE } from "./common/quality-gate";
import { DEFAULT_QUALITY_REPORT } from "./common/quality-report";
import { DEFAULT_SANDBOX } from "./common/sandbox";
import { DEFAULT_SUBAGENTS } from "./common/subagent";
import { DEFAULT_VERIFICATION_GATE } from "./common/verification-gate";
import {
  getProjectSettingsPath,
  getUserSettingsPath,
  readEditableSettings,
  writeSettingsFile,
  type DeepcodingSettings,
  type ResolvedDeepcodingSettings,
} from "./settings";

export type SettingsSection = "model" | "quality" | "sandbox" | "general" | "privacy";

export type SettingField = {
  id: string;
  section: SettingsSection;
  /** Where it lives in settings.json. */
  path: readonly string[];
  kind: "boolean" | "select" | "integer" | "decimal" | "text" | "lines";
  options?: readonly string[];
  min?: number;
  max?: number;
  /** Shown only on this system (sandbox.allowLocalhost is macOS only). */
  platform?: NodeJS.Platform;
  /** Values that lower a protection: the page warns when one is chosen. */
  risky?: readonly unknown[];
  /** A personal choice with no value to recommend, whatever the default. */
  noRecommendation?: boolean;
};

export const SETTING_FIELDS: readonly SettingField[] = [
  { id: "reviewModel", section: "model", path: ["subagents", "reviewModel"], kind: "text" },
  { id: "planModel", section: "model", path: ["subagents", "planModel"], kind: "text" },
  { id: "debugModel", section: "model", path: ["subagents", "debugModel"], kind: "text" },
  { id: "exploreModel", section: "model", path: ["subagents", "exploreModel"], kind: "text" },
  { id: "temperature", section: "model", path: ["temperature"], kind: "decimal", min: 0, max: 2 },

  { id: "qualityGate", section: "quality", path: ["qualityGate", "enabled"], kind: "boolean", risky: [false] },
  {
    id: "verificationGate",
    section: "quality",
    path: ["verificationGate", "enabled"],
    kind: "boolean",
    risky: [false],
  },
  { id: "requireTests", section: "quality", path: ["verificationGate", "requireTests"], kind: "boolean" },
  { id: "checkOnEdit", section: "quality", path: ["verificationGate", "checkOnEdit"], kind: "boolean" },
  { id: "qualityReport", section: "quality", path: ["qualityReport", "enabled"], kind: "boolean" },
  { id: "subagents", section: "quality", path: ["subagents", "enabled"], kind: "boolean" },
  { id: "autoReview", section: "quality", path: ["subagents", "autoReview", "enabled"], kind: "boolean" },
  {
    id: "autoReviewFiles",
    section: "quality",
    path: ["subagents", "autoReview", "minFiles"],
    kind: "integer",
    min: 1,
    max: 100,
  },
  {
    id: "autoReviewLines",
    section: "quality",
    path: ["subagents", "autoReview", "minLines"],
    kind: "integer",
    min: 1,
    max: 5000,
  },
  { id: "autoDebug", section: "quality", path: ["subagents", "autoDebug"], kind: "boolean" },
  { id: "autoPlan", section: "quality", path: ["subagents", "autoPlan"], kind: "boolean" },

  { id: "sandbox", section: "sandbox", path: ["sandbox", "enabled"], kind: "boolean", risky: [false] },
  {
    id: "allowLocalhost",
    section: "sandbox",
    path: ["sandbox", "allowLocalhost"],
    kind: "boolean",
    platform: "darwin",
    risky: [true],
  },
  { id: "allowWrite", section: "sandbox", path: ["sandbox", "allowWrite"], kind: "lines" },
  { id: "allowRead", section: "sandbox", path: ["sandbox", "allowRead"], kind: "lines" },
  { id: "privacy", section: "privacy", path: ["privacy", "enabled"], kind: "boolean", noRecommendation: true },
  { id: "privacyTerms", section: "privacy", path: ["privacy", "terms"], kind: "lines" },
  { id: "privacyProxy", section: "privacy", path: ["privacy", "proxy"], kind: "text", noRecommendation: true },

  { id: "language", section: "general", path: ["language"], kind: "select", options: ["es", "en"] },
  { id: "toolOutputPruning", section: "general", path: ["toolOutputPruning"], kind: "boolean" },
  { id: "deepseekSearch", section: "general", path: ["deepseekSearchApiEnabled"], kind: "boolean" },
  { id: "webSearchTool", section: "general", path: ["webSearchTool"], kind: "text" },
  { id: "notify", section: "general", path: ["notify"], kind: "text" },
  { id: "history", section: "general", path: ["history", "persistence"], kind: "select", options: ["saveAll", "none"] },
  { id: "debugLog", section: "general", path: ["debugLogEnabled"], kind: "boolean" },
];

/** Defaults of the settings that resolve to nothing when unset. */
const DEFAULTS: Record<string, unknown> = {
  subagents: DEFAULT_SUBAGENTS,
  qualityGate: DEFAULT_QUALITY_GATE,
  verificationGate: DEFAULT_VERIFICATION_GATE,
  qualityReport: DEFAULT_QUALITY_REPORT,
  sandbox: { ...DEFAULT_SANDBOX, allowLocalhost: false },
  language: DEFAULT_LANGUAGE,
  toolOutputPruning: true,
  history: DEFAULT_HISTORY_SETTINGS,
};

function getPath(value: unknown, keys: readonly string[]): unknown {
  let current = value;
  for (const key of keys) {
    if (!current || typeof current !== "object" || Array.isArray(current)) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

export type SettingValue = {
  id: string;
  value: unknown;
  source: "user" | "project" | "default";
  /**
   * The value Colmena recommends: its default, chosen from measurements (bench/results). Undefined
   * for settings with nothing to recommend, such as a script's path.
   */
  recommended?: unknown;
};

/**
 * The value that applies for each field and where it comes from. A value the project's file sets
 * wins over the user's, so the page says so instead of letting a change look ignored.
 */
export function readSettingValues(
  resolved: ResolvedDeepcodingSettings,
  projectRoot: string,
  platform: NodeJS.Platform = process.platform
): SettingValue[] {
  const read = (file: string): DeepcodingSettings => {
    try {
      return readEditableSettings(file);
    } catch {
      return {};
    }
  };
  const user = read(getUserSettingsPath());
  const project = read(getProjectSettingsPath(projectRoot));
  return SETTING_FIELDS.filter((field) => !field.platform || field.platform === platform).map((field) => {
    const value = getPath(resolved, field.path) ?? getPath(DEFAULTS, field.path) ?? null;
    // A project value that is not applied (a project the user has not trusted may not lower a
    // protection) does not count: the user's own value is the one in effect.
    const fromProject = getPath(project, field.path);
    const source =
      fromProject !== undefined && JSON.stringify(fromProject) === JSON.stringify(getPath(resolved, field.path))
        ? "project"
        : getPath(user, field.path) !== undefined
          ? "user"
          : "default";
    const recommended = getPath(DEFAULTS, field.path);
    const recommendable =
      !field.noRecommendation && recommended !== undefined && !(Array.isArray(recommended) && recommended.length === 0);
    return { id: field.id, value, source, ...(recommendable ? { recommended } : {}) };
  });
}

/** The value checked against the field; throws with a message for the user when it does not fit. */
export function validateSettingValue(field: SettingField, value: unknown): unknown {
  switch (field.kind) {
    case "boolean":
      if (typeof value !== "boolean") throw new Error(`${field.id} must be on or off.`);
      return value;
    case "select":
      if (typeof value !== "string" || !field.options?.includes(value)) throw new Error(`${field.id}: unknown value.`);
      return value;
    case "integer":
    case "decimal": {
      const number = typeof value === "string" ? Number(value.trim()) : value;
      if (
        typeof number !== "number" ||
        !Number.isFinite(number) ||
        (field.kind === "integer" && !Number.isInteger(number))
      )
        throw new Error(`${field.id} must be a ${field.kind === "integer" ? "whole " : ""}number.`);
      if ((field.min !== undefined && number < field.min) || (field.max !== undefined && number > field.max))
        throw new Error(`${field.id} must be between ${field.min} and ${field.max}.`);
      return number;
    }
    case "text": {
      if (typeof value !== "string") throw new Error(`${field.id} must be text.`);
      const text = value.trim();
      if (text.length > 1000 || /[\u0000-\u001f]/.test(text)) throw new Error(`${field.id}: invalid text.`);
      return text;
    }
    case "lines": {
      const lines = Array.isArray(value) ? value : typeof value === "string" ? value.split("\n") : null;
      if (!lines || lines.some((line) => typeof line !== "string")) throw new Error(`${field.id} must be a list.`);
      return lines.map((line: string) => line.trim()).filter(Boolean);
    }
  }
}

/**
 * Writes one field to the user's settings; `null` (or empty text) removes it, so the default applies
 * again. Objects left empty are removed too. Returns whether the file changed.
 */
export function writeUserSetting(
  id: string,
  value: unknown,
  settingsPath: string = getUserSettingsPath()
): { changed: boolean } {
  const field = SETTING_FIELDS.find((item) => item.id === id);
  if (!field) throw new Error(`Unknown setting: ${id}`);
  let next: unknown = value === null ? null : validateSettingValue(field, value);
  // A proxy address that cannot be used is refused here, before privacy mode would block on it.
  if (id === "privacyProxy" && typeof next === "string" && next) next = parsePrivacyProxy(next).url;
  // Empty text or an empty list means "not set": the default applies.
  if (next === "" || (Array.isArray(next) && next.length === 0)) next = null;
  const settings = readEditableSettings(settingsPath);
  const before = JSON.stringify(settings);
  const parents: Array<Record<string, unknown>> = [settings as Record<string, unknown>];
  for (const key of field.path.slice(0, -1)) {
    const parent = parents[parents.length - 1]!;
    const child = parent[key];
    if (!child || typeof child !== "object" || Array.isArray(child)) {
      if (next === null) return { changed: false };
      parent[key] = {};
    }
    parents.push(parent[key] as Record<string, unknown>);
  }
  const last = field.path[field.path.length - 1]!;
  const holder = parents[parents.length - 1]!;
  if (next === null) delete holder[last];
  else holder[last] = next;
  // Remove the objects the deletion left empty, innermost first.
  for (let index = parents.length - 1; index > 0; index -= 1) {
    if (Object.keys(parents[index]!).length > 0) break;
    delete parents[index - 1]![field.path[index - 1]!];
  }
  if (JSON.stringify(settings) === before) return { changed: false };
  writeSettingsFile(settingsPath, settings);
  return { changed: true };
}
