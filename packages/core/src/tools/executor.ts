import { handleAgentTool } from "./agent-handler";
import { handleAskUserQuestionTool } from "./ask-user-question-handler";
import { handleBashTool } from "./bash-handler";
import { handleEditTool } from "./edit-handler";
import { handleLookupLibraryTool } from "./lookup-library-handler";
import { handleReadImageTool } from "./read-image-handler";
import { handleReadTool } from "./read-handler";
import { handleSkillTool } from "./skill-handler";
import { handleUpdatePlanTool } from "./update-plan-handler";
import { handleWebSearchTool } from "./web-search-handler";
import { handleWriteTool } from "./write-handler";
import type { McpManager } from "../mcp/mcp-manager";
import { CALL_TOOL_NAME, TOOL_SEARCH_NAME, searchTools } from "../common/tool-library";
import type {
  CreateOpenAIClient,
  SharpLoader,
  ToolCall,
  ToolExecutionHooks,
  ToolExecutionResult,
  ToolHandler,
  ToolCallExecution,
} from "../common/tool-types";

export type {
  CreateOpenAIClient,
  SharpLoader,
  ToolCall,
  ToolExecutionContext,
  ToolExecutionHooks,
  ToolExecutionResult,
  ToolHandler,
  ToolCallExecution,
  ProcessTimeoutInfo,
  ProcessTimeoutControl,
  BackgroundProcessCompletion,
  ToolExecutionFollowUpMessage,
  SubagentRequest,
} from "../common/tool-types";

const BUILT_IN_TOOL_NAME_ALIASES = new Map<string, string>([
  ["Bash", "bash"],
  ["Read", "read"],
  ["Write", "write"],
  ["Edit", "edit"],
]);

export class ToolExecutor {
  private readonly projectRoot: string;
  private readonly createOpenAIClient?: CreateOpenAIClient;
  private readonly mcpManager?: McpManager;
  private readonly loadSharp?: SharpLoader;
  private readonly toolHandlers = new Map<string, ToolHandler>();

  constructor(
    projectRoot: string,
    createOpenAIClient?: CreateOpenAIClient,
    mcpManager?: McpManager,
    loadSharp?: SharpLoader
  ) {
    this.projectRoot = projectRoot;
    this.createOpenAIClient = createOpenAIClient;
    this.mcpManager = mcpManager;
    this.loadSharp = loadSharp;
    this.registerToolHandlers();
  }

  async executeToolCalls(
    sessionId: string,
    toolCalls: unknown[],
    hooks?: ToolExecutionHooks
  ): Promise<ToolCallExecution[]> {
    const parsedCalls = toolCalls
      .map((toolCall) => this.parseToolCall(toolCall))
      .filter((toolCall): toolCall is ToolCall => Boolean(toolCall));

    const executions: ToolCallExecution[] = [];
    for (const toolCall of parsedCalls) {
      if (hooks?.shouldStop?.()) {
        break;
      }
      const result = await this.executeToolCall(sessionId, toolCall, hooks);
      executions.push({
        toolCallId: toolCall.id,
        content: this.formatToolResult(result),
        result,
      });
      if (hooks?.shouldStop?.()) {
        break;
      }
    }
    return executions;
  }

  private registerToolHandlers(): void {
    this.toolHandlers.set("bash", handleBashTool);
    this.toolHandlers.set("read", handleReadTool);
    this.toolHandlers.set("ReadImage", handleReadImageTool);
    this.toolHandlers.set("write", handleWriteTool);
    this.toolHandlers.set("edit", handleEditTool);
    this.toolHandlers.set("skill", handleSkillTool);
    this.toolHandlers.set("AskUserQuestion", handleAskUserQuestionTool);
    this.toolHandlers.set("UpdatePlan", handleUpdatePlanTool);
    this.toolHandlers.set("WebSearch", handleWebSearchTool);
    this.toolHandlers.set("LookupLibrary", handleLookupLibraryTool);
    this.toolHandlers.set("Agent", handleAgentTool);
    this.toolHandlers.set(TOOL_SEARCH_NAME, async (args) => {
      const query = typeof args.query === "string" ? args.query : "";
      const library = this.mcpManager?.getMcpToolDefinitions() ?? [];
      if (library.length === 0) {
        return {
          ok: true,
          name: TOOL_SEARCH_NAME,
          output: "The tool library is empty: no connector (MCP server) is connected.",
        };
      }
      const found = searchTools(library, query, {
        limit: typeof args.limit === "number" ? args.limit : undefined,
        offset: typeof args.offset === "number" ? args.offset : undefined,
      });
      return {
        ok: true,
        name: TOOL_SEARCH_NAME,
        output: JSON.stringify(
          {
            results: found.results,
            total: found.total,
            ...(found.nextOffset !== null ? { nextOffset: found.nextOffset } : {}),
            howToUse: "Run one with CallTool: { name: <exact name>, arguments: <object following its parameters> }.",
          },
          null,
          2
        ),
      };
    });
    // Reached only when a CallTool call does not name a connector tool (`mcp__server__tool`): the
    // session rewrites every other CallTool call as the connector tool itself (expandLibraryCall).
    this.toolHandlers.set(CALL_TOOL_NAME, async (args) => ({
      ok: false,
      name: CALL_TOOL_NAME,
      error: `CallTool runs only tools from the tool library, named like mcp__server__tool; "${String(args.name ?? "")}" is not one. Find the exact name with ToolSearch.`,
    }));
  }

