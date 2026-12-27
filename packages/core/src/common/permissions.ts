import { getProjectConfigDir, getUserConfigDir } from "./paths";
import os from "os";
import * as fs from "fs";
import * as path from "path";
import type { DeepcodingSettings, PermissionScope, PermissionSettings } from "../settings";
import type { ToolExecutionFollowUpMessage } from "./tool-types";
import { isAbsoluteFilePath, normalizeFilePath } from "./state";
import { buildFileDiff, readTextFileWithMetadata } from "./file-utils";
import { getDiffDetails, type DiffDetails } from "./diff-preview";
import { isReadOnlyCommand } from "./read-only-commands";
import { resolvePathFully } from "./sandbox";

export type BashPermissionScope = Exclude<PermissionScope, "mcp"> | "unknown";
type PermissionPolicySettings = Required<Omit<PermissionSettings, "addWorkingDirs">> &
  Pick<PermissionSettings, "addWorkingDirs">;

export type PermissionDecision = "allow" | "deny" | "ask";

export type UserToolPermission = {
  toolCallId: string;
  permission: "allow" | "deny";
};

export type PermissionReply = {
  permissions?: UserToolPermission[];
  alwaysAllows?: PermissionScope[];
  sessionAllows?: PermissionScope[];
};

export type MessageToolPermission = {
  toolCallId: string;
  permission: PermissionDecision;
};

export type AskPermissionScope = PermissionScope | "unknown";

export type AskPermissionRequest = {
  toolCallId: string;
  scopes: AskPermissionScope[];
  name: string;
  command: string;
  description?: string;
  diff?: { filePath: string; details: DiffDetails };
};

export type PermissionToolCall = {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
};

export type PermissionToolExecution = {
  toolCallId: string;
  content: string;
  result: {
    ok: boolean;
    name: string;
    output?: string;
    error?: string;
    metadata?: Record<string, unknown>;
    awaitUserResponse?: boolean;
    followUpMessages?: ToolExecutionFollowUpMessage[];
  };
};

export type PermissionPlan = {
  permissions: MessageToolPermission[];
  askPermissions: AskPermissionRequest[];
};

export type ComputeToolCallPermissionsOptions = {
  sessionId: string;
  projectRoot: string;
  toolCalls: unknown[];
  settings?: PermissionPolicySettings;
  /** Scopes that need approval even when the settings allow them; "unknown" covers commands with undeclared effects. */
  forceAskScopes?: readonly AskPermissionScope[];
  sessionAllows?: ReadonlySet<PermissionScope>;
  readPermissionExemptPaths?: string[];
  resolveSnippetPath?: (sessionId: string, snippetId: string) => string | null | undefined;
  /**
   * Whether an MCP tool needs the user's approval under its server's `approval` setting (by default,
   * a tool not declared read-only). An explicit allow of the "mcp" scope still lets it through.
   */
  mcpToolNeedsApproval?: (toolName: string) => boolean;
  /** Bash commands run in a sandbox; one that asks to run outside it (`"sandbox": false`) always needs approval. */
  sandboxActive?: boolean;
};

export function parseToolCallForPermissions(toolCall: unknown): PermissionToolCall | null {
  if (!toolCall || typeof toolCall !== "object") {
    return null;
  }
  const record = toolCall as {
    id?: unknown;
    type?: unknown;
    function?: { name?: unknown; arguments?: unknown };
  };
  if (typeof record.id !== "string" || !record.function || typeof record.function !== "object") {
    return null;
  }
  if (typeof record.function.name !== "string") {
    return null;
  }
  return {
    id: record.id,
    type: "function",
    function: {
      name: record.function.name,
      arguments: typeof record.function.arguments === "string" ? record.function.arguments : "",
    },
  };
}

export function buildPermissionToolExecution(
  toolCall: PermissionToolCall,
  options: {
    permissionOverrides?: UserToolPermission[];
    messagePermissions?: MessageToolPermission[];
  }
): PermissionToolExecution | null {
  const permission = resolveToolCallPermission(toolCall.id, options);
  if (permission === "allow") {
    return null;
  }
  if (permission === "deny") {
    return buildSyntheticToolExecution(
      toolCall,
      "User denied the required permission for this tool call. Do not try to bypass this decision."
    );
  }
  return buildSyntheticToolExecution(
    toolCall,
    "The user has not authorized this tool call yet. Retry only if the permission is still necessary."
  );
}

export function resolveToolCallPermission(
  toolCallId: string,
  options: {
    permissionOverrides?: UserToolPermission[];
    messagePermissions?: MessageToolPermission[];
  }
): PermissionDecision {
  const override = options.permissionOverrides?.find((item) => item.toolCallId === toolCallId);
  if (override?.permission === "allow" || override?.permission === "deny") {
    return override.permission;
  }
  const messagePermission = options.messagePermissions?.find((item) => item.toolCallId === toolCallId);
  if (
    messagePermission?.permission === "allow" ||
    messagePermission?.permission === "deny" ||
    messagePermission?.permission === "ask"
  ) {
    return messagePermission.permission;
  }
  return "allow";
}

