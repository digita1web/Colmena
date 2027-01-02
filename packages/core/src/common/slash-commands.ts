import type { SkillInfo } from "../session";
import { t, type MessageKey } from "./i18n";

export type SlashCommandKind =
  | "skill"
  | "skills"
  | "model"
  | "settings"
  | "experimental"
  | "permissions"
  | "plan"
  | "new"
  | "init"
  | "resume"
  | "fork"
  | "continue"
  | "compact"
  | "usage"
  | "context"
  | "copy"
  | "undo"
  | "mcp"
  | "connectors"
  | "raw"
  | "privacy"
  | "exit";

export type SlashCommandItem = {
  kind: SlashCommandKind;
  name: string;
  label: string;
  description: string;
  skill?: SkillInfo;
  args?: string[];
};

type BuiltinKind = Exclude<SlashCommandKind, "skill">;

/** Builds a built-in command whose description is translated when it is read. */
function command(kind: BuiltinKind, name: string, label: string, args?: string[]): SlashCommandItem {
  return {
    kind,
    name,
    label,
    ...(args ? { args } : {}),
    get description() {
      return t(`commands.${kind}`);
    },
  };
}

export const BUILTIN_SLASH_COMMANDS: SlashCommandItem[] = [
  command("skills", "skills", "/skills"),
  command("model", "model", "/model"),
  command("settings", "ajustes", "/ajustes"),
  command("experimental", "experimental", "/experimental"),
  command("permissions", "permissions", "/permissions"),
  command("plan", "plan", "/plan"),
  command("new", "new", "/new"),
  command("init", "init", "/init"),
  command("resume", "resume", "/resume"),
  command("fork", "fork", "/fork"),
  command("continue", "continue", "/continue"),
  command("compact", "compact", "/compact"),
  command("usage", "consumo", "/consumo"),
  command("context", "contexto", "/contexto"),
  command("copy", "copy", "/copy"),
  command("undo", "undo", "/undo"),
  command("mcp", "mcp", "/mcp"),
  command("connectors", "conectores", "/conectores"),
  command("raw", "raw", "/raw", ["lite", "normal", "raw-scrollback"]),
  command("privacy", "privacidad", "/privacidad"),
  command("exit", "exit", "/exit"),
];

/**
 * What a menu shows for a skill. The skills Colmena bundles get a short description in the interface
 * language; their SKILL.md description stays in English, since the model reads it to pick a skill.
 * Other skills show the description their authors wrote.
 */
export function skillDisplayDescription(skill: Pick<SkillInfo, "name" | "path" | "description">): string {
  if (typeof skill.path === "string" && skill.path.startsWith("bundled:")) {
    const key = `bundledSkills.${skill.name.replace(/-/g, "_")}` as MessageKey;
    const translated = t(key);
    if (translated !== key) return translated;
  }
  return skill.description;
}

export function buildSlashCommands(skills: SkillInfo[]): SlashCommandItem[] {
  const skillItems: SlashCommandItem[] = skills.map((skill) => ({
    kind: "skill",
    name: skill.name,
    label: `/${skill.name}`,
    description: skillDisplayDescription(skill) || t("commands.noDescription"),
    skill,
  }));
  return [...skillItems, ...BUILTIN_SLASH_COMMANDS];
}

export function filterSlashCommands(items: SlashCommandItem[], token: string): SlashCommandItem[] {
  if (!token.startsWith("/")) {
    return [];
  }
  const query = token.slice(1).toLowerCase();
  if (!query) {
    return items;
  }
  const prefixMatches: SlashCommandItem[] = [];
  const otherMatches: SlashCommandItem[] = [];
  for (const item of items) {
    const name = item.name.toLowerCase();
    if (name.startsWith(query)) {
      prefixMatches.push(item);
    } else if (name.includes(query)) {
      otherMatches.push(item);
    }
  }
  return [...prefixMatches, ...otherMatches];
}

export function findExactSlashCommand(items: SlashCommandItem[], token: string): SlashCommandItem | null {
  if (!token.startsWith("/")) {
    return null;
  }
  const query = token.slice(1);
  const matches = items.filter((item) => item.name === query);
  return matches.find((item) => item.kind !== "skill") ?? matches[0] ?? null;
}

export type SlashSubmission =
  | { kind: "command"; item: SlashCommandItem }
  | { kind: "plan"; item: SlashCommandItem; text: string }
  | { kind: "raw"; item: SlashCommandItem; mode: string }
  | { kind: "argument-error"; item: SlashCommandItem; argument: string };

/**
 * Classify a submitted slash input without touching UI state. A command alone
 * runs as before; `/plan <text>` is a one-shot plan-mode prompt; `/raw <mode>`
 * selects that mode and reports an unknown mode. Other commands keep their
 * existing behavior and ignore trailing text.
 */
export function resolveSlashSubmission(items: SlashCommandItem[], text: string): SlashSubmission | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("/")) {
    return null;
  }
  const match = /^(\S+)([\s\S]*)$/.exec(trimmed);
  if (!match) {
    return null;
  }
  const item = findExactSlashCommand(items, match[1]);
  if (!item) {
    return null;
  }
  const rest = match[2].trim();
  if (!rest) {
    return { kind: "command", item };
  }
  if (item.kind === "plan") {
    return { kind: "plan", item, text: rest };
  }
  if (item.kind === "raw") {
    if (item.args?.includes(rest)) {
      return { kind: "raw", item, mode: rest };
    }
    return { kind: "argument-error", item, argument: rest };
  }
  // Other commands keep their existing behavior and ignore trailing text.
  return { kind: "command", item };
}

export function formatSlashCommandDescription(description: string): string {
  return (description || t("commands.noDescription")).trim().replace(/\s+/g, " ");
}

export function formatSlashCommandLabel(item: SlashCommandItem): string {
  return item.kind === "skill" && item.skill?.isLoaded ? `${item.label} ✓` : item.label;
}

export function getSlashToken(text: string): string | null {
  return text.startsWith("/") ? text : null;
}
