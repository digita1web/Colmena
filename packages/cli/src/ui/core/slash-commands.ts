export * from "colmena-core/common/slash-commands";

import type { SlashCommandKind } from "colmena-core/common/slash-commands";

export function isBusyCommandAllowed(kind: SlashCommandKind): boolean {
  return [
    "copy",
    "model",
    "settings",
    "experimental",
    "permissions",
    "raw",
    "skills",
    "mcp",
    "undo",
    "usage",
    "context",
    "privacy",
    "exit",
  ].includes(kind);
}
