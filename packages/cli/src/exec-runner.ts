import {
  SessionManager,
  createOpenAIClientFactory,
  resolveCurrentSettings,
  type AskPermissionRequest,
  type AskPermissionScope,
  type PermissionSettings,
  type SessionManagerOptions,
  type SessionMessage,
  t,
} from "colmena-core";
import { buildExecPrompt, type ExecInputStream } from "./exec-input";
import { writeStderrLine, writeStdoutLine } from "./utils/stdio-helpers";
import { formatSessionMessageJson } from "./session-message-json";

type ExecSessionManager = Pick<
  SessionManager,
  | "dispose"
  | "getActiveSessionId"
  | "getSession"
  | "forkSession"
  | "handleUserPrompt"
  | "initMcpServers"
  | "interruptActiveSession"
  | "setActiveSessionId"
>;

interface SignalTarget {
  on(event: "SIGINT", listener: () => void): unknown;
  off(event: "SIGINT", listener: () => void): unknown;
}

export interface ExecRunnerOptions {
  prompt: string;
  projectRoot: string;
  settingsFile?: string;
  sessionId?: string;
  json?: boolean;
  resumeSessionId?: string;
  forkSessionId?: string;
  input?: ExecInputStream;
}

export interface ExecRunnerDependencies {
  buildPrompt: typeof buildExecPrompt;
  createSessionManager: (options: SessionManagerOptions) => ExecSessionManager;
  resolveSettings: typeof resolveCurrentSettings;
  signalTarget: SignalTarget;
  writeStdoutLine: (message: string) => void;
  writeStderrLine: (message: string) => void;
}

const defaultDependencies: ExecRunnerDependencies = {
  buildPrompt: buildExecPrompt,
  createSessionManager: (options) => new SessionManager(options),
  resolveSettings: resolveCurrentSettings,
  signalTarget: process,
  writeStdoutLine,
  writeStderrLine,
};

/** Run exactly one model turn without mounting Ink or requiring a TTY. */
export async function runExecMode(
  options: ExecRunnerOptions,
  dependencies: Partial<ExecRunnerDependencies> = {}
): Promise<number> {
  const deps = { ...defaultDependencies, ...dependencies };
  let manager: ExecSessionManager | null = null;
  let interrupted = false;
  const result: { message?: SessionMessage } = {};
  const gateWarnings: string[] = [];

  const handleSigint = (): void => {
    interrupted = true;
    manager?.interruptActiveSession();
  };

  deps.signalTarget.on("SIGINT", handleSigint);
  try {
    const settings = deps.resolveSettings(options.projectRoot, options.settingsFile);
    manager = deps.createSessionManager({
      projectRoot: options.projectRoot,
      createOpenAIClient: createOpenAIClientFactory(options.projectRoot, options.settingsFile),
      getResolvedSettings: () => deps.resolveSettings(options.projectRoot, options.settingsFile),
      renderMarkdown: (text) => text,
      nonInteractive: true,
      onAssistantMessage: (message, shouldConnect) => {
        // Ignore transient notices and tool messages; retain model responses, unverified-work warnings
        // and where the quality report was saved.
        if ((message.meta?.isGateWarning || message.meta?.reportPath) && message.content)
          gateWarnings.push(message.content);
        if (shouldConnect && message.role === "assistant") result.message = message;
      },
    });

    await manager.initMcpServers(settings.mcpServers);
    if (interrupted) {
      return 130;
    }

    if (options.resumeSessionId) {
      if (!manager.getSession(options.resumeSessionId)) {
        deps.writeStderrLine(t("cliMessages.sessionNotFound", { id: options.resumeSessionId }));
        return 1;
      }
    }
    if (options.forkSessionId) {
      if (!manager.getSession(options.forkSessionId)) {
        deps.writeStderrLine(t("cliMessages.sessionNotFound", { id: options.forkSessionId }));
        return 1;
      }
    }

    const prompt = await deps.buildPrompt(options.prompt, options.input ?? process.stdin);
    if (interrupted) {
      return 130;
    }

    if (options.forkSessionId) {
      manager.setActiveSessionId(manager.forkSession(options.forkSessionId));
    } else if (options.resumeSessionId) {
      manager.setActiveSessionId(options.resumeSessionId);
    }

    await manager.handleUserPrompt({ text: prompt }, { sessionId: options.sessionId });
    const sessionId = manager.getActiveSessionId();
    const session = sessionId ? manager.getSession(sessionId) : null;

    if (interrupted || session?.status === "interrupted") {
      if (!interrupted) {
        deps.writeStderrLine(t("cliMessages.execInterrupted"));
      }
      return interrupted ? 130 : 1;
    }
    if (!session) {
      deps.writeStderrLine(t("cliMessages.execFailedEarly"));
      return 1;
    }
    if (session.status === "ask_permission") {
      deps.writeStderrLine(formatPermissionConfirmationError(session.askPermissions, settings.permissions));
      return 1;
    }
    if (session.status === "waiting_for_user") {
      deps.writeStderrLine(t("cliMessages.execNeedsInput"));
      return 1;
    }
    if (session.status !== "completed") {
      deps.writeStderrLine(
        session.failReason === "API key not found"
          ? t("apiKeySetup.missing")
          : session.failReason
            ? t("cliMessages.execFailedReason", { reason: session.failReason })
            : t("cliMessages.execFailedStatus", { status: session.status })
      );
      return 1;
    }

    // On stderr so --json output stays one JSON object; the exit code is unchanged for existing scripts.
    for (const warning of gateWarnings) deps.writeStderrLine(warning);
    if (options.json) {
      if (!result.message || result.message.sessionId !== sessionId) {
        deps.writeStderrLine(t("cliMessages.execNoAnswer"));
        return 1;
      }
      deps.writeStdoutLine(formatSessionMessageJson(result.message));
    } else {
      // A reply with nothing in it (a model too small for the agent's instructions, or one that
      // stopped at once) is said so, not printed as an empty line that looks like success.
      if (!session.assistantReply?.trim()) {
        deps.writeStderrLine(t("cliMessages.execEmptyAnswer"));
        return 1;
      }
      deps.writeStdoutLine(session.assistantReply);
    }
    return 0;
  } catch (error) {
    if (interrupted) {
      return 130;
    }
    const message = error instanceof Error ? error.message : String(error);
    deps.writeStderrLine(`colmena: ${message}`);
    return 1;
  } finally {
    deps.signalTarget.off("SIGINT", handleSigint);
    manager?.dispose();
  }
}

