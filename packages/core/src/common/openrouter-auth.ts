/**
 * Connecting Colmena to OpenRouter without copying a key by hand, as Cline does, plus the safeguards
 * OpenRouter's docs recommend: PKCE (S256) so an intercepted code is useless without the verifier,
 * and a `state` value so only the sign-in Colmena started is accepted.
 *
 * The browser opens openrouter.ai/auth; after the user signs in, OpenRouter redirects to a one-time
 * listener on localhost with a code, which is exchanged for a key the user controls (and can limit
 * or revoke on openrouter.ai). The key goes straight into the user's settings file; it is never
 * logged, shown, or sent anywhere but OpenRouter.
 *
 * Docs: https://openrouter.ai/docs/use-cases/oauth-pkce
 */
import crypto from "crypto";
import { createServer, type Server } from "http";
import type { AddressInfo } from "net";
import { getUserSettingsPath, readEditableSettings, writeSettingsFile } from "../settings";

export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
export const OPENROUTER_AUTH_URL = "https://openrouter.ai/auth";
export const OPENROUTER_KEYS_URL = "https://openrouter.ai/api/v1/auth/keys";
export const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";
/** A sensible first model: strong at code and tool use. The user can pick any other. */
export const OPENROUTER_DEFAULT_MODEL = "anthropic/claude-sonnet-4.5";

const CALLBACK_PATH = "/callback";
const SIGN_IN_TIMEOUT_MS = 5 * 60_000;

function base64url(buffer: Buffer): string {
  return buffer.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A fresh PKCE pair: the verifier stays in memory, only the challenge travels in the URL. */
export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = base64url(crypto.randomBytes(32));
  const challenge = base64url(crypto.createHash("sha256").update(verifier).digest());
  return { verifier, challenge };
}

export function buildOpenRouterAuthUrl(options: { callbackUrl: string; challenge: string; state: string }): URL {
  const url = new URL(OPENROUTER_AUTH_URL);
  url.searchParams.set("callback_url", options.callbackUrl);
  url.searchParams.set("code_challenge", options.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", options.state);
  url.searchParams.set("key_label", "Colmena");
  return url;
}

type Fetch = typeof fetch;

/** Exchanges the one-time code (valid 10 minutes) for the user's key. */
export async function exchangeOpenRouterCode(
  code: string,
  verifier: string,
  signal?: AbortSignal,
  fetchImpl: Fetch = fetch
): Promise<string> {
  const response = await fetchImpl(OPENROUTER_KEYS_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: "S256" }),
    signal,
  });
  if (!response.ok) throw new Error(`OpenRouter did not issue a key (HTTP ${response.status}).`);
  const data = (await response.json()) as { key?: unknown };
  if (typeof data.key !== "string" || !data.key.trim()) throw new Error("OpenRouter's answer had no key.");
  return data.key.trim();
}

const PAGE = (title: string, message: string) =>
  `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${title}</title></head>` +
  `<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem">` +
  `<h1 style="font-size:1.4rem">${title}</h1><p>${message}</p></body></html>`;

export type OpenRouterSignIn = {
  /** The page to open in the browser. */
  url: URL;
  /** Resolves with the key once the user signed in and the code was exchanged. */
  key: Promise<string>;
  cancel: () => void;
};

/**
 * Starts the sign-in: a one-time listener on localhost (any free port, as OpenRouter allows), the
 * PKCE pair and the state. The caller opens `url` (VS Code's openExternal, or the terminal's
 * browser opener) and awaits `key`.
 */
