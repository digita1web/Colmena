import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  OPENROUTER_BASE_URL,
  buildOpenRouterAuthUrl,
  createPkcePair,
  isOpenRouterBaseUrl,
  listOpenRouterModels,
  startOpenRouterSignIn,
  writeProviderConnection,
} from "../common/openrouter-auth";

test("the PKCE challenge is the base64url SHA-256 of the verifier", () => {
  const { verifier, challenge } = createPkcePair();
  assert.match(verifier, /^[A-Za-z0-9_-]{43}$/);
  const expected = crypto.createHash("sha256").update(verifier).digest("base64url");
  assert.equal(challenge, expected);
  assert.notEqual(createPkcePair().verifier, verifier, "a new verifier every time");
});

test("the sign-in address carries the callback, the S256 challenge, the state and a key label", () => {
  const url = buildOpenRouterAuthUrl({ callbackUrl: "http://localhost:5000/callback", challenge: "abc", state: "s1" });
  assert.equal(url.origin + url.pathname, "https://openrouter.ai/auth");
  assert.equal(url.searchParams.get("callback_url"), "http://localhost:5000/callback");
  assert.equal(url.searchParams.get("code_challenge"), "abc");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("state"), "s1");
  assert.equal(url.searchParams.get("key_label"), "Colmena");
});

test("a full sign-in: a forged callback is refused, the real one is exchanged with the verifier", async () => {
  const exchanges: Array<{ url: string; body: Record<string, unknown> }> = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    exchanges.push({ url, body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify({ key: "sk-or-test-key" }), { status: 200 });
  }) as unknown as typeof fetch;
  const signIn = await startOpenRouterSignIn({ fetchImpl, timeoutMs: 10_000 });
  const callback = new URL(signIn.url.searchParams.get("callback_url") ?? "");
  assert.equal(callback.hostname, "localhost");
  const state = signIn.url.searchParams.get("state") ?? "";

  const forged = await fetch(`http://localhost:${callback.port}/callback?code=evil&state=wrong`);
  assert.equal(forged.status, 400);
  assert.equal(exchanges.length, 0, "a callback with the wrong state is never exchanged");

  const real = await fetch(`http://localhost:${callback.port}/callback?code=good-code&state=${state}`);
  assert.equal(real.status, 200);
  assert.equal(await signIn.key, "sk-or-test-key");
  assert.equal(exchanges.length, 1);
  assert.equal(exchanges[0].url, "https://openrouter.ai/api/v1/auth/keys");
  assert.equal(exchanges[0].body.code, "good-code");
  assert.equal(exchanges[0].body.code_challenge_method, "S256");
  const challenge = crypto.createHash("sha256").update(String(exchanges[0].body.code_verifier)).digest("base64url");
  assert.equal(challenge, signIn.url.searchParams.get("code_challenge"), "the verifier matches the challenge sent");
});

test("a sign-in that is cancelled or never finished rejects, and closes its listener", async () => {
  const cancelled = await startOpenRouterSignIn({ timeoutMs: 10_000 });
  cancelled.cancel();
  await assert.rejects(cancelled.key, /cancelled/);
  const port = new URL(cancelled.url.searchParams.get("callback_url") ?? "").port;
  await assert.rejects(fetch(`http://localhost:${port}/callback`), "the listener is closed");

  const slow = await startOpenRouterSignIn({ timeoutMs: 50 });
  await assert.rejects(slow.key, /not completed in time/);
});

test("the model list keeps tool-capable models and turns prices into USD per million tokens", async () => {
  const fetchImpl = (async () =>
    new Response(
      JSON.stringify({
        data: [
          {
            id: "anthropic/claude-sonnet-4.5",
            name: "Claude Sonnet 4.5",
            context_length: 200000,
            pricing: { prompt: "0.000003", completion: "0.000015" },
            supported_parameters: ["tools", "reasoning"],
          },
          { id: "some/text-only", name: "Text", supported_parameters: ["temperature"] },
          { id: "", supported_parameters: ["tools"] },
        ],
      }),
      { status: 200 }
    )) as unknown as typeof fetch;
  const models = await listOpenRouterModels(undefined, fetchImpl);
  assert.deepEqual(models, [
    {
      id: "anthropic/claude-sonnet-4.5",
      name: "Claude Sonnet 4.5",
      contextLength: 200000,
      promptPrice: 3,
      completionPrice: 15,
    },
  ]);
});

test("the connection is written to the user's settings, keeping everything else", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-provider-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "settings.json");
  fs.writeFileSync(file, JSON.stringify({ env: { API_KEY: "old", OTHER: "kept" }, language: "es" }));
  writeProviderConnection({ provider: "openrouter", apiKey: " sk-or-new ", model: "openai/gpt-5" }, file);
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(saved.env, {
    API_KEY: "sk-or-new",
    OTHER: "kept",
    BASE_URL: OPENROUTER_BASE_URL,
    MODEL: "openai/gpt-5",
  });
  assert.equal(saved.language, "es");
  assert.throws(() => writeProviderConnection({ provider: "openrouter", apiKey: "a b", model: "x" }, file));
  assert.throws(() => writeProviderConnection({ provider: "openrouter", apiKey: "sk", model: " " }, file));
});

test("OpenRouter is recognized by its address", () => {
  assert.equal(isOpenRouterBaseUrl("https://openrouter.ai/api/v1"), true);
  assert.equal(isOpenRouterBaseUrl("https://api.deepseek.com"), false);
  assert.equal(isOpenRouterBaseUrl("https://openrouter.ai.evil.example/api"), false);
  assert.equal(isOpenRouterBaseUrl(undefined), false);
});
