import { Agent, EnvHttpProxyAgent, setGlobalDispatcher, type Dispatcher } from "undici";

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