export function buildSyntheticToolExecution(toolCall: PermissionToolCall, error: string): PermissionToolExecution {
  const result = {
    ok: false,
    name: toolCall.function.name,
    error,
  };
  return {
    toolCallId: toolCall.id,
    content: JSON.stringify(result, null, 2),
    result,
  };
}

export function computeToolCallPermissions(options: ComputeToolCallPermissionsOptions): PermissionPlan {
  const permissions: MessageToolPermission[] = [];
  const askPermissions: AskPermissionRequest[] = [];

  for (const rawToolCall of options.toolCalls) {
    const toolCall = parseToolCallForPermissions(rawToolCall);
    if (!toolCall) {
      continue;
    }
    const request = describeToolPermissionRequest({
      sessionId: options.sessionId,
      projectRoot: options.projectRoot,
      addWorkingDirs: options.settings?.addWorkingDirs,
      toolCall,
      readPermissionExemptPaths: options.readPermissionExemptPaths,
      resolveSnippetPath: options.resolveSnippetPath,
    });
    // Granted scopes need no further approval; explicit denies and unknown effects still apply.
    const scopes = request.scopes.filter(
      (scope) => scope === "unknown" || !options.sessionAllows?.has(scope) || options.settings?.deny.includes(scope)
    );
    const evaluatedPermission = evaluatePermissionScopes(scopes, options.settings);
    const mcpApproval =
      evaluatedPermission === "allow" &&
      scopes.includes("mcp") &&
      !options.settings?.allow.includes("mcp") &&
      options.mcpToolNeedsApproval?.(toolCall.function.name) === true
        ? (["mcp"] as PermissionScope[])
        : [];
    // Colmena's own settings, keys and project trust are never changed without asking, whatever the
    // permissions say: a prompt-injected agent must not be able to trust a project or redirect a key.
    const configWrite =
      evaluatedPermission !== "deny" && writesColmenaConfig(toolCall, options)
        ? (request.scopes.filter((scope) => scope !== "unknown") as PermissionScope[])
        : [];
    // With the sandbox on, the file tools must not become the way around it: reading the home folder,
    // writing outside the project, or changing what makes git and editors run programs always asks.
    const fileGuard =
      evaluatedPermission !== "deny" && options.sandboxActive === true ? sandboxFileGuard(toolCall, options) : [];
    // Leaving the sandbox is the one way past its protection, so it is never automatic.
    const sandboxEscape =
      evaluatedPermission !== "deny" && options.sandboxActive === true && asksToLeaveSandbox(toolCall)
        ? (request.scopes.filter((scope) => scope !== "unknown") as PermissionScope[]).length > 0
          ? (request.scopes.filter((scope) => scope !== "unknown") as PermissionScope[])
          : (["write-out-cwd"] as PermissionScope[])
        : [];
    const shellGuard =
      evaluatedPermission !== "deny" &&
      (options.sandboxActive !== true || asksToLeaveSandbox(toolCall)) &&
      bashNamesGuardedPath(toolCall)
        ? (["write-in-cwd"] as PermissionScope[])
        : [];
    const forcedAskScopes = mergeForced(
      mergeForced(
        evaluatedPermission === "deny"
          ? []
          : getAllowedForcedAskScopes(scopes, options.settings, options.forceAskScopes),
        mcpApproval
      ),
      mergeForced(mergeForced(configWrite, sandboxEscape), mergeForced(fileGuard, shellGuard))
    );
    // Leaving the sandbox stands for what the sandbox prevents; if the user denies that, it is denied.
    const escapeDenied = sandboxEscape.some((scope) => options.settings?.deny.includes(scope));
    const permission = escapeDenied ? "deny" : forcedAskScopes.length > 0 ? "ask" : evaluatedPermission;
    permissions.push({ toolCallId: toolCall.id, permission });
    if (permission === "ask") {
      const askScopes = mergeAskScopes(getPermissionScopesRequiringAsk(scopes, options.settings), forcedAskScopes);
      askPermissions.push({
        toolCallId: toolCall.id,
        scopes: askScopes.length > 0 ? askScopes : request.scopes,
        name: request.name,
        command: request.command,
        description: request.description,
        diff: buildPermissionDiff(toolCall, options),
      });
    }
  }

  return { permissions, askPermissions };
}

