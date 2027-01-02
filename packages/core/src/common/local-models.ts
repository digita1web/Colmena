import fs from "fs";
import path from "path";
import { isIPv4 } from "net";
/**
 * Models that run on this computer, through Ollama or LM Studio: nothing leaves it. Colmena finds
 * which of them is running and its models, checks the two things that make a local model useless
 * for an agent without saying so, and saves the connection in the user's settings.
 *
 * - The context the model was loaded with. Colmena's instructions and tools take about 10,000
 *   tokens, and Ollama loads models with 4096 by default: it would cut the start of every request,
 *   tools included, without an error. Ollama reports the loaded context in /api/ps, LM Studio in
 *   /api/v1/models (loaded_instances[].config.context_length).
 * - Whether the model can call tools (Ollama's capabilities in /api/show). Without them it can only
 *   chat, not read, edit or run anything.
 *
 * The design follows Codex's --oss (codex-rs/utils/oss, ollama and lmstudio crates): the same ports,
 * the same endpoints to probe, and a model pulled or loaded only by the user's own tool.
 * docs/investigacion/modelos-locales.md has the research.
 */
import { fetch as undiciFetch, Agent } from "undici";
import { getUserSettingsPath, readEditableSettings, writeSettingsFile } from "../settings";

export type LocalServerKind = "ollama" | "lmstudio";

export type LocalModel = {
  name: string;
  /** The context it is loaded with now, when the server says; null when not loaded or unknown. */
  loadedContext: number | null;
  /** The most the model supports, when the server says. */
  maxContext: number | null;
  /** Whether it can call tools; null when the server does not say. */
  tools: boolean | null;
};

export type LocalServer = { kind: LocalServerKind; baseURL: string; models: LocalModel[] };

export const LOCAL_SERVERS: ReadonlyArray<{ kind: LocalServerKind; root: string }> = [
  { kind: "ollama", root: "http://127.0.0.1:11434" },
  { kind: "lmstudio", root: "http://127.0.0.1:1234" },
];

/** Colmena's instructions and tools take about 10,000 tokens; this leaves room to work. */
export const MIN_LOCAL_CONTEXT = 16_384;

/** The key a local server ignores; Colmena needs one set to build its client. */
export const LOCAL_API_KEY = "local";

// Straight to this computer: a proxy in the environment or privacy mode's must not carry these.
const direct = new Agent({ connect: { timeout: 1500 } });

