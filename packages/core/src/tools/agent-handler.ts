import { randomUUID } from "crypto";
import { z } from "zod";
import type { ToolExecutionContext, ToolExecutionResult } from "./executor";
import { executeValidatedTool } from "../common/validate";
import { SUBAGENT_MODES } from "../common/subagent";

const agentSchema = z.strictObject({
  description: z.string().trim().min(1, "description must not be empty.").max(100),
  prompt: z.string().trim().min(1, "prompt must not be empty.").max(40_000),
  mode: z.enum(SUBAGENT_MODES as [string, ...string[]]),
});

export async function handleAgentTool(
  args: Record<string, unknown>,
  context: ToolExecutionContext
): Promise<ToolExecutionResult> {
  return executeValidatedTool("Agent", agentSchema, args, context, async (input, toolContext) => {
    if (!toolContext.onRunSubagent) {
      return { ok: false, name: "Agent", error: "Subagents are not available in this context." };
    }
    const activityId = `agent-${randomUUID()}`;
    toolContext.onProcessStart?.(activityId, `Agent (${input.mode}): ${input.description}`);
    try {
      return await toolContext.onRunSubagent({
        description: input.description,
        prompt: input.prompt,
        mode: input.mode as (typeof SUBAGENT_MODES)[number],
      });
    } finally {
      toolContext.onProcessExit?.(activityId);
    }
  });
}