export function formatPermissionConfirmationError(
  requests: AskPermissionRequest[] | undefined,
  settings: Required<PermissionSettings>
): string {
  const lines = [t("cliMessages.execNeedsPermission")];
  if (!requests?.length) {
    lines.push(t("cliMessages.noPermissionDetails"));
  } else {
    lines.push(requests.length === 1 ? t("cliMessages.permissionRequest") : t("cliMessages.permissionRequests"));
    for (const request of requests) {
      lines.push(`- Tool: ${sanitizeDiagnosticValue(request.name) || "unknown"}`);
      const action = sanitizeDiagnosticValue(request.command);
      if (action) {
        lines.push(`  Action: ${action}`);
      }
      const description = sanitizeDiagnosticValue(request.description ?? "");
      if (description) {
        lines.push(`  Description: ${description}`);
      }
      const scopes = request.scopes.length > 0 ? request.scopes : (["unknown"] as const);
      lines.push("  Permissions:");
      for (const scope of scopes) {
        lines.push(`    - ${scope}: ${describePermissionScope(scope)}`);
        lines.push(`      Reason: ${describePermissionReason(scope, settings)}`);
      }
    }
  }
  lines.push(t("cliMessages.permissionHint"));
  return lines.join("\n");
}

function describePermissionScope(scope: AskPermissionScope): string {
  switch (scope) {
    case "read-in-cwd":
      return t("cliMessages.scopeReadInCwd");
    case "read-in-tmp":
      return t("cliMessages.scopeReadInTmp");
    case "read-out-cwd":
      return t("cliMessages.scopeReadOutCwd");
    case "write-in-cwd":
      return t("cliMessages.scopeWriteInCwd");
    case "write-in-tmp":
      return t("cliMessages.scopeWriteInTmp");
    case "write-out-cwd":
      return t("cliMessages.scopeWriteOutCwd");
    case "delete-in-cwd":
      return t("cliMessages.scopeDeleteInCwd");
    case "delete-out-cwd":
      return t("cliMessages.scopeDeleteOutCwd");
    case "query-git-log":
      return t("cliMessages.scopeQueryGit");
    case "mutate-git-log":
      return t("cliMessages.scopeMutateGit");
    case "network":
      return t("cliMessages.scopeNetwork");
    case "mcp":
      return t("cliMessages.scopeMcp");
    case "unknown":
      return t("cliMessages.scopeUnknown");
  }
}

function describePermissionReason(scope: AskPermissionScope, settings: Required<PermissionSettings>): string {
  if (scope === "unknown") {
    return "the tool's side effects could not be classified safely.";
  }
  if (settings.ask.includes(scope)) {
    return `"${scope}" is configured in permissions.ask.`;
  }
  if (settings.defaultMode === "askAll" && !settings.allow.includes(scope)) {
    return `permissions.defaultMode is "askAll" and "${scope}" is not configured in permissions.allow.`;
  }
  return `"${scope}" requires confirmation for this tool call.`;
}

function sanitizeDiagnosticValue(value: string): string {
  const normalized = value
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return normalized.length > 500 ? `${normalized.slice(0, 497)}...` : normalized;
}
