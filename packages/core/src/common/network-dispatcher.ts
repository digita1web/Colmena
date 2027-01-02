import crypto from "crypto";
import { Agent, EnvHttpProxyAgent, ProxyAgent, Socks5ProxyAgent, setGlobalDispatcher, type Dispatcher } from "undici";

/**
 * Outgoing HTTP connections follow the proxy configured in the environment, like curl and most CLIs:
 * HTTPS_PROXY / HTTP_PROXY (either case), with NO_PROXY exclusions. Without a proxy they connect
 * directly. Node's fetch ignores these variables unless NODE_USE_ENV_PROXY is set, so behind a
 * proxy every request would otherwise time out.
 */

type Env = Record<string, string | undefined>;

function read(env: Env, name: string): string | undefined {
  const value = env[name] ?? env[name.toLowerCase()];
  return value?.trim() || undefined;
}

export function proxySettingsFromEnv(env: Env = process.env) {
  const httpProxy = read(env, "HTTP_PROXY");
  const httpsProxy = read(env, "HTTPS_PROXY") ?? httpProxy;
  return { httpProxy, httpsProxy, noProxy: read(env, "NO_PROXY") };
}

export function hasProxyEnv(env: Env = process.env): boolean {
  const { httpProxy, httpsProxy } = proxySettingsFromEnv(env);
  return Boolean(httpProxy || httpsProxy);
}

/** A dispatcher with the given agent options that goes through the environment's proxy when one is set. */
export function createDispatcher(options: Agent.Options = {}, env: Env = process.env): Dispatcher {
  // Privacy mode's proxy wins over everything: nothing may go out around it. A dispatcher of its own,
  // since callers close theirs (MCP connections, the doctor) and the shared one must stay open.
  if (privacyProxy) return privacyProxy.make();
  if (!hasProxyEnv(env)) {
    return new Agent(options);
  }
  const { httpProxy, httpsProxy, noProxy } = proxySettingsFromEnv(env);
  // Pass every value, even empty: undici otherwise falls back to process.env for the missing ones.
  return new EnvHttpProxyAgent({
    ...options,
    httpProxy: httpProxy ?? "",
    httpsProxy: httpsProxy ?? "",
    noProxy: noProxy ?? "",
  });
}

/**
 * Routes requests that use the default dispatcher (global fetch, MCP, web search) through the
 * environment's proxy. Returns true when a proxy was configured.
 */
export function routeThroughEnvironmentProxy(env: Env = process.env): boolean {
  if (!hasProxyEnv(env)) {
    return false;
  }
  setGlobalDispatcher(createDispatcher({}, env));
  return true;
}

/**
 * Privacy mode's proxy: every connection Colmena makes goes through it, or does not go at all. A
 * SOCKS5 proxy such as Tor gets the server's name, never an address resolved on this computer, so
 * the DNS lookup does not leak either. Each run of Colmena uses its own SOCKS user name, so Tor (with
 * IsolateSOCKSAuth, on by default) keeps Colmena on circuits of its own. undici's Socks5ProxyAgent and
 * ProxyAgent do the protocol work. Only the user's own settings can set it: a project could otherwise
 * send the user's traffic to a server of its choosing.
 */
export type PrivacyProxy = { url: string; kind: "socks5" | "http" };

export function parsePrivacyProxy(value: string): PrivacyProxy {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error(`privacy.proxy is not a valid URL: ${value}`);
  }
  const protocol = url.protocol.toLowerCase();
  if (!url.hostname) throw new Error(`privacy.proxy has no host: ${value}`);
  if (protocol === "socks5:" || protocol === "socks5h:" || protocol === "socks:") {
    // socks5h (remote DNS) is what undici always does; it takes the plain scheme.
    url.protocol = "socks5:";
    if (!url.port) url.port = "1080";
    return { url: url.toString().replace(/\/$/, ""), kind: "socks5" };
  }
  if (protocol === "http:" || protocol === "https:") return { url: url.toString().replace(/\/$/, ""), kind: "http" };
  throw new Error(`privacy.proxy must start with socks5://, socks5h://, http:// or https://: ${value}`);
}

let privacyProxy: { url: string; dispatcher: Dispatcher; make: () => Dispatcher } | null = null;
const isolationUser = `colmena-${crypto.randomBytes(8).toString("hex")}`;

/** The dispatcher of the privacy proxy, when one is in use. */
export function privacyDispatcher(): Dispatcher | null {
  return privacyProxy?.dispatcher ?? null;
}

/**
 * Routes every connection through `value`, or back to the environment's proxy when null. Returns the
 * proxy in use; throws on a value that cannot be used, so a caller can refuse to send instead.
 */
export function setPrivacyProxy(value: string | null | undefined, env: Env = process.env): PrivacyProxy | null {
  if (!value) {
    if (privacyProxy) {
      privacyProxy = null;
      setGlobalDispatcher(createDispatcher({}, env));
    }
    return null;
  }
  const proxy = parsePrivacyProxy(value);
  if (privacyProxy?.url === proxy.url) return proxy;
  const own = new URL(proxy.url).username !== "";
  const make = (): Dispatcher =>
    proxy.kind === "socks5"
      ? new Socks5ProxyAgent(proxy.url, own ? {} : { username: isolationUser, password: "colmena" })
      : new ProxyAgent(proxy.url);
  const dispatcher = make();
  privacyProxy = { url: proxy.url, dispatcher, make };
  setGlobalDispatcher(dispatcher);
  return proxy;
}
