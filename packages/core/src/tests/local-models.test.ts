import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import type { AddressInfo } from "node:net";
import {
  detectLocalServers,
  isLocalBaseUrl,
  findOllama,
  ollamaPowerCommand,
  loadOllamaModel,
  localModelProblems,
  writeLocalConnection,
} from "../common/local-models";
import { detectReasoningDialect } from "../common/openai-thinking";

/** A fake server answering the given paths with JSON. */
async function server(t: TestContext, routes: Record<string, unknown | ((body: string) => unknown)>) {
  const seen: string[] = [];
  const srv = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      seen.push(`${req.method} ${req.url}`);
      const route = routes[`${req.method} ${req.url}`];
      if (route === undefined) {
        res.statusCode = 404;
        return res.end("{}");
      }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(typeof route === "function" ? (route as (b: string) => unknown)(body) : route));
    });
  });
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
  t.after(() => srv.close());
  return { root: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, seen };
}

test("Ollama: models with their loaded context, their maximum and whether they call tools", async (t) => {
  let loaded = false;
  const ollama = await server(t, {
    "GET /api/tags": { models: [{ name: "qwen2.5-coder:7b" }, { name: "llama2:7b" }] },
    "GET /api/ps": () => ({ models: loaded ? [{ name: "llama2:7b", context_length: 4096 }] : [] }),
    "POST /api/show": (body: string) =>
      JSON.parse(body).model === "qwen2.5-coder:7b"
        ? {
            model_info: { "general.architecture": "qwen2", "qwen2.context_length": 32768 },
            capabilities: ["completion", "tools"],
          }
        : { model_info: { "llama.context_length": 4096 }, capabilities: ["completion"] },
    "POST /api/generate": () => ((loaded = true), { done: true }),
  });
  const [found] = await detectLocalServers([{ kind: "ollama", root: ollama.root }]);
  assert.equal(found?.baseURL, `${ollama.root}/v1`);
  assert.deepEqual(found?.models, [
    { name: "qwen2.5-coder:7b", loadedContext: null, maxContext: 32768, tools: true },
    { name: "llama2:7b", loadedContext: null, maxContext: 4096, tools: false },
  ]);
  assert.equal(await loadOllamaModel(ollama.root, "llama2:7b"), 4096, "loading reports the context it used");
  assert.deepEqual(localModelProblems({ name: "x", loadedContext: 4096, maxContext: 4096, tools: false }), [
    "no-tools",
    "context-small",
  ]);
  assert.deepEqual(localModelProblems({ name: "x", loadedContext: 32768, maxContext: 32768, tools: true }), []);
  assert.deepEqual(localModelProblems({ name: "x", loadedContext: null, maxContext: null, tools: null }), [
    "context-unknown",
  ]);
});

test("LM Studio: its native list, and the OpenAI-compatible one on older versions", async (t) => {
  const native = await server(t, {
    "GET /api/v1/models": {
      models: [
        {
          key: "qwen/qwen3-8b",
          type: "llm",
          max_context_length: 131072,
          loaded_instances: [{ config: { context_length: 8192 } }],
          capabilities: { trained_for_tool_use: true },
        },
        { key: "nomic-embed", type: "embedding", loaded_instances: [] },
      ],
    },
  });
  const [found] = await detectLocalServers([{ kind: "lmstudio", root: native.root }]);
  assert.deepEqual(found?.models, [{ name: "qwen/qwen3-8b", loadedContext: 8192, maxContext: 131072, tools: true }]);

  const older = await server(t, { "GET /v1/models": { data: [{ id: "mistral-7b" }, { id: "text-embedding-nomic" }] } });
  const [old] = await detectLocalServers([{ kind: "lmstudio", root: older.root }]);
  assert.deepEqual(old?.models, [{ name: "mistral-7b", loadedContext: null, maxContext: null, tools: null }]);
});

test("a server that does not answer is left out", async () => {
  assert.deepEqual(await detectLocalServers([{ kind: "ollama", root: "http://127.0.0.1:9" }]), []);
});

test("the connection is saved with its context and thinking off, and only for this computer", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-local-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "settings.json");
  fs.writeFileSync(
    file,
    JSON.stringify({ env: { API_KEY: "sk-deepseek", BASE_URL: "https://api.deepseek.com" }, language: "es" })
  );
  writeLocalConnection({ baseURL: "http://127.0.0.1:11434/v1", model: "qwen2.5-coder:7b", contextWindow: 32768 }, file);
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(saved.env, { API_KEY: "local", BASE_URL: "http://127.0.0.1:11434/v1", MODEL: "qwen2.5-coder:7b" });
  assert.equal(saved.thinkingEnabled, false);
  assert.equal(saved.contextWindow, 32768);
  assert.equal(saved.language, "es", "the rest of the settings stay");
  assert.throws(() => writeLocalConnection({ baseURL: "https://evil.example/v1", model: "m" }, file));
});

test("this computer's addresses are local, and DeepSeek's fields are not sent to them", () => {
  for (const url of ["http://127.0.0.1:11434/v1", "http://localhost:1234/v1", "http://[::1]:8080/v1"]) {
    assert.equal(isLocalBaseUrl(url), true, url);
    assert.equal(detectReasoningDialect(url), "none", url);
  }
  assert.equal(isLocalBaseUrl("https://api.deepseek.com"), false);
  assert.equal(isLocalBaseUrl("http://127.0.0.1.evil.com"), false);
  assert.equal(detectReasoningDialect("http://127.0.0.1.evil.com"), "deepseek");
  assert.equal(detectReasoningDialect("https://api.deepseek.com"), "deepseek");
});

test("a stopped Ollama is told apart from a missing one, with the command that starts it on each system", () => {
  const files =
    (...present: string[]) =>
    (file: string) =>
      present.includes(file);
  const service = findOllama("linux", { PATH: "/usr/bin" }, files("/etc/systemd/system/ollama.service"));
  assert.deepEqual(service, { installed: true, service: true });
  assert.equal(ollamaPowerCommand("start", service, "linux"), "sudo systemctl start ollama");
  assert.equal(ollamaPowerCommand("stop", service, "linux"), "sudo systemctl stop ollama");
  const binary = findOllama("linux", { PATH: "/usr/bin:/home/u/bin" }, files("/home/u/bin/ollama"));
  assert.deepEqual(binary, { installed: true, service: false });
  assert.equal(ollamaPowerCommand("start", binary, "linux"), "ollama serve");
  assert.deepEqual(findOllama("linux", { PATH: "/usr/bin" }, files()), { installed: false, service: false });
  assert.equal(findOllama("darwin", { PATH: "" }, files("/Applications/Ollama.app")).installed, true);
  assert.equal(ollamaPowerCommand("start", binary, "darwin"), "open -a Ollama");
  const windows = findOllama(
    "win32",
    { LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local" },
    files("C:\\Users\\u\\AppData\\Local\\Programs\\Ollama\\ollama app.exe")
  );
  assert.equal(windows.installed, true);
  assert.match(ollamaPowerCommand("start", windows, "win32"), /^Start-Process .*ollama app\.exe"$/);
  assert.match(ollamaPowerCommand("stop", windows, "win32"), /^Stop-Process/);
});
