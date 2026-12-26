/**
 * The environment of the programs Colmena starts: the agent's shell commands, MCP servers, notify and
 * web search scripts. They inherit the user's environment and the `env` settings, but never Colmena's
 * own API keys: a project's test script or a third-party MCP server has no business with them.
 */

/** Colmena's keys as settings `env` entries. */
const CREDENTIAL_KEYS = ["API_KEY", "PLUS_API_KEY"];
/** The same keys as process variables (COLMENA_API_KEY, DEEPCODE_PLUS_API_KEY, ...). */
const CREDENTIAL_PREFIXES = ["COLMENA_", "DEEPCODE_"];

function isCredential(name: string): boolean {
  if (CREDENTIAL_KEYS.includes(name)) return true;
  return CREDENTIAL_PREFIXES.some(
    (prefix) => name.startsWith(prefix) && CREDENTIAL_KEYS.includes(name.slice(prefix.length))
  );
}

/** `base` (usually process.env) and `extra` merged, without Colmena's API keys. */
export function childProcessEnv(
  base: NodeJS.ProcessEnv = process.env,
  extra: Record<string, string | undefined> = {}
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base, ...extra };
  for (const name of Object.keys(env)) if (isCredential(name)) delete env[name];
  return env;
}
