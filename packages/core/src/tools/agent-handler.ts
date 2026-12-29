import { randomUUID } from "crypto";
import { z } from "zod";
import type { ToolExecutionContext, ToolExecutionResult } from "./executor";
import { executeValidatedTool } from "../common/validate";
import { SUBAGENT_MODES } from "../common/subagent";

const agentSchema = z.strictObject({
  description: z.string().trim().min(1, "description must not be empty.").max(100),
  prompt: z.string().trim().min(1, "prompt must not be empty.").max(40_000),
  mode: z.enum(SUBAGENT_MODES as [string, ...string[]]).optional(),
  agent: z.string().trim().min(1).max(64).optional(),
  run_in_background: z.boolean().optional(),
});

export async function handleAgentTool(
  args: Record<string, unknown>,
  context: ToolExecutionContext
): Promise<ToolExecutionResult> {
  return executeValidatedTool("Agent", agentSchema, args, context, async (input, toolContext) => {
    if (!toolContext.onRunSubagent) {
      return { ok: false, name: "Agent", error: "Subagents are not available in this context." };
    }
    if (!input.mode && !input.agent) {
      return { ok: false, name: "Agent", error: 'Give a "mode" or the name of a custom "agent".' };
    }
    const activityId = `agent-${randomUUID()}`;
    const request = {
      description: input.description,
      prompt: input.prompt,
      // A custom agent explores and answers like the explore subagent, with its own instructions.
      mode: (input.mode ?? "explore") as (typeof SUBAGENT_MODES)[number],
      ...(input.agent ? { agent: input.agent } : {}),
      toolCallId: toolContext.toolCall.id,
    };
    let foregroundNote = "";
    if (input.run_in_background && toolContext.onStartBackgroundSubagent) {
      toolContext.onProcessStart?.(
        activityId,
        `Agent (${input.agent ?? input.mode}, background): ${input.description}`
      );
      const started = toolContext.onStartBackgroundSubagent(request, () => toolContext.onProcessExit?.(activityId));
      if (started.ok) {
        return {
          ok: true,
          name: "Agent",
          output: `Started background agent ${started.id} (${input.agent ?? input.mode}: ${input.description}). Keep working on other parts of the task; its answer will arrive as a message, and Colmena waits for it before your turn ends. ${
            started.edits
              ? "It edits a copy of the project of its own; when it finishes, Colmena merges its changes into the project, or tells you which files clashed. Do not edit the files you gave it meanwhile."
              : "It cannot change any file, not even in the project."
          }`,
          metadata: {
            background: true,
            agentId: started.id,
            mode: input.mode ?? "explore",
            ...(input.agent ? { agent: input.agent } : {}),
          },
        };
      }
      toolContext.onProcessExit?.(activityId);
      foregroundNote = `\n\nNote from Colmena: this agent ran in the foreground because ${started.reason}.`;
    }
    toolContext.onProcessStart?.(activityId, `Agent (${input.agent ?? input.mode}): ${input.description}`);
    try {
      const result = await toolContext.onRunSubagent(request);
      return foregroundNote && result.ok ? { ...result, output: `${result.output ?? ""}${foregroundNote}` } : result;
    } finally {
      toolContext.onProcessExit?.(activityId);
    }
  });
}
