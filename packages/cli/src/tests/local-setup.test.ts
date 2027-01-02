import { test } from "node:test";
import assert from "node:assert/strict";
import { runLocalSetup } from "../local-setup";
import { parseArguments } from "../cli-args";

process.env.COLMENA_NO_MAIN = "1";

test("--model and --effort hold for this run only, through the variables settings read first", async () => {
  const { applyRunOverrides } = await import("../cli");
  const env: NodeJS.ProcessEnv = {};
  applyRunOverrides({ model: "deepseek-v4-pro", effort: "max" }, env);
  assert.deepEqual(env, {
    COLMENA_MODEL: "deepseek-v4-pro",
    COLMENA_THINKING_ENABLED: "true",
    COLMENA_REASONING_EFFORT: "max",
  });
  const off: NodeJS.ProcessEnv = {};
  applyRunOverrides({ effort: "off" }, off);
  assert.deepEqual(off, { COLMENA_THINKING_ENABLED: "false" });
  const parsed = await parseArguments(["-x", "-p", "hola", "-m", "deepseek-v4-pro", "--effort", "low"]);
  assert.equal(parsed.model, "deepseek-v4-pro");
  assert.equal(parsed.effort, "low");
});

const setup = async (
  servers: any[],
  requested = "",
  loaded: number | null = null,
  installed = { installed: false, service: false }
) => {
  const out: string[] = [];
  const writes: any[] = [];
  const code = await runLocalSetup(requested, {
    detect: async () => servers,
    load: async () => loaded,
    write: (connection) => void writes.push(connection),
    findOllama: () => installed,
    out: (text) => void out.push(text),
  });
  return { code, text: out.join(""), writes };
};
const ollama = (models: any[]) => ({ kind: "ollama", baseURL: "http://127.0.0.1:11434/v1", models });

test("no local server: it says how to install one and saves nothing", async () => {
  const s = await setup([]);
  assert.equal(s.code, 1);
  assert.match(s.text, /ollama\.com\/download/);
  assert.match(s.text, /lmstudio\.ai/);
  assert.equal(s.writes.length, 0);
});

test("Ollama installed but stopped: it says how to start it instead of how to install it", async () => {
  const s = await setup([], "", null, { installed: true, service: true });
  assert.equal(s.code, 1);
  assert.match(s.text, /instalado, pero apagado/);
  assert.doesNotMatch(s.text, /ollama\.com\/download/);
  assert.equal(s.writes.length, 0);
});

test("it picks a model that calls tools, loads it to read its context, and warns when it is too small", async () => {
  const s = await setup(
    [
      ollama([
        { name: "llama2", loadedContext: null, maxContext: 4096, tools: false },
        { name: "qwen2.5-coder:7b", loadedContext: null, maxContext: 32768, tools: true },
      ]),
    ],
    "",
    4096
  );
  assert.equal(s.code, 0);
  assert.deepEqual(s.writes, [
    { baseURL: "http://127.0.0.1:11434/v1", model: "qwen2.5-coder:7b", contextWindow: 4096 },
  ]);
  assert.match(s.text, /4096 tokens de contexto/);
  assert.match(s.text, /OLLAMA_CONTEXT_LENGTH=32768/);
});

test("a model named by the user is used, and a missing one lists the others", async () => {
  const models = [{ name: "qwen2.5-coder:7b", loadedContext: 32768, maxContext: 32768, tools: true }];
  const ok = await setup([ollama(models)], "qwen2.5-coder");
  assert.equal(ok.writes[0]?.model, "qwen2.5-coder:7b");
  assert.doesNotMatch(ok.text, /⚠/);
  const missing = await setup([ollama(models)], "gemma");
  assert.equal(missing.code, 1);
  assert.match(missing.text, /qwen2\.5-coder:7b/);
});

test("a model that cannot call tools is saved with a warning", async () => {
  const s = await setup(
    [ollama([{ name: "llama2", loadedContext: 32768, maxContext: 32768, tools: false }])],
    "llama2"
  );
  assert.equal(s.code, 0);
  assert.match(s.text, /no sabe usar herramientas/);
});
