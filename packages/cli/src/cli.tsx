import { parseArguments } from "./cli-args";
import { getPackageJson } from "./utils/package";

async function main(): Promise<void> {
  // Before any request: honor HTTPS_PROXY / HTTP_PROXY / NO_PROXY for every connection.
  const { routeThroughEnvironmentProxy } = await import("colmena-core/common/network-dispatcher");
  routeThroughEnvironmentProxy();
  const parsed = await parseArguments();
  if (parsed.version || parsed.help) return;
  applyRunOverrides(parsed);
  if (parsed.doctor) {
    const { runDoctor } = await import("./doctor");
    process.exitCode = await runDoctor({ settingsFile: parsed.settingsFile });
    return;
  }
  if (parsed.openrouter !== undefined) {
    const { runOpenRouterSetup } = await import("./openrouter-setup");
    process.exitCode = await runOpenRouterSetup(parsed.openrouter);
    return;
  }
  if (parsed.local !== undefined) {
    const { runLocalSetup } = await import("./local-setup");
    process.exitCode = await runLocalSetup(parsed.local);
    return;
  }
  const { runCliApp } = await import("./cli-app");
  await runCliApp(parsed, await getPackageJson());
}

/**
 * --model and --effort hold for this run only: they go in the environment variables settings already
 * read first (COLMENA_MODEL, COLMENA_THINKING_ENABLED, COLMENA_REASONING_EFFORT), so nothing is saved.
 */
export function applyRunOverrides(
  parsed: { model?: string; effort?: string },
  env: NodeJS.ProcessEnv = process.env
): void {
  if (parsed.model) env.COLMENA_MODEL = parsed.model;
  if (parsed.effort === "off") env.COLMENA_THINKING_ENABLED = "false";
  else if (parsed.effort) {
    env.COLMENA_THINKING_ENABLED = "true";
    env.COLMENA_REASONING_EFFORT = parsed.effort;
  }
}

if (!process.env.COLMENA_NO_MAIN) void main();
