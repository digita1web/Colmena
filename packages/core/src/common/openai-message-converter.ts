import { getCurrentToolCallBatch } from "./tool-call-batch";
import type { ChatCompletionMessageParam, ChatCompletionContentPart } from "openai/resources/chat/completions";
import { supportsMultimodal, type MultimodalMode } from "./model-capabilities";
import type { SessionMessage } from "../session";
import { detectReasoningDialect, type ReasoningDialect } from "./openai-thinking";
import { readReasoningDetails } from "./reasoning-details";

const ANSWERS_SYSTEM_MESSAGE =
  "User has answered your questions. You can now continue with the user's answers in mind.";

export type OpenAIMessageConverterOptions = {
  /** Optional callback to render the /init command prompt template. */
  renderInitPrompt?: () => string;
  /**
   * The server address. Replayed reasoning (`reasoning_content`, `reasoning_details`) goes only to
   * DeepSeek-style servers and OpenRouter; OpenAI, Gemini and the like reject unknown message fields.
   */
  getBaseURL?: () => string | undefined;
};

/**
 * Converts internal SessionMessage arrays into OpenAI ChatCompletionMessageParam arrays.
 *
 * Handles:
 * - Tool-call / tool-result pairing with interrupt backfill
 * - Thinking-mode reasoning_content injection
 * - Multimodal content (images) filtering by model capability
 * - Compaction filtering
 */
export class OpenAIMessageConverter {
  /** Set at the start of each buildMessages call, so the server address is read once per request. */
  private dialect: ReasoningDialect = "deepseek";

  constructor(private readonly options: OpenAIMessageConverterOptions = {}) {}

  /**
   * Build the OpenAI messages array from session messages, applying compaction
   * filtering, tool pairing, and format conversion.
   */
  buildMessages(
    messages: SessionMessage[],
    thinkingEnabled: boolean,
    model: string,
    multimodal: MultimodalMode = "default"
  ): ChatCompletionMessageParam[] {
    this.dialect = detectReasoningDialect(this.options.getBaseURL?.());
    const activeMessages = messages.filter((message) => !message.compacted);
    const toolPairings = this.pairToolMessages(activeMessages);
    const openAIMessages: ChatCompletionMessageParam[] = [];

    for (let index = 0; index < activeMessages.length; index += 1) {
      const message = activeMessages[index];
      if (message.role === "tool") {
        continue;
      }

      openAIMessages.push(this.convertMessage(message, thinkingEnabled, model, multimodal));
      if (message.role === "user" && message.meta?.isAnswers) {
        openAIMessages.push(
          this.convertMessage(this.buildAnswersSystemMessage(message), thinkingEnabled, model, multimodal)
        );
      }

      const toolCalls = this.getAssistantToolCalls(message);
      if (toolCalls.length === 0) {
        continue;
      }

      for (let toolCallIndex = 0; toolCallIndex < toolCalls.length; toolCallIndex += 1) {
        const toolCallId = this.getToolCallId(toolCalls[toolCallIndex]);
        if (!toolCallId) {
          continue;
        }

        const pairedToolIndex = toolPairings.get(this.buildToolPairingKey(index, toolCallIndex));
        if (pairedToolIndex != null) {
          openAIMessages.push(this.convertMessage(activeMessages[pairedToolIndex], thinkingEnabled, model, multimodal));
          continue;
        }

        openAIMessages.push(this.buildInterruptedOpenAIToolMessage(toolCalls, toolCallId));
      }
    }

    return openAIMessages;
  }

