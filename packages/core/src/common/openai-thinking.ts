import type { ReasoningEffort } from "../settings";

type ThinkingConfig = {
  type: "enabled" | "disabled";
};

type ThinkingRequestOptions = {
  thinking?: ThinkingConfig;
  // Top level, not `extra_body`: `extra_body` is a Python-SDK convention. The Node OpenAI SDK sends it
  // as a literal JSON key, which the DeepSeek API ignores.
  reasoning_effort?: ReasoningEffort | "low" | "high";
  /** OpenRouter's unified reasoning parameter. */
  reasoning?: { effort: ReasoningEffort };
};

/**
 * Which request dialect a server speaks for reasoning.
 * - `deepseek`: DeepSeek's `thinking` + `reasoning_effort`. Also the default for unknown hosts, which
 *   are usually DeepSeek mirrors or proxies (Volcengine Ark, a local gateway).
 * - `openrouter`: OpenRouter's `reasoning: { effort }`. It routes to Claude, GPT, Gemini, DeepSeek...
 * - `openai-effort`: OpenAI and Gemini's OpenAI-compatible endpoints: `reasoning_effort` low/high only.
 * - `none`: other well-known providers that reject DeepSeek's fields; nothing is sent.
 */
import { isIPv4 } from "net";

export type ReasoningDialect = "deepseek" | "openrouter" | "openai-effort" | "none";

const HOST_DIALECTS: ReadonlyArray<[suffix: string, dialect: ReasoningDialect]> = [
  ["deepseek.com", "deepseek"],
  ["openrouter.ai", "openrouter"],
  ["api.openai.com", "openai-effort"],
  ["generativelanguage.googleapis.com", "openai-effort"],
  ["api.anthropic.com", "none"],
  ["api.x.ai", "none"],
  ["api.mistral.ai", "none"],
  ["api.groq.com", "none"],
  ["api.together.xyz", "none"],
  ["api.fireworks.ai", "none"],
];

export function detectReasoningDialect(baseURL?: string): ReasoningDialect {
  if (!baseURL) {
    return "deepseek";
  }
  let host: string;
  try {
    host = new URL(baseURL).hostname.toLowerCase();
  } catch {
    return "deepseek";
  }
  // Ollama, LM Studio and llama.cpp on this computer: DeepSeek's fields mean nothing to them.
  if (host === "localhost" || host === "[::1]" || (isIPv4(host) && host.startsWith("127."))) return "none";
  for (const [suffix, dialect] of HOST_DIALECTS) {
    if (host === suffix || host.endsWith(`.${suffix}`)) {
      return dialect;
    }
  }
  return "deepseek";
}

/** True when the server is OpenRouter, which reports each request's real cost in `usage.cost`. */
export function isOpenRouterBaseURL(baseURL?: string): boolean {
  return detectReasoningDialect(baseURL) === "openrouter";
}

export function buildThinkingRequestOptions(
  thinkingEnabled: false,
  baseURL?: string,
  reasoningEffort?: ReasoningEffort
): { thinking?: { type: "disabled" } };
export function buildThinkingRequestOptions(
  thinkingEnabled: boolean,
  baseURL?: string,
  reasoningEffort?: ReasoningEffort
): ThinkingRequestOptions;
export function buildThinkingRequestOptions(
  thinkingEnabled: boolean,
  baseURL?: string,
  reasoningEffort: ReasoningEffort = "max"
): ThinkingRequestOptions {
  switch (detectReasoningDialect(baseURL)) {
    case "openrouter":
      // Thinking off: send nothing. `effort: "none"` is refused by models that always reason, and
      // OpenRouter leaves reasoning off by default for the models where it is optional.
      return thinkingEnabled ? { reasoning: { effort: reasoningEffort } } : {};
    case "openai-effort":
      return thinkingEnabled ? { reasoning_effort: reasoningEffort === "low" ? "low" : "high" } : {};
    case "none":
      return {};
    case "deepseek":
      return {
        thinking: { type: thinkingEnabled ? "enabled" : "disabled" },
        ...(thinkingEnabled ? { reasoning_effort: reasoningEffort } : {}),
      };
  }
}