async function getJson(url: string, init: { method?: string; body?: unknown; timeoutMs?: number } = {}) {
  const response = await undiciFetch(url, {
    method: init.method ?? "GET",
    headers: init.body === undefined ? undefined : { "content-type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    dispatcher: direct,
    signal: AbortSignal.timeout(init.timeoutMs ?? 3000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as Record<string, unknown>;
}

const num = (value: unknown): number | null => (typeof value === "number" && value > 0 ? value : null);

async function ollamaModels(root: string): Promise<LocalModel[]> {
  const tags = await getJson(`${root}/api/tags`);
  const names = (Array.isArray(tags.models) ? tags.models : [])
    .map((model) => (model as { name?: unknown }).name)
    .filter((name): name is string => typeof name === "string");
  let loaded = new Map<string, number>();
  try {
    const ps = await getJson(`${root}/api/ps`);
    loaded = new Map(
      (Array.isArray(ps.models) ? ps.models : []).flatMap((model) => {
        const { name, context_length } = model as { name?: unknown; context_length?: unknown };
        const context = num(context_length);
        return typeof name === "string" && context ? [[name, context] as [string, number]] : [];
      })
    );
  } catch {
    // Older servers: the loaded context stays unknown.
  }
  return Promise.all(
    names.map(async (name) => {
      let maxContext: number | null = null;
      let tools: boolean | null = null;
      try {
        const show = await getJson(`${root}/api/show`, { method: "POST", body: { model: name } });
        const info = (show.model_info ?? {}) as Record<string, unknown>;
        const key = Object.keys(info).find((entry) => entry.endsWith(".context_length"));
        maxContext = key ? num(info[key]) : null;
        if (Array.isArray(show.capabilities)) tools = show.capabilities.includes("tools");
      } catch {
        // Shown without the details.
      }
      return { name, loadedContext: loaded.get(name) ?? null, maxContext, tools };
    })
  );
}

async function lmstudioModels(root: string): Promise<LocalModel[]> {
  try {
    const list = await getJson(`${root}/api/v1/models`);
    return (Array.isArray(list.models) ? list.models : [])
      .map((entry) => entry as Record<string, unknown>)
      .filter((entry) => entry.type === undefined || entry.type === "llm")
      .map((entry) => {
        const instances = Array.isArray(entry.loaded_instances) ? entry.loaded_instances : [];
        const config = ((instances[0] as { config?: unknown } | undefined)?.config ?? {}) as {
          context_length?: unknown;
        };
        const capabilities = entry.capabilities as { trained_for_tool_use?: unknown } | undefined;
        return {
          name: String(entry.key ?? entry.id ?? ""),
          loadedContext: num(config.context_length),
          maxContext: num(entry.max_context_length),
          tools: typeof capabilities?.trained_for_tool_use === "boolean" ? capabilities.trained_for_tool_use : null,
        };
      })
      .filter((model) => model.name);
  } catch {
    // Older LM Studio: only the OpenAI-compatible list, without details.
    const list = await getJson(`${root}/v1/models`);
    return (Array.isArray(list.data) ? list.data : [])
      .map((entry) => (entry as { id?: unknown }).id)
      .filter((id): id is string => typeof id === "string" && !/embed/i.test(id))
      .map((name) => ({ name, loadedContext: null, maxContext: null, tools: null }));
  }
}

/** The local servers running now, with their models. One that does not answer is left out. */
export async function detectLocalServers(
  servers: ReadonlyArray<{ kind: LocalServerKind; root: string }> = LOCAL_SERVERS
): Promise<LocalServer[]> {
  const found = await Promise.all(
    servers.map(async ({ kind, root }) => {
      try {
        const models = kind === "ollama" ? await ollamaModels(root) : await lmstudioModels(root);
        return { kind, baseURL: `${root}/v1`, models } satisfies LocalServer;
      } catch {
        return null;
      }
    })
  );
  return found.filter((server): server is LocalServer => server !== null);
}

/**
 * Loads an Ollama model now, so its context can be read: Ollama loads a model with an empty request
 * and reports the context it used. Returns that context, or null.
 */
export async function loadOllamaModel(root: string, model: string): Promise<number | null> {
  try {
    await getJson(`${root}/api/generate`, { method: "POST", body: { model }, timeoutMs: 120_000 });
    const models = await ollamaModels(root);
    return models.find((entry) => entry.name === model)?.loadedContext ?? null;
  } catch {
    return null;
  }
}

export type LocalProblem = "context-small" | "context-unknown" | "no-tools";

/** What would keep the model from working as an agent. */
export function localModelProblems(model: LocalModel): LocalProblem[] {
  const problems: LocalProblem[] = [];
  if (model.tools === false) problems.push("no-tools");
  if (model.loadedContext === null) problems.push("context-unknown");
  else if (model.loadedContext < MIN_LOCAL_CONTEXT) problems.push("context-small");
  return problems;
}

export type OllamaInstall = {
  /** Ollama is on this computer, running or not. */
  installed: boolean;
  /** Linux: it runs as a system service, started and stopped with systemctl. */
  service: boolean;
};

const OLLAMA_SERVICE_FILES = [
  "/etc/systemd/system/ollama.service",
  "/usr/lib/systemd/system/ollama.service",
  "/lib/systemd/system/ollama.service",
];

/** Whether Ollama is installed, so a stopped Ollama is told apart from a missing one. */
export function findOllama(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  exists: (file: string) => boolean = fs.existsSync
): OllamaInstall {
  if (platform === "win32") {
    const app = env.LOCALAPPDATA ? path.win32.join(env.LOCALAPPDATA, "Programs", "Ollama", "ollama app.exe") : "";
    return { installed: Boolean(app) && exists(app), service: false };
  }
  const onPath = (env.PATH ?? "")
    .split(path.delimiter)
    .filter(Boolean)
    .some((dir) => exists(path.join(dir, "ollama")));
  if (platform === "darwin") return { installed: onPath || exists("/Applications/Ollama.app"), service: false };
  const service = OLLAMA_SERVICE_FILES.some((file) => exists(file));
  return { installed: service || onPath, service };
}

/**
 * The command that starts or stops Ollama on this system. It is typed into a terminal for the user
 * to run, never run by Colmena: a system service asks for the user's own password.
 */
export function ollamaPowerCommand(
  action: "start" | "stop",
  install: OllamaInstall,
  platform: NodeJS.Platform = process.platform
): string {
  if (platform === "win32")
    return action === "start"
      ? `Start-Process "$env:LOCALAPPDATA\\Programs\\Ollama\\ollama app.exe"`
      : `Stop-Process -Name "ollama app","ollama" -ErrorAction SilentlyContinue`;
  if (platform === "darwin") return action === "start" ? "open -a Ollama" : `osascript -e 'quit app "Ollama"'`;
  if (install.service) return `sudo systemctl ${action} ollama`;
  return action === "start" ? "ollama serve" : "pkill -x ollama";
}

/** How to give the model more context, for each server. */
export function contextFix(kind: LocalServerKind): string {
  return kind === "ollama"
    ? "OLLAMA_CONTEXT_LENGTH=32768 ollama serve   (or, with the system service: sudo systemctl edit ollama, add Environment=OLLAMA_CONTEXT_LENGTH=32768 under [Service], then sudo systemctl restart ollama)"
    : "In LM Studio, load the model with a context length of 32768 or more (Developer, model settings, Context Length), or: lms load <model> --context-length 32768";
}

/** Whether an address is this computer: requests to it never leave it. */
export function isLocalBaseUrl(baseURL: string | undefined): boolean {
  try {
    const host = new URL(baseURL ?? "").hostname.replace(/^\[|\]$/g, "").toLowerCase();
    // An exact loopback address: a name such as 127.0.0.1.example.com is somebody else's server.
    return host === "localhost" || host === "::1" || (isIPv4(host) && host.startsWith("127."));
  } catch {
    return false;
  }
}

/**
 * Saves a local model in the user's settings: the address, a placeholder key, the model, its context
 * (so compaction happens before the server would cut) and thinking off, which local servers do not
 * take in DeepSeek's form. Other settings are kept.
 */
export function writeLocalConnection(
  connection: { baseURL: string; model: string; contextWindow?: number | null },
  settingsPath: string = getUserSettingsPath()
): void {
  if (!isLocalBaseUrl(connection.baseURL)) throw new Error("A local model must be on this computer.");
  const model = connection.model.trim();
  if (!model) throw new Error("A model is required.");
  const settings = readEditableSettings(settingsPath);
  settings.env = { ...settings.env, BASE_URL: connection.baseURL, API_KEY: LOCAL_API_KEY, MODEL: model };
  settings.thinkingEnabled = false;
  if (connection.contextWindow && connection.contextWindow > 0) settings.contextWindow = connection.contextWindow;
  else delete settings.contextWindow;
  writeSettingsFile(settingsPath, settings);
}
