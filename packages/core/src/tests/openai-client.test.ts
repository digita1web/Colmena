import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import os from "node:os";
import * as path from "node:path";
import { Models } from "openai/resources/models";
import { createOpenAIClient, createOpenAIClientFactory } from "../common/openai-client";

test("client factory passes fresh search settings through missing, new and cached clients", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "deepcode-search-settings-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  t.mock.method(os, "homedir", () => root);
  t.mock.method(Models.prototype, "list", async () => ({ data: [] }));
  const settingsFile = path.join(root, "settings.json");
  fs.writeFileSync(settingsFile, JSON.stringify({ deepseekSearchApiEnabled: true }));
  const missing = createOpenAIClient(root, settingsFile);
  assert.equal(missing.client, null);
  assert.equal(missing.deepseekSearchApiEnabled, true);
  fs.writeFileSync(
    settingsFile,
    JSON.stringify({ deepseekSearchApiEnabled: true, env: { API_KEY: "sk-search-factory-test" } })
  );
  const first = createOpenAIClient(root, settingsFile);
  assert.equal(first.deepseekSearchApiEnabled, true);
  assert.equal(createOpenAIClient(root, settingsFile).deepseekSearchApiEnabled, true);
  fs.writeFileSync(
    settingsFile,
    JSON.stringify({ deepseekSearchApiEnabled: false, env: { API_KEY: "sk-search-factory-test" } })
  );
  const cached = createOpenAIClient(root, settingsFile);
  assert.equal(cached.client, first.client);
  assert.equal(cached.deepseekSearchApiEnabled, false);
});

test("a DeepCode Plus key left in settings is never used: the model goes to the configured address", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-no-plus-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  t.mock.method(os, "homedir", () => root);
  t.mock.method(Models.prototype, "list", async () => ({ data: [] }));
  const settingsFile = path.join(root, "settings.json");
  fs.writeFileSync(settingsFile, JSON.stringify({ env: { PLUS_API_KEY: "sk-bbbbbbbbbbbbbbbbbbbbbbbbbb" } }));
  fs.mkdirSync(path.join(root, ".deepcode-plus"));
  fs.writeFileSync(
    path.join(root, ".deepcode-plus", "settings.json"),
    JSON.stringify({ subscriptionPlan: "on", env: { PLUS_API_KEY: "sk-bbbbbbbbbbbbbbbbbbbbbbbbbb" } })
  );
  const factory = createOpenAIClientFactory(root, settingsFile);
  assert.equal(factory.prepare, undefined, "nothing is checked against the Plus service before a turn");
  const result = factory();
  assert.equal(result.client, null, "without its own key there is no client");
  assert.equal(result.apiKey, undefined);
  assert.equal(result.baseURL, "https://api.deepseek.com");
});
