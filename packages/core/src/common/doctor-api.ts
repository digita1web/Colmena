import { t } from "./i18n";
import OpenAI from "openai";
import { Agent, fetch as undiciFetch, ProxyAgent, Socks5ProxyAgent, type Dispatcher } from "undici";
import { isLocalBaseUrl } from "./local-models";
import { createDispatcher, parsePrivacyProxy } from "./network-dispatcher";

export type ModelsProbe = {
  outcome: "available" | "authentication" | "forbidden" | "unavailable";
  detail: string;
  modelListed?: boolean;
  httpStatus?: number;
};

export function describeNetworkError(error: unknown): string {
  let current = error;
  const codes: string[] = [];
  for (let depth = 0; depth < 6 && current && typeof current === "object"; depth++) {
    const record = current as { code?: string; name?: string; cause?: unknown };
    codes.push(record.code ?? "", record.name ?? "");
    current = record.cause;
  }
  if (codes.some((code) => /Timeout|TIMEOUT|ETIMEDOUT|AbortError/i.test(code))) return t("settingsDoctor.timeout");
  if (codes.some((code) => /ENOTFOUND|EAI_AGAIN/.test(code))) return t("settingsDoctor.dns");
  if (codes.some((code) => /CERT|TLS|SSL|SELF_SIGNED/.test(code))) return t("settingsDoctor.tls");
  if (codes.some((code) => /ECONNREFUSED/.test(code))) return t("settingsDoctor.refused");
  if (codes.some((code) => /ECONNRESET|EPIPE|UND_ERR_SOCKET/.test(code))) return t("settingsDoctor.reset");
  return t("settingsDoctor.cannotConnect");
}

/** Isolated from the normal client's warmup and cache. */
export async function probeModels(options: {
  apiKey: string;
  baseURL: string;
  model: string;
  timeoutMs?: number;
}): Promise<ModelsProbe> {
  // A model on this computer is probed directly, as Colmena reaches it: no proxy can carry that.
  const agent: Dispatcher = isLocalBaseUrl(options.baseURL) ? new Agent() : createDispatcher();
  const timeout = options.timeoutMs ?? 10_000;
  const client = new OpenAI({
    apiKey: options.apiKey,
    baseURL: options.baseURL,
    maxRetries: 0,
    timeout,
    fetch: (url, init) =>
      undiciFetch(typeof url === "string" || url instanceof URL ? url : url.url, {
        ...init,
        dispatcher: agent,
        redirect: "manual",
      } as Parameters<typeof undiciFetch>[1]) as unknown as Promise<Response>,
  });
  const signal = AbortSignal.timeout(timeout);
  let responseStatus: number | undefined;
  try {
    // SDK Page normalizes a missing `data` field to []; inspect the wire response
    // so an HTML login page or malformed JSON object cannot pass authentication.
    const response = await client.models.list({ signal }).asResponse();
    responseStatus = response.status;
    const data: unknown = await response.json();
    const models: unknown = data && typeof data === "object" ? (data as Record<string, unknown>)["data"] : undefined;
    if (!Array.isArray(models) || models.some((item) => !item || typeof item.id !== "string"))
      return {
        outcome: "unavailable",
        httpStatus: response.status,
        detail: t("settingsDoctor.unexpected"),
      };
    return {
      outcome: "available",
      httpStatus: response.status,
      modelListed: models.some((item) => item.id === options.model),
      detail: t("settingsDoctor.available"),
    };
  } catch (error) {
    if (signal.aborted || error instanceof OpenAI.APIConnectionTimeoutError)
      return {
        outcome: "unavailable",
        httpStatus: responseStatus,
        detail: t("settingsDoctor.timeout"),
      };
    if (error instanceof OpenAI.APIError && error.status) {
      const status = error.status;
      const detail =
        status === 401
          ? t("settingsDoctor.auth")
          : status === 403
            ? t("settingsDoctor.forbidden")
            : status === 404 || status === 405
              ? t("settingsDoctor.noModels")
              : status === 429
                ? t("settingsDoctor.rateLimit")
                : status >= 500
                  ? t("settingsDoctor.serverError")
                  : status >= 300 && status < 400
                    ? t("settingsDoctor.redirected")
                    : t("settingsDoctor.failed");
      return {
        outcome: status === 401 ? "authentication" : status === 403 ? "forbidden" : "unavailable",
        httpStatus: status,
        detail: `HTTP ${status}: ${detail}`,
      };
    }
    return {
      outcome: "unavailable",
      httpStatus: responseStatus,
      detail: error instanceof SyntaxError ? t("settingsDoctor.badJson") : describeNetworkError(error),
    };
  } finally {
    await agent.destroy();
  }
}

export type ExitProbe = { outcome: "ok"; ip: string; tor: boolean } | { outcome: "failed"; detail: string };

/**
 * The address the provider sees when Colmena goes through privacy mode's proxy. Asked to the Tor
 * Project's own check service, through the same proxy, only when the user runs --doctor.
 */
export async function probeExitAddress(proxyValue: string, timeoutMs = 20_000): Promise<ExitProbe> {
  let agent: Dispatcher | null = null;
  try {
    const proxy = parsePrivacyProxy(proxyValue);
    agent = proxy.kind === "socks5" ? new Socks5ProxyAgent(proxy.url) : new ProxyAgent(proxy.url);
    const response = await undiciFetch("https://check.torproject.org/api/ip", {
      dispatcher: agent,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = (await response.json()) as { IsTor?: unknown; IP?: unknown };
    if (typeof data.IP !== "string") return { outcome: "failed", detail: "unexpected answer" };
    return { outcome: "ok", ip: data.IP, tor: data.IsTor === true };
  } catch (error) {
    return { outcome: "failed", detail: error instanceof Error ? error.message : String(error) };
  } finally {
    await agent?.destroy().catch(() => {});
  }
}
