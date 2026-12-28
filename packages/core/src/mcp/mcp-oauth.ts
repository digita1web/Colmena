/**
 * Browser sign-in (OAuth) for remote MCP servers. The official MCP client runs discovery, client
 * registration, PKCE, the code exchange and token refresh; this file supplies what it leaves to the
 * app: where the data is kept, the local callback that receives the code, the `state` check and the
 * browser. Colmena never opens a browser unless the user asked to sign in.
 */
import { childProcessEnv } from "../common/child-env";
import { spawn } from "child_process";
import { randomBytes, timingSafeEqual } from "crypto";
import { createServer, type Server } from "http";
import type { AddressInfo } from "net";
import type { OAuthClientMetadata, OAuthClientProvider } from "@modelcontextprotocol/client";
import { mcpAuthKey, type McpAuthRecord, type McpAuthStore } from "./mcp-auth-store";
import { resolveExecutable } from "../common/executable";

type Tokens = Parameters<OAuthClientProvider["saveTokens"]>[0];
type ClientInformation = NonNullable<Parameters<NonNullable<OAuthClientProvider["saveClientInformation"]>>[0]>;
type DiscoveryState = NonNullable<Parameters<NonNullable<OAuthClientProvider["saveDiscoveryState"]>>[0]>;

/** Port of the local callback when none was saved for the server. */
export const DEFAULT_OAUTH_CALLBACK_PORT = 33418;
const CALLBACK_PATH = "/callback";

/** Raised when a server needs a sign-in and the user did not ask for one. */
export class McpAuthRequiredError extends Error {
  constructor(serverName: string) {
    super(`MCP server "${serverName}" needs you to sign in. Open /mcp and press Enter on it.`);
    this.name = "McpAuthRequiredError";
  }
}

export class ColmenaOAuthProvider implements OAuthClientProvider {
  private readonly key: string;
  private currentState: string | undefined;
  private port: number;
  /** Set when the server asked for a sign-in, so the caller can tell "needs sign-in" from other errors. */
  authorizationRequested = false;

  constructor(
    private readonly serverName: string,
    serverUrl: string,
    private readonly store: McpAuthStore,
    private readonly options: {
      /** Whether the user asked to sign in now; otherwise a needed sign-in is reported, not started. */
      interactive: boolean;
      /** Opens the sign-in page; also receives the address so it can be shown. */
      openAuthorizationUrl?: (url: URL) => void;
    }
  ) {
    this.key = mcpAuthKey(serverUrl);
    const saved = this.record().redirectPort;
    this.port = typeof saved === "number" && Number.isInteger(saved) ? saved : DEFAULT_OAUTH_CALLBACK_PORT;
  }

  private record(): McpAuthRecord {
    return this.store.read(this.key) ?? {};
  }

  private update(changes: McpAuthRecord): void {
    const next = { ...this.record(), ...changes };
    for (const [field, value] of Object.entries(next)) if (value === undefined) delete next[field];
    this.store.write(this.key, next);
  }

  /** The port the local callback listens on; a new port means the client must register again. */
  get callbackPort(): number {
    return this.port;
  }

  useCallbackPort(port: number): void {
    if (port === this.port && this.record().redirectPort === port) return;
    const changed = port !== this.port;
    this.port = port;
    this.update({ redirectPort: port, ...(changed ? { clientInformation: undefined } : {}) });
  }

  get redirectUrl(): string {
    return `http://127.0.0.1:${this.port}${CALLBACK_PATH}`;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "Colmena",
      redirect_uris: [this.redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      application_type: "native",
    } as OAuthClientMetadata;
  }

  state(): string {
    this.currentState = randomBytes(32).toString("hex");
    return this.currentState;
  }

  /** Whether `received` is the state of the sign-in in progress, compared in constant time. */
  stateMatches(received: string | null): boolean {
    if (!this.currentState || !received) return false;
    const expected = Buffer.from(this.currentState);
    const actual = Buffer.from(received);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }

  clientInformation(): ClientInformation | undefined {
    return this.record().clientInformation as ClientInformation | undefined;
  }

  saveClientInformation(clientInformation: ClientInformation): void {
    this.update({ clientInformation });
  }

  tokens(): Tokens | undefined {
    return this.record().tokens as Tokens | undefined;
  }

  saveTokens(tokens: Tokens): void {
    this.update({ tokens, codeVerifier: undefined });
  }