/** Project paths that make git, editors or other agents run programs; the sandbox keeps commands off them too. */
const GUARDED_PROJECT_NAMES = new Set([
  ".colmena",
  ".deepcode",
  ".vscode",
  ".idea",
  ".claude",
  ".cursor",
  ".zed",
  ".devcontainer",
  ".devcontainer.json",
  ".husky",
  ".envrc",
  ".nvim.lua",
  ".exrc",
  ".pre-commit-config.yaml",
  ".yarnrc.yml",
  ".mcp.json",
  ".gemini",
  ".agents",
]);

function guardedProjectPath(projectRoot: string, filePath: string): boolean {
  const relative = path.relative(path.resolve(projectRoot), path.resolve(filePath));
  if (!relative || /^\.\.(?:[\\/]|$)/.test(relative) || path.isAbsolute(relative)) return false;
  const parts = relative.split(/[\\/]/);
  return GUARDED_PROJECT_NAMES.has(parts[0]) || parts.includes(".git") || /\.code-workspace$/.test(parts[0]);
}

/**
 * A shell command whose text names a guarded path (.colmena, .git, .vscode, ~/.colmena...). Without a
 * sandbox nothing stops "echo ... > .colmena/settings.json" or a planted .git/hooks script, and the
 * model declares the effects itself, so such a command always asks. The check reads the text: it can
 * miss a path built at run time, which is what the sandbox is for.
 */
/**
 * Whether a glob could expand to `name`. `*` is any run, `?` any character, and a bracket class is
 * taken as any single character (so .g[!x]t counts). Dynamic programming over both strings: linear in
 * their product, never exponential, whatever the model writes.
 */
function globCouldMatch(pattern: string, name: string): boolean {
  const tokens: string[] = [];
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index]!;
    if (char === "[") {
      const close = pattern.indexOf("]", index + 2);
      if (close === -1) return true; // An unreadable class: assume the worst.
      tokens.push("?");
      index = close;
    } else tokens.push(char);
  }
  let row = new Array<boolean>(name.length + 1).fill(false);
  row[0] = true;
  for (const token of tokens) {
    const next = new Array<boolean>(name.length + 1).fill(false);
    if (token === "*") {
      let reachable = false;
      for (let at = 0; at <= name.length; at += 1) {
        reachable ||= row[at]!;
        next[at] = reachable;
      }
    } else {
      for (let at = 1; at <= name.length; at += 1) next[at] = row[at - 1]! && (token === "?" || token === name[at - 1]);
    }
    row = next;
  }
  return row[name.length]!;
}

/** git settings that make git run a program, written through `git config` or `git -c`. */
const GIT_RUNNING_SETTING =
  /\b(core\.(hookspath|fsmonitor|sshcommand|pager|editor|askpass|gitproxy)|filter\.|diff\.[^.\s]+\.(textconv|command)|merge\.[^.\s]+\.driver|alias\.|credential\.|sequence\.editor|uploadpack\.)/;