export async function startOpenRouterSignIn(
  options: { signal?: AbortSignal; timeoutMs?: number; fetchImpl?: Fetch } = {}
): Promise<OpenRouterSignIn> {
  const { verifier, challenge } = createPkcePair();
  const state = base64url(crypto.randomBytes(16));
  let resolveCode!: (code: string) => void;
  let rejectCode!: (error: Error) => void;
  const code = new Promise<string>((resolve, reject) => {
    resolveCode = resolve;
    rejectCode = reject;
  });
  code.catch(() => {});
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname !== CALLBACK_PATH) {
      res.writeHead(404).end();
      return;
    }
    // Compared in constant time; any other request (another tab, a forged link) is turned away.
    const given = Buffer.from(url.searchParams.get("state") ?? "");
    const expected = Buffer.from(state);
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
      res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
      res.end(PAGE("No se pudo conectar", "Esta respuesta no corresponde a la conexión que pidió Colmena."));
      return;
    }
    const received = url.searchParams.get("code");
    if (!received) {
      res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
      res.end(PAGE("No se pudo conectar", "OpenRouter no autorizó la conexión. Puedes cerrar esta pestaña."));
      rejectCode(new Error("OpenRouter did not authorize the connection."));
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(PAGE("Listo", "Colmena ya está conectada a OpenRouter. Puedes cerrar esta pestaña y volver."));
    resolveCode(received);
  });
  const port = await new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    // "localhost", as OpenRouter's docs name it; the browser finds it over IPv4 or IPv6.
    server.listen(0, "localhost", () => {
      server.off("error", reject);
      resolve((server.address() as AddressInfo).port);
    });
  });
  const close = () => {
    clearTimeout(timer);
    server.closeAllConnections();
    server.close();
  };
  const timer = setTimeout(
    () => rejectCode(new Error("The OpenRouter sign-in was not completed in time.")),
    options.timeoutMs ?? SIGN_IN_TIMEOUT_MS
  );
  const onAbort = () => rejectCode(new Error("The OpenRouter sign-in was cancelled."));
  options.signal?.addEventListener("abort", onAbort, { once: true });
  const key = code
    .then((received) => exchangeOpenRouterCode(received, verifier, options.signal, options.fetchImpl))
    .finally(() => {
      close();
      options.signal?.removeEventListener("abort", onAbort);
    });
  key.catch(() => {});
  return {
    url: buildOpenRouterAuthUrl({ callbackUrl: `http://localhost:${port}${CALLBACK_PATH}`, challenge, state }),
    key,
    cancel: () => rejectCode(new Error("The OpenRouter sign-in was cancelled.")),
  };
}

export type OpenRouterModel = {
  id: string;
  name: string;
  contextLength: number | null;
  /** USD per million tokens, when OpenRouter publishes it. */
  promptPrice: number | null;
  completionPrice: number | null;
};

/** Models that can use tools (Colmena's agent needs them), most widely known first as OpenRouter lists them. */
export async function listOpenRouterModels(signal?: AbortSignal, fetchImpl: Fetch = fetch): Promise<OpenRouterModel[]> {
  const response = await fetchImpl(OPENROUTER_MODELS_URL, { signal });
  if (!response.ok) throw new Error(`OpenRouter's model list failed (HTTP ${response.status}).`);
  const data = (await response.json()) as { data?: unknown };
  if (!Array.isArray(data.data)) return [];
  const perMillion = (value: unknown) => {
    const number = typeof value === "string" || typeof value === "number" ? Number(value) : NaN;
    return Number.isFinite(number) && number >= 0 ? Math.round(number * 1_000_000 * 100) / 100 : null;
  };
  const models: OpenRouterModel[] = [];
  for (const item of data.data) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (typeof record.id !== "string" || !record.id) continue;
    const parameters = Array.isArray(record.supported_parameters) ? record.supported_parameters : [];
    if (!parameters.includes("tools")) continue;
    const pricing = (record.pricing ?? {}) as Record<string, unknown>;
    models.push({
      id: record.id,
      name: typeof record.name === "string" && record.name ? record.name : record.id,
      contextLength: typeof record.context_length === "number" ? record.context_length : null,
      promptPrice: perMillion(pricing.prompt),
      completionPrice: perMillion(pricing.completion),
    });
  }
  return models;
}

export type ProviderConnection = { provider: "openrouter" | "deepseek"; apiKey: string; model: string };

const DEEPSEEK_BASE_URL = "https://api.deepseek.com";

/**
 * Saves the connection in the user's settings (never a project's): the address, the key and the
 * model, replacing the previous ones. Other settings are kept.
 */
export function writeProviderConnection(
  connection: ProviderConnection,
  settingsPath: string = getUserSettingsPath()
): void {
  const apiKey = connection.apiKey.trim();
  if (!apiKey || /[\s\p{Cc}]/u.test(apiKey)) throw new Error("The API key is empty or malformed.");
  const model = connection.model.trim();
  if (!model) throw new Error("A model is required.");
  const settings = readEditableSettings(settingsPath);
  settings.env = {
    ...settings.env,
    BASE_URL: connection.provider === "openrouter" ? OPENROUTER_BASE_URL : DEEPSEEK_BASE_URL,
    API_KEY: apiKey,
    MODEL: model,
  };
  writeSettingsFile(settingsPath, settings);
}

/** Whether the configured address is OpenRouter. */
export function isOpenRouterBaseUrl(baseURL: string | undefined): boolean {
  try {
    return new URL(baseURL ?? "").hostname === "openrouter.ai";
  } catch {
    return false;
  }
}