  redirectToAuthorization(authorizationUrl: URL): void {
    this.authorizationRequested = true;
    if (!this.options.interactive) throw new McpAuthRequiredError(this.serverName);
    this.options.openAuthorizationUrl?.(authorizationUrl);
  }

  saveCodeVerifier(codeVerifier: string): void {
    this.update({ codeVerifier });
  }

  codeVerifier(): string {
    const verifier = this.record().codeVerifier;
    if (typeof verifier !== "string") throw new Error(`No sign-in in progress for MCP server "${this.serverName}".`);
    return verifier;
  }

  saveDiscoveryState(state: DiscoveryState): void {
    this.update({ discoveryState: state });
  }

  discoveryState(): DiscoveryState | undefined {
    return this.record().discoveryState as DiscoveryState | undefined;
  }

  invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery"): void {
    if (scope === "all") {
      this.store.remove(this.key);
      return;
    }
    const field = {
      client: "clientInformation",
      tokens: "tokens",
      verifier: "codeVerifier",
      discovery: "discoveryState",
    }[scope];
    this.update({ [field]: undefined });
  }

  /** Forgets everything saved for this server: the next connection signs in again. */
  signOut(): void {
    this.store.remove(this.key);
  }
}

const PAGE = (title: string, message: string) =>
  `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${title}</title></head>` +
  `<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem">` +
  `<h1 style="font-size:1.4rem">${title}</h1><p>${message}</p></body></html>`;

export type OAuthCallbackListener = {
  port: number;
  /** Resolves with the callback parameters once a request with the right state arrives. */
  result: Promise<URLSearchParams>;
  close: () => void;
};

/**
 * Listens on 127.0.0.1 for the browser's return. Only a request whose `state` matches is accepted;
 * the error text from the authorization server is never shown, as the MCP client docs advise.
 */
export async function startOAuthCallbackListener(
  preferredPort: number,
  provider: Pick<ColmenaOAuthProvider, "stateMatches">,
  timeoutMs: number
): Promise<OAuthCallbackListener> {
  let resolveResult!: (params: URLSearchParams) => void;
  let rejectResult!: (error: Error) => void;
  const result = new Promise<URLSearchParams>((resolve, reject) => {
    resolveResult = resolve;
    rejectResult = reject;
  });
  result.catch(() => {});
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== CALLBACK_PATH) {
      res.writeHead(404).end();
      return;
    }
    if (!provider.stateMatches(url.searchParams.get("state"))) {
      res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        PAGE(
          "No se pudo iniciar sesión",
          "La respuesta no corresponde al inicio de sesión que pidió Colmena. Vuelve a intentarlo desde /mcp."
        )
      );
      return;
    }
    if (url.searchParams.get("error") || !url.searchParams.get("code")) {
      res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        PAGE(
          "No se pudo iniciar sesión",
          "El servicio no autorizó el acceso. Puedes cerrar esta pestaña y volver a intentarlo desde /mcp."
        )
      );
      rejectResult(new Error("The authorization server did not grant access."));
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(PAGE("Listo", "Colmena ya tiene acceso. Puedes cerrar esta pestaña y volver a la terminal."));
    resolveResult(url.searchParams);
  });
  const listen = (port: number) =>
    new Promise<number>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => {
        server.off("error", reject);
        resolve((server.address() as AddressInfo).port);
      });
    });
  let port: number;
  try {
    port = await listen(preferredPort);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    port = await listen(0);
  }
  const timer = setTimeout(() => rejectResult(new Error("The sign-in was not completed in time.")), timeoutMs);
  const close = () => {
    clearTimeout(timer);
    server.closeAllConnections();
    server.close();
  };
  void result.finally(close).catch(() => {});
  return { port, result, close };
}

/** Opens the address in the default browser without a shell, so the URL is never interpreted. */
export function openInBrowser(url: URL): void {
  const target = url.toString();
  const [command, args] =
    process.platform === "darwin"
      ? ["open", [target]]
      : process.platform === "win32"
        ? ["rundll32", ["url.dll,FileProtocolHandler", target]]
        : ["xdg-open", [target]];
  try {
    const child = spawn(resolveExecutable(command), args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      env: childProcessEnv(process.env),
    });
    child.on("error", () => {});
    child.unref();
  } catch {
    // The address is also shown to the user, who can open it by hand.
  }
}