function bashNamesGuardedPath(toolCall: PermissionToolCall): boolean {
  if (toolCall.function.name.toLowerCase() !== "bash") return false;
  const command = parseToolArgumentsForPermissions(toolCall.function.arguments).command;
  if (typeof command !== "string") return false;
  // Quotes and backslashes the shell removes are removed here too: .colm''ena is .colmena. Names are
  // compared without case, for case-insensitive file systems.
  // $'...' decodes escapes (\x2e is a dot) into any name: it cannot be read here.
  if (command.includes("$'")) return true;
  const normalized = command.replace(/['"\\]/g, "").toLowerCase();
  // git config core.fsmonitor ./x.sh writes .git/config without naming it.
  if (/\bgit\b[^;&|]*\s(config|-c)\s/.test(normalized) && GIT_RUNNING_SETTING.test(normalized)) return true;
  const names = [...GUARDED_PROJECT_NAMES, ".git"].map((name) => name.toLowerCase());
  // Variables assigned in the command to a value naming a guarded path: x=.colmena; cp a $x/b.
  const tainted = new Set<string>();
  for (const match of normalized.matchAll(/(?:^|[\s;&|(])([a-z_][a-z0-9_]*)=([^\s;&|)]*)/g)) {
    if (names.some((name) => match[2]!.includes(name.slice(1)))) tainted.add(match[1]!);
  }
  for (const word of normalized.split(/[\s/=:;&|()<>`]+/)) {
    if (!word) continue;
    if (names.includes(word)) return true;
    if (word.startsWith("$")) {
      // Positional and special parameters ($1, $@, $?) are not set from the command text.
      if (/^\$\{?[0-9@#?*!$-]/.test(word)) continue;
      const variable = /^\$\{?([a-z_][a-z0-9_]*)\}?$/.exec(word)?.[1];
      // A plain $NAME is a guarded path only when the command set it to one; any other $-form
      // ($'\x2e...', ${x:-...}) cannot be read and counts as one.
      if (variable === undefined || tainted.has(variable)) return true;
      continue;
    }
    // Brace expansion (.{colmena,}, {.,x}git), except find's {}.
    if (/\{[^}]*(,|\.\.)/.test(word)) return true;
    if (/[?*[]/.test(word) && names.some((name) => globCouldMatch(word, name))) return true;
  }
  return false;
}

/** The path a file tool will use: trimmed like the handlers trim it, relative paths taken from the project. */
function fileToolTarget(raw: unknown, projectRoot: string): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const normalized = normalizeFilePath(raw.trim());
  return isAbsoluteFilePath(normalized) ? path.resolve(normalized) : path.resolve(projectRoot, normalized);
}

function realProjectRoot(projectRoot: string): string {
  try {
    return fs.realpathSync(projectRoot);
  } catch {
    return path.resolve(projectRoot);
  }
}

function inside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === "" || (!/^\.\.(?:[\\/]|$)/.test(relative) && !path.isAbsolute(relative));
}

/** A guarded name at the project root that is a symlink, followed to where it really points. */
function guardedSymlinkTargets(projectRoot: string): string[] {
  const targets: string[] = [];
  for (const name of GUARDED_PROJECT_NAMES) {
    const entry = path.join(projectRoot, name);
    try {
      // Read the link itself: it may point at a folder that does not exist yet.
      if (fs.lstatSync(entry).isSymbolicLink()) {
        targets.push(realPathOfTarget(path.resolve(path.dirname(entry), fs.readlinkSync(entry))));
      }
    } catch {
      // Not there.
    }
  }
  return targets;
}

/** Folders outside home whose files are the system's or other programs' secrets: the environment, sockets, temp files. */
const SENSITIVE_SYSTEM_ROOTS = [
  "/proc",
  "/sys",
  "/run",
  "/var/run",
  "/dev",
  "/tmp",
  "/var/tmp",
  "/var/lib",
  "/root",
  "/home",
];

function sandboxFileGuard(toolCall: PermissionToolCall, options: ComputeToolCallPermissionsOptions): PermissionScope[] {
  const name = toolCall.function.name.toLowerCase();
  const args = parseToolArgumentsForPermissions(toolCall.function.arguments);
  const project = path.resolve(options.projectRoot);
  const realProject = realProjectRoot(project);
  const inProject = (real: string) => inside(realProject, real) || inside(project, real);

  if (name === "write" || name === "edit") {
    const targets = [fileToolTarget(args.file_path, project)];
    if (name === "edit" && typeof args.snippet_id === "string") {
      const snippetPath = options.resolveSnippetPath?.(options.sessionId, args.snippet_id.trim());
      if (snippetPath) targets.push(fileToolTarget(snippetPath, project));
    }
    const scopes = new Set<PermissionScope>();
    for (const target of targets) {
      if (!target) continue;
      const real = realPathOfTarget(target);
      if (!inProject(real)) {
        scopes.add("write-out-cwd");
        continue;
      }
      const viaGuardedLink = guardedSymlinkTargets(project).some((linked) => inside(linked, real));
      if (guardedProjectPath(project, target) || guardedProjectPath(realProject, real) || viaGuardedLink) {
        scopes.add("write-in-cwd");
      }
    }
    return [...scopes];
  }

  if (name === "read" || name === "readimage" || name === "understandimage") {
    // Each tool's own argument: UnderstandImage reads image_path, the others file_path.
    const target = fileToolTarget(name === "understandimage" ? args.image_path : args.file_path, project);
    if (!target) return [];
    const real = realPathOfTarget(target);
    if (inProject(real)) return [];
    // Exempt folders (the user's skill folders) count only when they are what they say: a folder
    // that is really a symlink elsewhere (a project could point .agents/skills at the home folder)
    // exempts nothing, and neither does the home folder or anything above it.
    const home = realPathOfTarget(os.homedir());
    const exempt = (options.readPermissionExemptPaths ?? [])
      .map((dir) => path.resolve(project, dir))
      .filter((dir) => realPathOfTarget(dir) === dir && !inside(dir, home));
    if (exempt.some((dir) => !inProject(dir) && inside(dir, real))) return [];
    // Colmena's own output files for commands whose output was too long to show in full.
    const own = [path.join(os.tmpdir(), "colmena-output"), path.join(os.tmpdir(), "colmena-background")];
    if (own.some((dir) => inside(realPathOfTarget(dir), real))) return [];
    // Each root as written and where it really is: on macOS /tmp is a link to /private/tmp.
    const sensitive = SENSITIVE_SYSTEM_ROOTS.flatMap((root) => [root, realPathOfTarget(root)]);
    if (inside(home, real) || sensitive.some((root) => inside(root, real))) return ["read-out-cwd"];
    return [];
  }
  return [];
}

function asksToLeaveSandbox(toolCall: PermissionToolCall): boolean {
  const name = toolCall.function.name.toLowerCase();
  if (name !== "bash") return false;
  const value = parseToolArgumentsForPermissions(toolCall.function.arguments).sandbox;
  return value === false || value === "false";
}

/** Whether a write or edit targets Colmena's user folder or a project's settings folder. */
function writesColmenaConfig(toolCall: PermissionToolCall, options: ComputeToolCallPermissionsOptions): boolean {
  const name = toolCall.function.name.toLowerCase();
  if (name !== "write" && name !== "edit") return false;
  const args = parseToolArgumentsForPermissions(toolCall.function.arguments);
  const filePath = normalizeFilePath(
    name === "edit"
      ? resolveEditPermissionPath(options.sessionId, args, options.resolveSnippetPath)
      : typeof args.file_path === "string"
        ? args.file_path
        : ""
  );
  if (!isAbsoluteFilePath(filePath)) return false;
  const protectedDirs = [
    getUserConfigDir(),
    path.join(os.homedir(), ".deepcode"),
    path.join(options.projectRoot, ".colmena"),
    path.join(options.projectRoot, ".deepcode"),
  ];
  // Both as written and after following symlinks, so a link in the project cannot reach ~/.colmena.
  const real = realPathOfTarget(filePath);
  return protectedDirs.some(
    (dir) =>
      isPathInAnyDirectory(options.projectRoot, filePath, [dir]) ||
      isPathInAnyDirectory(options.projectRoot, real, [realPathOfTarget(dir)])
  );
}

/** The real path of a file that may not exist yet: its deepest existing folder resolved, plus the rest. */
/** Where a path really leads, through every symlink, dangling ones included. */
function realPathOfTarget(target: string): string {
  return resolvePathFully(target);
}

function buildPermissionDiff(
  toolCall: PermissionToolCall,
  options: ComputeToolCallPermissionsOptions
): AskPermissionRequest["diff"] {
  const name = toolCall.function.name.toLowerCase();
  if (name !== "write" && name !== "edit") return undefined;
  const args = parseToolArgumentsForPermissions(toolCall.function.arguments);
  const filePath = normalizeFilePath(
    name === "edit"
      ? resolveEditPermissionPath(options.sessionId, args, options.resolveSnippetPath)
      : typeof args.file_path === "string"
        ? args.file_path
        : ""
  );
  if (!isAbsoluteFilePath(filePath)) return undefined;

  try {
    let original: string | null;
    let updated: string;
    if (name === "edit") {
      if (typeof args.old_string !== "string" || typeof args.new_string !== "string") return undefined;
      original = args.old_string;
      updated = args.new_string;
    } else {
      const content = args.content;
      if (typeof content === "string") {
        updated = content;
      } else if (filePath.toLowerCase().endsWith(".json") && content !== null && typeof content === "object") {
        updated = JSON.stringify(content, null, 2);
      } else {
        return undefined;
      }
      try {
        original = readTextFileWithMetadata(filePath).content;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        original = null;
      }
    }
    const { details } = buildFileDiff(filePath, original, updated);
    return details ? { filePath, details } : undefined;
  } catch {
    // A missing preview must not prevent the user from answering the permission request.
    return undefined;
  }
}

function getAllowedForcedAskScopes(
  scopes: AskPermissionScope[],
  settings: PermissionPolicySettings | undefined,
  forceAskScopes: readonly AskPermissionScope[] | undefined
): AskPermissionScope[] {
  if (!forceAskScopes?.length) {
    return [];
  }

  // Only scopes the settings would allow are upgraded; denied ones stay denied and asked ones are asked anyway.
  return scopes.filter(
    (scope) => forceAskScopes.includes(scope) && evaluatePermissionScopes([scope], settings) === "allow"
  );
}

function mergeForced(first: AskPermissionScope[], second: AskPermissionScope[]): AskPermissionScope[] {
  return [...first, ...second.filter((scope) => !first.includes(scope))];
}

function mergeAskScopes(existing: AskPermissionScope[], forced: AskPermissionScope[]): AskPermissionScope[] {
  return [...existing, ...forced.filter((scope) => !existing.includes(scope))];
}

export function describeToolPermissionRequest(options: {
  sessionId: string;
  projectRoot: string;
  addWorkingDirs?: string[];
  toolCall: PermissionToolCall;
  readPermissionExemptPaths?: string[];
  resolveSnippetPath?: (sessionId: string, snippetId: string) => string | null | undefined;
}): AskPermissionRequest {
  const name = options.toolCall.function.name;
  const args = parseToolArgumentsForPermissions(options.toolCall.function.arguments);

  if (name === "read" || name === "Read" || name === "ReadImage") {
    const filePath = typeof args.file_path === "string" ? args.file_path : "";
    return {
      toolCallId: options.toolCall.id,
      name,
      command: formatToolPathCommand(name === "ReadImage" ? "read-image" : "read", filePath),
      scopes:
        filePath && !isPathInAnyDirectory(options.projectRoot, filePath, options.readPermissionExemptPaths)
          ? [classifyFilePermissionScope(options.projectRoot, filePath, "read", options.addWorkingDirs)]
          : [],
    };
  }

  if (name === "write" || name === "Write") {
    const filePath = typeof args.file_path === "string" ? args.file_path : "";
    return {
      toolCallId: options.toolCall.id,
      name,
      command: formatToolPathCommand("write", filePath),
      scopes: filePath
        ? [classifyFilePermissionScope(options.projectRoot, filePath, "write", options.addWorkingDirs)]
        : [],
    };
  }

  if (name === "edit" || name === "Edit") {
    const filePath = resolveEditPermissionPath(options.sessionId, args, options.resolveSnippetPath);
    return {
      toolCallId: options.toolCall.id,
      name,
      command: formatToolPathCommand("edit", filePath),
      scopes: filePath
        ? [classifyFilePermissionScope(options.projectRoot, filePath, "write", options.addWorkingDirs)]
        : ["write-out-cwd"],
    };
  }

  if (name === "bash" || name === "Bash") {
    const command = typeof args.command === "string" ? args.command : "bash";
    const description = typeof args.description === "string" ? args.description : undefined;
    return {
      toolCallId: options.toolCall.id,
      name: "bash",
      command,
      description,
      scopes: bashScopes(command, parseBashSideEffects(args.sideEffects), options.projectRoot),
    };
  }

  if (name === "Agent") {
    // The subagent checks its own tool calls against read-only permissions; starting it changes nothing.
    const description = typeof args.description === "string" ? args.description : "Agent";
    return { toolCallId: options.toolCall.id, name, command: description, scopes: [] };
  }

  if (name === "WebSearch") {
    const query = typeof args.query === "string" ? args.query : "WebSearch";
    return {
      toolCallId: options.toolCall.id,
      name,
      command: query,
      scopes: ["network"],
    };
  }

  if (name === "UnderstandImage") {
    const imagePath = typeof args.image_path === "string" ? args.image_path : "";
    const scopes: AskPermissionScope[] = ["network"];
    if (imagePath && !isPathInAnyDirectory(options.projectRoot, imagePath, options.readPermissionExemptPaths)) {
      scopes.unshift(classifyFilePermissionScope(options.projectRoot, imagePath, "read", options.addWorkingDirs));
    }
    return {
      toolCallId: options.toolCall.id,
      name,
      command: imagePath ? `understand-image ${imagePath}` : "understand-image",
      scopes,
    };
  }

  if (name.startsWith("mcp__")) {
    return {
      toolCallId: options.toolCall.id,
      name,
      command: name,
      scopes: ["mcp"],
    };
  }

  return {
    toolCallId: options.toolCall.id,
    name,
    command: name,
    scopes: [],
  };
}

export function evaluatePermissionScopes(
  scopes: AskPermissionScope[],
  settings: PermissionPolicySettings = {
    allow: [],
    deny: [],
    ask: [],
    defaultMode: "allowAll",
    addWorkingDirs: [],
  }
): PermissionDecision {
  // A command with unknown effects might do what a deny rule forbids; with any deny rule, ask.
  if (scopes.includes("unknown") && (settings.defaultMode !== "allowAll" || settings.deny.length > 0)) {
    return "ask";
  }
  if (scopes.length === 0) {
    return "allow";
  }
  const permissionScopes = scopes.filter((scope): scope is PermissionScope => scope !== "unknown");
  if (permissionScopes.some((scope) => settings.deny.includes(scope))) {
    return "deny";
  }
  if (permissionScopes.some((scope) => settings.ask.includes(scope))) {
    return "ask";
  }
  if (permissionScopes.every((scope) => settings.allow.includes(scope))) {
    return "allow";
  }
  return settings.defaultMode === "askAll" ? "ask" : "allow";
}

export function getPermissionScopesRequiringAsk(
  scopes: AskPermissionScope[],
  settings: PermissionPolicySettings = {
    allow: [],
    deny: [],
    ask: [],
    defaultMode: "allowAll",
    addWorkingDirs: [],
  }
): AskPermissionScope[] {
  const result: AskPermissionScope[] = [];
  for (const scope of scopes) {
    if (scope === "unknown") {
      if (settings.defaultMode !== "allowAll" || settings.deny.length > 0) {
        result.push(scope);
      }
      continue;
    }
    if (settings.deny.includes(scope)) {
      continue;
    }
    if (settings.ask.includes(scope)) {
      result.push(scope);
      continue;
    }
    if (settings.allow.includes(scope)) {
      continue;
    }
    if (settings.defaultMode === "askAll") {
      result.push(scope);
    }
  }
  return result;
}

/**
 * The scopes of a bash call. The model declares them, so a command it calls read-only (or declares no
 * effects for) that Colmena does not recognize as read-only also counts as having unknown effects:
 * with the default allowAll it still runs, while askAll and "ask before changes" ask about it.
 */
function bashScopes(command: string, declared: AskPermissionScope[], projectRoot?: string): AskPermissionScope[] {
  const readsOnly = declared.every((scope) => scope.startsWith("read-") || scope === "query-git-log");
  if (!readsOnly || declared.includes("unknown") || isReadOnlyCommand(command, projectRoot)) return declared;
  return [...declared, "unknown"];
}

export function parseBashSideEffects(value: unknown): AskPermissionScope[] {
  const validScopes = new Set<AskPermissionScope>([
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
    "unknown",
  ]);
  if (!Array.isArray(value)) {
    return ["unknown"];
  }
  const scopes: AskPermissionScope[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !validScopes.has(item as AskPermissionScope)) {
      return ["unknown"];
    }
    const scope = item as AskPermissionScope;
    if (!scopes.includes(scope)) {
      scopes.push(scope);
    }
  }
  if (scopes.includes("unknown")) {
    return ["unknown"];
  }
  return scopes;
}

export function parseToolArgumentsForPermissions(rawArguments: string): Record<string, unknown> {
  if (!rawArguments) {
    return {};
  }
  try {
    const parsed = JSON.parse(rawArguments);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function resolveEditPermissionPath(
  sessionId: string,
  args: Record<string, unknown>,
  resolveSnippetPath?: (sessionId: string, snippetId: string) => string | null | undefined
): string {
  const filePath = typeof args.file_path === "string" ? args.file_path : "";
  if (filePath) {
    return filePath;
  }
  const snippetId = typeof args.snippet_id === "string" ? args.snippet_id : "";
  return snippetId ? (resolveSnippetPath?.(sessionId, snippetId) ?? "") : "";
}

export function formatToolPathCommand(toolName: string, filePath: string): string {
  return filePath ? `${toolName} ${filePath}` : toolName;
}

export function isPathInProject(projectRoot: string, filePath: string): boolean {
  return isPathInDirectory(projectRoot, filePath, projectRoot);
}

export function classifyFilePermissionScope(
  projectRoot: string,
  filePath: string,
  operation: "read" | "write",
  addWorkingDirs: string[] = []
): PermissionScope {
  // A path counts as inside only if it stays inside once symlinks are followed: project/link ->
  // ~/.ssh/authorized_keys is a path in the project that writes outside it. Both the path as written
  // and where it really leads must be inside (the folders themselves may be symlinks, as /tmp on macOS).
  const normalized = normalizeFilePath(filePath);
  const absolute = isAbsoluteFilePath(normalized) ? normalized : path.resolve(projectRoot, normalized);
  const real = resolvePathFully(absolute);
  const leadsInto = (directories: string[]) =>
    directories.some((directory) => {
      const root = resolvePathFully(path.resolve(projectRoot, normalizeFilePath(directory)));
      const relative = path.relative(root, real);
      return relative === "" || (!/^\.\.(?:[\\/]|$)/.test(relative) && !path.isAbsolute(relative));
    });
  const workingDirs = [projectRoot, ...addWorkingDirs];
  if (
    (isPathInProject(projectRoot, filePath) || isPathInAnyDirectory(projectRoot, filePath, addWorkingDirs)) &&
    leadsInto(workingDirs)
  ) {
    return operation === "read" ? "read-in-cwd" : "write-in-cwd";
  }
  if (leadsInto(["/tmp", "/private/tmp"])) {
    return operation === "read" ? "read-in-tmp" : "write-in-tmp";
  }
  return operation === "read" ? "read-out-cwd" : "write-out-cwd";
}

function isPathInDirectory(projectRoot: string, filePath: string, directory: string): boolean {
  const normalized = normalizeFilePath(filePath);
  const absolutePath = isAbsoluteFilePath(normalized) ? normalized : path.resolve(projectRoot, normalized);
  const normalizedDirectory = normalizeFilePath(directory);
  const absoluteDirectory = isAbsoluteFilePath(normalizedDirectory)
    ? normalizedDirectory
    : path.resolve(projectRoot, normalizedDirectory);
  const relative = path.relative(path.resolve(absoluteDirectory), path.resolve(absolutePath));
  return relative === "" || (!/^\.\.(?:[\\/]|$)/.test(relative) && !path.isAbsolute(relative));
}

export function isPathInAnyDirectory(
  projectRoot: string,
  filePath: string,
  directories: string[] | undefined
): boolean {
  if (!directories?.length) {
    return false;
  }

  const normalized = normalizeFilePath(filePath);
  const absolutePath = isAbsoluteFilePath(normalized) ? normalized : path.resolve(projectRoot, normalized);
  for (const directory of directories) {
    if (isPathInDirectory(projectRoot, absolutePath, directory)) {
      return true;
    }
  }
  return false;
}

export function hasUserPermissionReplies(value: {
  permissions?: unknown;
  alwaysAllows?: unknown;
  sessionAllows?: unknown;
}): boolean {
  return Boolean(
    (Array.isArray(value.permissions) && value.permissions.length > 0) ||
    (Array.isArray(value.alwaysAllows) && value.alwaysAllows.length > 0) ||
    (Array.isArray(value.sessionAllows) && value.sessionAllows.length > 0)
  );
}

export function appendProjectPermissionAllows(
  projectRoot: string,
  scopes: PermissionScope[] | undefined,
  options: { inheritedPermissions?: PermissionPolicySettings } = {}
): void {
  if (!Array.isArray(scopes) || scopes.length === 0) {
    return;
  }
  const validScopes = new Set<PermissionScope>([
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
  ]);
  const nextScopes = scopes.filter((scope) => validScopes.has(scope));
  if (nextScopes.length === 0) {
    return;
  }
  const settingsPath = path.join(getProjectConfigDir(projectRoot), "settings.json");
  let settings: DeepcodingSettings = {};
  try {
    if (fs.existsSync(settingsPath)) {
      const parsed = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        settings = parsed as DeepcodingSettings;
      }
    }
  } catch {
    settings = {};
  }

  const existingPermissions = settings.permissions;
  const permissions: PermissionSettings = existingPermissions
    ? { ...existingPermissions }
    : options.inheritedPermissions
      ? {
          allow: [...options.inheritedPermissions.allow],
          deny: [...options.inheritedPermissions.deny],
          ask: [...options.inheritedPermissions.ask],
          defaultMode: options.inheritedPermissions.defaultMode,
          ...((options.inheritedPermissions.addWorkingDirs?.length ?? 0) > 0
            ? { addWorkingDirs: [...(options.inheritedPermissions.addWorkingDirs ?? [])] }
            : {}),
        }
      : {};

  const currentAllow = Array.isArray(permissions.allow) ? permissions.allow : [];
  const allow = [...currentAllow];
  for (const scope of nextScopes) {
    if (!allow.includes(scope)) {
      allow.push(scope);
    }
  }
  const currentDeny = Array.isArray(permissions.deny) ? permissions.deny : undefined;
  const currentAsk = Array.isArray(permissions.ask) ? permissions.ask : undefined;
  const deny = currentDeny ? currentDeny.filter((scope) => !nextScopes.includes(scope)) : permissions.deny;
  const ask = currentAsk ? currentAsk.filter((scope) => !nextScopes.includes(scope)) : permissions.ask;
  const changed =
    allow.length !== currentAllow.length ||
    (currentDeny ? (deny as PermissionScope[]).length !== currentDeny.length : false) ||
    (currentAsk ? (ask as PermissionScope[]).length !== currentAsk.length : false);
  if (existingPermissions && !changed) {
    return;
  }
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  fs.writeFileSync(
    settingsPath,
    `${JSON.stringify(
      {
        ...settings,
        permissions: {
          ...permissions,
          deny,
          ask,
          allow,
        },
      },
      null,
      2
    )}\n`,
    "utf8"
  );
}

export function normalizeAskPermissions(value: unknown): AskPermissionRequest[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const result: AskPermissionRequest[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const record = item as Record<string, unknown>;
    if (typeof record.toolCallId !== "string" || typeof record.name !== "string") {
      continue;
    }
    const scopes = Array.isArray(record.scopes)
      ? record.scopes.filter((scope): scope is AskPermissionScope => isAskPermissionScope(scope))
      : [];
    const diff = record.diff as AskPermissionRequest["diff"];
    const details = getDiffDetails({ diff_details: diff?.details });
    result.push({
      toolCallId: record.toolCallId,
      scopes,
      name: record.name,
      command: typeof record.command === "string" ? record.command : record.name,
      description: typeof record.description === "string" ? record.description : undefined,
      ...(typeof diff?.filePath === "string" && details ? { diff: { filePath: diff.filePath, details } } : {}),
    });
  }
  return result.length > 0 ? result : undefined;
}

export function isAskPermissionScope(value: unknown): value is AskPermissionScope {
  return (
    value === "read-in-cwd" ||
    value === "read-in-tmp" ||
    value === "read-out-cwd" ||
    value === "write-in-cwd" ||
    value === "write-in-tmp" ||
    value === "write-out-cwd" ||
    value === "delete-in-cwd" ||
    value === "delete-out-cwd" ||
    value === "query-git-log" ||
    value === "mutate-git-log" ||
    value === "network" ||
    value === "mcp" ||
    value === "unknown"
  );
}