  private parseToolCall(toolCall: unknown): ToolCall | null {
    if (!toolCall || typeof toolCall !== "object") {
      return null;
    }

    const record = toolCall as {
      id?: unknown;
      type?: unknown;
      function?: { name?: unknown; arguments?: unknown };
    };

    if (typeof record.id !== "string") {
      return null;
    }

    const functionRecord = record.function;
    if (!functionRecord || typeof functionRecord !== "object") {
      return null;
    }

    if (typeof functionRecord.name !== "string") {
      return null;
    }

    const rawArguments = typeof functionRecord.arguments === "string" ? functionRecord.arguments : "";

    return {
      id: record.id,
      type: "function",
      function: {
        name: functionRecord.name,
        arguments: rawArguments,
      },
    };
  }

  private async executeToolCall(
    sessionId: string,
    toolCall: ToolCall,
    hooks?: ToolExecutionHooks
  ): Promise<ToolExecutionResult> {
    hooks?.signal?.throwIfAborted();
    const toolName = toolCall.function.name;
    const handlerName = BUILT_IN_TOOL_NAME_ALIASES.get(toolName) ?? toolName;
    const handler = this.toolHandlers.get(handlerName);
    if (!handler) {
      if (this.mcpManager?.isMcpTool(toolName)) {
        const parsedArgs = this.parseToolArguments(toolCall.function.arguments);
        const args = parsedArgs.ok ? parsedArgs.args : {};
        return this.mcpManager.executeMcpTool(toolName, args, undefined, hooks?.signal);
      }
      return {
        ok: false,
        name: toolName,
        error: `Unknown tool: ${toolName}`,
      };
    }

    const parsedArgs = this.parseToolArguments(toolCall.function.arguments);
    if (!parsedArgs.ok) {
      return {
        ok: false,
        name: toolName,
        error: parsedArgs.error,
      };
    }

    try {
      const result = await handler(parsedArgs.args, {
        signal: hooks?.signal,
        sessionId,
        projectRoot: this.projectRoot,
        toolCall,
        createOpenAIClient: this.createOpenAIClient,
        loadSharp: this.loadSharp,
        onProcessStart: hooks?.onProcessStart,
        onProcessExit: hooks?.onProcessExit,
        onProcessStdout: hooks?.onProcessStdout,
        onProcessTimeoutControl: hooks?.onProcessTimeoutControl,
        onBackgroundProcessComplete: hooks?.onBackgroundProcessComplete,
        onBeforeFileMutation: hooks?.onBeforeFileMutation,
        onAfterFileMutation: hooks?.onAfterFileMutation,
        onLoadSkill: hooks?.onLoadSkill,
        onRunSubagent: hooks?.onRunSubagent,
        onStartBackgroundSubagent: hooks?.onStartBackgroundSubagent,
        sandbox: hooks?.sandbox,
      });
      hooks?.signal?.throwIfAborted();
      return result;
    } catch (error) {
      hooks?.signal?.throwIfAborted();
      const message = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        name: toolName,
        error: message,
      };
    }
  }

  private parseToolArguments(
    rawArguments: string
  ): { ok: true; args: Record<string, unknown> } | { ok: false; error: string } {
    if (!rawArguments) {
      return { ok: true, args: {} };
    }

    try {
      const parsed = JSON.parse(rawArguments);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { ok: false, error: "InputParseError: Tool arguments must be a JSON object." };
      }
      return { ok: true, args: parsed as Record<string, unknown> };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        error:
          `InputParseError: Failed to parse tool arguments: ${message}. ` +
          "Ensure the tool call arguments are valid JSON. Prefer Edit over Write for large existing-file changes.",
      };
    }
  }

  private formatToolResult(result: ToolExecutionResult): string {
    return formatToolResultContent(result);
  }
}

/** The tool message content the model sees for a result. */
export function formatToolResultContent(result: ToolExecutionResult): string {
  const payload: Record<string, unknown> = {
    ok: result.ok,
    name: result.name,
  };

  if (typeof result.output !== "undefined") {
    payload.output = result.output;
  }

  if (result.error) {
    payload.error = result.error;
  }

  if (result.metadata && Object.keys(result.metadata).length > 0) {
    payload.metadata = result.metadata;
  }

  if (result.awaitUserResponse === true) {
    payload.awaitUserResponse = true;
  }

  return JSON.stringify(payload, null, 2);
}