  /**
   * Returns unfinished calls from the current assistant batch, including partially
   * completed batches whose latest messages are tool results.
   */
  getTrailingPendingToolCallMessage(
    messages: SessionMessage[]
  ): { message: SessionMessage; toolCalls: unknown[] } | { message: null; toolCalls: [] } {
    const batch = getCurrentToolCallBatch(messages);
    return batch.message && batch.pending.length
      ? { message: batch.message, toolCalls: batch.pending }
      : { message: null, toolCalls: [] };
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private convertMessage(
    message: SessionMessage,
    thinkingEnabled: boolean,
    model: string,
    multimodal: MultimodalMode = "default"
  ): ChatCompletionMessageParam {
    const content = this.renderContent(message);
    const base: ChatCompletionMessageParam = {
      role: message.role,
      content,
    } as ChatCompletionMessageParam;

    const messageParams = message.messageParams as
      | { tool_calls?: unknown[]; tool_call_id?: string; reasoning_content?: string; reasoning_details?: unknown }
      | null
      | undefined;
    if (messageParams?.tool_calls) {
      // Only calls the API accepts back: a malformed one in the history would make every later
      // request fail with a 400 (see replayableToolCalls).
      const toolCalls = replayableToolCalls(messageParams.tool_calls);
      if (toolCalls.length > 0) (base as { tool_calls?: unknown[] }).tool_calls = toolCalls;
    }
    if (messageParams?.tool_call_id) {
      (base as { tool_call_id?: string }).tool_call_id = messageParams.tool_call_id;
    }
    const dialect = this.dialect;
    const replaysReasoning = dialect === "deepseek" || dialect === "openrouter";
    const reasoningDetails = readReasoningDetails(messageParams?.reasoning_details);
    if (dialect === "openrouter" && message.role === "assistant" && reasoningDetails) {
      (base as { reasoning_details?: unknown[] }).reasoning_details = reasoningDetails;
    }
    if (!replaysReasoning) {
      // Nothing to add: this server does not take reasoning back.
    } else if (typeof messageParams?.reasoning_content === "string") {
      (base as { reasoning_content?: string }).reasoning_content = messageParams.reasoning_content;
    } else if (thinkingEnabled && message.role === "assistant") {
      // Thinking-mode providers require every replayed assistant message
      // to include the reasoning_content field, even when it is empty.
      (base as { reasoning_content?: string }).reasoning_content = "";
    }

    if ((message.role === "user" || message.role === "system") && message.contentParams) {
      const contentParts: ChatCompletionContentPart[] = [];
      if (content) {
        contentParts.push({ type: "text", text: content });
      }
      const params = Array.isArray(message.contentParams) ? message.contentParams : [message.contentParams];
      for (const param of params) {
        const part = param as ChatCompletionContentPart;
        if (part && (part.type !== "image_url" || supportsMultimodal(model, multimodal))) {
          contentParts.push(part);
        }
      }
      const contentValue: string | ChatCompletionContentPart[] = contentParts.length > 0 ? contentParts : content;
      (base as { content: string | ChatCompletionContentPart[] }).content = contentValue;
    }

    return base;
  }

  private renderContent(message: SessionMessage): string {
    if (message.role === "user" && message.content === "/init") {
      return this.options.renderInitPrompt?.() ?? "";
    }
    return message.content ?? "";
  }

  private buildAnswersSystemMessage(message: SessionMessage): SessionMessage {
    return {
      id: `${message.id}:answers`,
      sessionId: message.sessionId,
      role: "system",
      content: ANSWERS_SYSTEM_MESSAGE,
      contentParams: null,
      messageParams: null,
      compacted: false,
      visible: false,
      createTime: message.createTime,
      updateTime: message.updateTime,
    };
  }

  private pairToolMessages(messages: SessionMessage[]): Map<string, number> {
    const pairings = new Map<string, number>();
    const usedToolMessageIndexes = new Set<number>();

    for (let assistantIndex = 0; assistantIndex < messages.length; assistantIndex += 1) {
      const toolCalls = this.getAssistantToolCalls(messages[assistantIndex]);
      for (let toolCallIndex = 0; toolCallIndex < toolCalls.length; toolCallIndex += 1) {
        const toolCallId = this.getToolCallId(toolCalls[toolCallIndex]);
        if (!toolCallId) {
          continue;
        }

        const toolIndex = this.findPairableToolMessageIndex(
          messages,
          assistantIndex,
          toolCallId,
          usedToolMessageIndexes
        );
        if (toolIndex == null) {
          continue;
        }

        usedToolMessageIndexes.add(toolIndex);
        pairings.set(this.buildToolPairingKey(assistantIndex, toolCallIndex), toolIndex);
      }
    }

    return pairings;
  }

  private findPairableToolMessageIndex(
    messages: SessionMessage[],
    assistantIndex: number,
    toolCallId: string,
    usedToolMessageIndexes: Set<number>
  ): number | null {
    let firstMatchingIndex: number | null = null;
    for (let index = assistantIndex + 1; index < messages.length; index += 1) {
      const message = messages[index];
      if (message.role !== "tool" || usedToolMessageIndexes.has(index)) {
        continue;
      }

      const candidateToolCallId = this.getToolMessageCallId(message);
      if (candidateToolCallId !== toolCallId) {
        continue;
      }

      if (firstMatchingIndex == null) {
        firstMatchingIndex = index;
      }
      if (!this.isInterruptedToolMessage(message)) {
        return index;
      }
    }
    return firstMatchingIndex;
  }

  private getAssistantToolCalls(message: SessionMessage): unknown[] {
    if (message.role !== "assistant") {
      return [];
    }
    const messageParams = message.messageParams as { tool_calls?: unknown[] } | null;
    return Array.isArray(messageParams?.tool_calls) ? replayableToolCalls(messageParams.tool_calls) : [];
  }

  private getToolCallId(toolCall: unknown): string | null {
    if (!toolCall || typeof toolCall !== "object") {
      return null;
    }
    const id = (toolCall as { id?: unknown }).id;
    return typeof id === "string" && id ? id : null;
  }

  private getToolMessageCallId(message: SessionMessage): string | null {
    const messageParams = message.messageParams as { tool_call_id?: unknown } | null;
    const toolCallId = messageParams?.tool_call_id;
    return typeof toolCallId === "string" && toolCallId ? toolCallId : null;
  }

  private buildToolPairingKey(assistantIndex: number, toolCallIndex: number): string {
    return `${assistantIndex}:${toolCallIndex}`;
  }

  private isInterruptedToolMessage(message: SessionMessage): boolean {
    if (typeof message.content !== "string" || !message.content.trim()) {
      return false;
    }
    try {
      const parsed = JSON.parse(message.content) as { metadata?: { interrupted?: unknown } };
      return parsed.metadata?.interrupted === true;
    } catch {
      return false;
    }
  }

  private buildInterruptedOpenAIToolMessage(toolCalls: unknown[], toolCallId: string): ChatCompletionMessageParam {
    const toolFunction = this.findToolFunction(toolCalls, toolCallId);
    return {
      role: "tool",
      content: this.buildInterruptedToolResult(toolFunction, "Previous tool call did not complete."),
      tool_call_id: toolCallId,
    } as ChatCompletionMessageParam;
  }

  /** Exposed for use by appendToolMessages in SessionManager. */
  findToolFunction(toolCalls: unknown[], toolCallId: string): unknown | null {
    for (const toolCall of toolCalls) {
      if (!toolCall || typeof toolCall !== "object") {
        continue;
      }
      const record = toolCall as { id?: unknown; function?: unknown };
      if (record.id === toolCallId) {
        return record.function ?? null;
      }
    }
    return null;
  }

  private buildInterruptedToolResult(toolFunction: unknown | null, reason: string): string {
    const toolName =
      toolFunction && typeof toolFunction === "object" && typeof (toolFunction as { name?: unknown }).name === "string"
        ? (toolFunction as { name: string }).name
        : "tool";
    return JSON.stringify(
      {
        ok: false,
        name: toolName,
        error: reason,
        metadata: {
          interrupted: true,
        },
      },
      null,
      2
    );
  }
}

/**
 * The tool calls of a stored assistant message that can be sent back to the API: an object with an
 * id and a function name. A model sometimes returns a call without a name or id, or arguments that
 * are not JSON (Zoo Code #547 reports this for DeepSeek). Such a call never ran (the permission
 * parser skips it), and sent back it makes DeepSeek reject the request, and every request after it,
 * since the history keeps it. Arguments that are not JSON go back as "{}": the call's result says
 * what happened.
 */
/** A tool call with an id, a function type (or none) and a function name: the shape the API takes back. */
export function isWellFormedToolCall(call: unknown): call is Record<string, unknown> {
  if (!call || typeof call !== "object" || Array.isArray(call)) return false;
  const record = call as { id?: unknown; type?: unknown; function?: { name?: unknown } };
  if (typeof record.id !== "string" || !record.id) return false;
  if (record.type !== undefined && record.type !== "function") return false;
  const name = record.function?.name;
  return typeof name === "string" && name.trim() !== "";
}

export function replayableToolCalls(toolCalls: readonly unknown[]): Array<Record<string, unknown>> {
  const result: Array<Record<string, unknown>> = [];
  for (const call of toolCalls) {
    if (!isWellFormedToolCall(call)) continue;
    const record = call as { id: string; type?: unknown; function: { name: string; arguments?: unknown } };
    const name = record.function.name;
    const rawArguments = record.function?.arguments;
    let args = typeof rawArguments === "string" ? rawArguments : "{}";
    try {
      JSON.parse(args);
    } catch {
      args = "{}";
    }
    result.push({ ...record, type: "function", function: { ...record.function, name, arguments: args } });
  }
  return result;
}
