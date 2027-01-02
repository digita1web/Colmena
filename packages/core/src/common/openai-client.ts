import OpenAI from "openai";
import { Agent, fetch as undiciFetch } from "undici";
import { createDispatcher, privacyDispatcher } from "./network-dispatcher";
import { isLocalBaseUrl } from "./local-models";
import { resolveCurrentSettings, type ReasoningEffort } from "../settings";
import type { CreateOpenAIClient } from "./tool-types";

// Custom undici Agent with a 180-second keepAlive timeout.  The default
// global fetch (undici) only keeps connections alive for 4 seconds, which
// is too short for a CLI where the user may spend 10–30 seconds reading
// output between prompts.  By passing a dedicated Agent to undiciFetch we
// keep connections reusable for three minutes after the last request.
const keepAliveAgent = createDispatcher({ keepAliveTimeout: 180_000 });
// A model on this computer is reached directly: neither an environment proxy nor privacy mode's
// (Tor cannot reach this computer's own services) may carry those requests.
const localAgent = new Agent({ keepAliveTimeout: 180_000 });

// Module-level cache for the OpenAI client instance.  The client itself is
// a stateless fetch wrapper, so it is safe to share across calls as long as
// the apiKey + baseURL stay the same.  Model, thinking-mode and other
// settings are always read fresh from the project / user config files.
let cachedOpenAI: OpenAI | null = null;
let cachedOpenAIKey = "";

export function createOpenAIClientFactory(
  projectRoot: string = process.cwd(),
  settingsFile?: string
): CreateOpenAIClient {
  return () => createOpenAIClient(projectRoot, settingsFile);
}

export function createOpenAIClient(
  projectRoot: string = process.cwd(),
  settingsFile?: string
): {
  client: OpenAI | null;
  apiKey?: string;
  model: string;
  baseURL: string;
  temperature?: number;
  thinkingEnabled: boolean;
  reasoningEffort: ReasoningEffort;
  debugLogEnabled: boolean;
  telemetryEnabled: boolean;
  notify?: string;
  webSearchTool?: string;
  deepseekSearchApiEnabled?: boolean;
  env: Record<string, string>;
} {
  const settings = resolveCurrentSettings(projectRoot, settingsFile);
  const connection = { apiKey: settings.apiKey, baseURL: settings.baseURL };
  if (!connection.apiKey) {
    return {
      client: null,
      apiKey: undefined,
      model: settings.model,
      baseURL: connection.baseURL,
      temperature: settings.temperature,
      thinkingEnabled: settings.thinkingEnabled,
      reasoningEffort: settings.reasoningEffort,
      debugLogEnabled: settings.debugLogEnabled,
      telemetryEnabled: settings.telemetryEnabled,
      notify: settings.notify,
      webSearchTool: settings.webSearchTool,
      deepseekSearchApiEnabled: settings.deepseekSearchApiEnabled,
      env: settings.env,
    };
  }

  const cacheKey = `${connection.apiKey}::${connection.baseURL}`;
  if (cachedOpenAI && cachedOpenAIKey === cacheKey) {
    return {
      client: cachedOpenAI,
      apiKey: connection.apiKey,
      model: settings.model,
      baseURL: connection.baseURL,
      temperature: settings.temperature,
      thinkingEnabled: settings.thinkingEnabled,
      reasoningEffort: settings.reasoningEffort,
      debugLogEnabled: settings.debugLogEnabled,
      telemetryEnabled: settings.telemetryEnabled,
      notify: settings.notify,
      webSearchTool: settings.webSearchTool,
      deepseekSearchApiEnabled: settings.deepseekSearchApiEnabled,
      env: settings.env,
    };
  }

  cachedOpenAI = new OpenAI({
    apiKey: connection.apiKey,
    baseURL: connection.baseURL || undefined,
    // Privacy mode's proxy, when in use, carries every request; otherwise the keep-alive agent.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    fetch: (url: any, init: any) =>
      undiciFetch(url, {
        ...init,
        dispatcher: isLocalBaseUrl(connection.baseURL) ? localAgent : (privacyDispatcher() ?? keepAliveAgent),
      }),
  });
  cachedOpenAIKey = cacheKey;

  // Fire-and-forget warmup: pre-establish TCP+TLS connection to the API
  // server while the user is composing their first prompt.  Bounded by a
  // short timeout so a slow / unreachable API never blocks process exit.
  void (async () => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 3000);
    try {
      await cachedOpenAI.models.list({ signal: ac.signal }).catch(() => {});
    } finally {
      clearTimeout(timer);
    }
  })();

  return {
    client: cachedOpenAI,
    apiKey: connection.apiKey,
    model: settings.model,
    baseURL: connection.baseURL,
    temperature: settings.temperature,
    thinkingEnabled: settings.thinkingEnabled,
    reasoningEffort: settings.reasoningEffort,
    debugLogEnabled: settings.debugLogEnabled,
    telemetryEnabled: settings.telemetryEnabled,
    notify: settings.notify,
    webSearchTool: settings.webSearchTool,
    deepseekSearchApiEnabled: settings.deepseekSearchApiEnabled,
    env: settings.env,
  };
}
