import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import vm from "node:vm";
import { resolveCurrentSettings, verifyAndSavePlusKey, type PlusSetupDependencies } from "colmena-core";
import { ApiKeySetupController } from "../api-key-setup.js";

test("standalone setup page preserves paste shortcuts and handles Escape without sending a chat message", () => {
  const html = fs.readFileSync(new URL("../../resources/api-key-setup.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, /<dialog|showModal|\.setState\(/);
  const script = html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script);
  const posted: unknown[] = [];
  class Element extends EventTarget {
    dataset: Record<string, string> = {};
    querySelector(selector: string): Element {
      return selector === "input" ? input : new Element();
    }
    getElementById() {
      return new Element();
    }
    querySelectorAll(): Element[] {
      return [];
    }
    setAttribute() {}
    classList = { toggle() {} };
    focus() {}
    select() {}
  }
  const input = new Element();
  const document = new Element();
  const window = new EventTarget();
  vm.runInNewContext(script, {
    document,
    window,
    acquireVsCodeApi: () => ({ postMessage: (message: unknown) => posted.push(message) }),
  });
  const state = (step: string) =>
    window.dispatchEvent(Object.assign(new Event("message"), { data: { type: "apiKeySetup", step } }));
  state("input");
  for (const shortcut of [{ metaKey: true }, { ctrlKey: true }]) {
    const event = Object.assign(new Event("keydown", { bubbles: true, cancelable: true }), { key: "v", ...shortcut });
    document.dispatchEvent(event);
    assert.equal(event.cancelBubble, false);
    assert.equal(event.defaultPrevented, false);
  }
  const paste = (text: string) => {
    const event = Object.assign(new Event("paste", { cancelable: true }), { clipboardData: { getData: () => text } });
    return input.dispatchEvent(event);
  };
  assert.equal(paste("sk-example"), true);
  assert.equal(paste("sk-first\nsk-second"), false);
  for (const step of ["confirm", "verifying", "input"]) {
    state(step);
    const escape = Object.assign(new Event("keydown", { bubbles: true, cancelable: true }), { key: "Escape" });
    document.dispatchEvent(escape);
    assert.equal(escape.defaultPrevented, true);
  }
  assert.deepEqual(
    JSON.parse(JSON.stringify(posted)),
    ["ready", "back", "back", "skip"].map((action) => ({ type: "apiKeySetup", action }))
  );
});

function setup(t: TestContext, checkSubscription?: PlusSetupDependencies["checkSubscription"]) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "deepcode-vscode-key-"));
  const project = path.join(home, "project");
  const user = path.join(home, ".colmena/settings.json");
  const plus = path.join(home, ".deepcode-plus/settings.json");
  const env = process.env;
  process.env = Object.fromEntries(
    Object.entries(env).filter(([key]) => !/^(DEEPCODE|COLMENA)_/.test(key) || key === "COLMENA_LANGUAGE")
  );
  t.mock.method(os, "homedir", () => home);
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    process.env = env;
    fs.rmSync(home, { recursive: true, force: true });
  });
  const sent: unknown[] = [];
  const controller = new ApiKeySetupController(
    (trace) => resolveCurrentSettings(project, undefined, trace),
    (message) => sent.push(message),
    (value, signal) =>
      verifyAndSavePlusKey(value, signal, {
        checkSubscription: checkSubscription ?? (async () => assert.fail("unexpected probe")),
      })
  );
  const action = (action: string, key?: string) => controller.handle({ action, key });
  return { user, plus, project, sent, controller, action };
}

test("webview saves an ordinary key outside chat, preserving existing user settings", async (t) => {
  const { controller, sent, action, user, project, plus } = setup(t);
  const env = { BASE_URL: "https://u:p@example.invalid/v1?secret=test", MODEL: "existing-model" };
  fs.mkdirSync(path.dirname(user));
  fs.writeFileSync(user, JSON.stringify({ env, extra: true }));
  assert.equal(controller.start(), true);
  assert.equal(sent.length, 0);
  await action("ready");
  assert.deepEqual(sent.at(-1), { type: "apiKeySetup", step: "input", endpoint: "https://example.invalid" });
  await action("submit", "  ");
  assert.match(JSON.stringify(sent.at(-1)), /Enter an API Key/);
  await action("submit", "  sk-regular  ");
  assert.deepEqual(sent.at(-1), { type: "apiKeySetup", step: "done" });
  assert.deepEqual(JSON.parse(fs.readFileSync(user, "utf8")), { env: { ...env, API_KEY: "sk-regular" }, extra: true });
  assert.equal(resolveCurrentSettings(project).apiKey, "sk-regular");
  assert.equal(fs.existsSync(plus), false);
  assert.doesNotMatch(JSON.stringify(sent), /sk-regular|secret|u:p/);
  const count = sent.length;
  assert.equal(controller.start(), false);
  await action("submit", "other");
  assert.equal(sent.length, count);
  assert.equal(resolveCurrentSettings(project).apiKey, "sk-regular");
});

for (const size of [24, 26]) {
  test(`webview confirms Plus suffix length ${size} before verifying and writing`, async (t) => {
    const calls: string[] = [];
    const { controller, sent, action, user, plus } = setup(t, async (key) => {
      calls.push(key);
      return "full ability";
    });
    const value = "sk-" + "x".repeat(size);
    controller.start();
    await action("submit", " " + value + " ");
    assert.match(JSON.stringify(sent.at(-1)), /enable a DeepCode Plus subscription API Key/);
    await action("back");
    await action("confirm");
    assert.equal(calls.length, 0);
    assert.equal(fs.existsSync(plus), false);
    await action("submit", value);
    await Promise.all([action("confirm"), action("confirm")]);
    assert.deepEqual(calls, [value]);
    assert.deepEqual(JSON.parse(fs.readFileSync(plus, "utf8")), { env: { PLUS_API_KEY: value } });
    assert.equal(fs.existsSync(user), false);
    assert.doesNotMatch(JSON.stringify(sent), /sk-xxx/);
    assert.deepEqual(sent.slice(-2), [
      { type: "apiKeySetup", step: "verifying" },
      { type: "apiKeySetup", step: "done" },
    ]);
    const count = sent.length;
    assert.equal(controller.start(), false);
    assert.equal(sent.length, count);
  });
}

test("webview cancellation, failure and disposal never save Plus keys or deliver stale results", async (t) => {
  let release!: () => void;
  let checks = 0;
  const { controller, sent, action, user, plus } = setup(t, async () => {
    if (++checks === 2) return "api only";
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return "full ability";
  });
  const submit = () => action("submit", "sk-" + "y".repeat(24));
  controller.start();
  await submit();
  const first = action("confirm");
  await action("back");
  release();
  await first;
  assert.deepEqual(sent.at(-1), { type: "apiKeySetup", step: "input" });
  await submit();
  await action("confirm");
  assert.match(JSON.stringify(sent.at(-1)), /cannot use DeepCode Plus/);
  await submit();
  const last = action("confirm");
  const count = sent.length;
  controller.dispose();
  release();
  await last;
  assert.equal(sent.length, count);
  assert.equal(fs.existsSync(plus) || fs.existsSync(user), false);
});

test("skipping survives ready events and never writes a key", async (t) => {
  const { controller, action, user, sent } = setup(t);
  assert.equal(controller.start(), true);
  await action("ready");
  await action("skip");
  assert.equal(controller.start(), false);
  await action("submit", "ignored");
  assert.equal(sent.length, 2);
  assert.equal(fs.existsSync(user), false);
});

test("an environment key configured while the sidebar was open takes precedence", async (t) => {
  const { controller, sent, action, user } = setup(t);
  controller.start();
  process.env.DEEPCODE_API_KEY = "configured";
  await action("submit", "ignored");
  assert.deepEqual(sent.at(-1), { type: "apiKeySetup", step: "done" });
  assert.equal(fs.existsSync(user), false);
});

/** The same isolated home, with the browser, the model list and the picker replaced by fakes. */
function providerSetup(t: TestContext, options: { signInFails?: boolean; pick?: string | undefined } = {}) {
  const base = setup(t);
  const opened: string[] = [];
  const saved: unknown[] = [];
  const picked: Array<{ ids: string[]; suggested: string }> = [];
  const controller = new ApiKeySetupController(
    (trace) => resolveCurrentSettings(base.project, undefined, trace),
    (message) => base.sent.push(message),
    undefined,
    {
      openExternal: async (url) => {
        opened.push(url);
      },
      startSignIn: async () => ({
        url: new URL("https://openrouter.ai/auth?state=x"),
        key: options.signInFails ? Promise.reject(new Error("denied")) : Promise.resolve("sk-or-from-browser"),
        cancel: () => {},
      }),
      listModels: async () => [
        {
          id: "anthropic/claude-sonnet-4.5",
          name: "Claude Sonnet 4.5",
          contextLength: 200000,
          promptPrice: 3,
          completionPrice: 15,
        },
        { id: "openai/gpt-5", name: "GPT-5", contextLength: 400000, promptPrice: 1.25, completionPrice: 10 },
      ],
      pickModel: async (models, suggested) => {
        picked.push({ ids: models.map((model) => model.id), suggested });
        return "pick" in options ? options.pick : "openai/gpt-5";
      },
      saveConnection: (connection) => saved.push(connection),
    }
  );
  const action = (name: string, key?: string) => controller.handle({ action: name, key });
  return { ...base, controller, action, opened, saved, picked };
}

test("OpenRouter: the browser sign-in brings the key, the user picks a model, both are saved", async (t) => {
  const f = providerSetup(t);
  assert.equal(f.controller.start(), true);
  await f.action("ready");
  assert.equal((f.sent.at(-1) as { provider?: string }).provider, "deepseek");
  await f.action("connectOpenRouter");
  assert.deepEqual(f.opened, ["https://openrouter.ai/auth?state=x"]);
  assert.deepEqual(f.picked, [
    { ids: ["anthropic/claude-sonnet-4.5", "openai/gpt-5"], suggested: "anthropic/claude-sonnet-4.5" },
  ]);
  assert.deepEqual(f.saved, [{ provider: "openrouter", apiKey: "sk-or-from-browser", model: "openai/gpt-5" }]);
  assert.deepEqual(f.sent.at(-1), { type: "apiKeySetup", step: "done" });
  assert.ok(!JSON.stringify(f.sent).includes("sk-or-from-browser"), "the key never reaches the page");
});

test("OpenRouter: a failed sign-in or no model chosen saves nothing and says why", async (t) => {
  const failed = providerSetup(t, { signInFails: true });
  failed.controller.start();
  await failed.action("connectOpenRouter");
  assert.deepEqual(failed.saved, []);
  assert.match(String((failed.sent.at(-1) as { error?: string }).error), /denied/);
  assert.equal((failed.sent.at(-1) as { provider?: string }).provider, "openrouter");

  const none = providerSetup(t, { pick: undefined });
  none.controller.start();
  await none.action("submitOpenRouterKey", "sk-or-pasted");
  assert.deepEqual(none.saved, []);
  assert.equal((none.sent.at(-1) as { step?: string }).step, "input");
});

test("OpenRouter: a pasted key works too; a malformed one is refused before anything else", async (t) => {
  const f = providerSetup(t);
  f.controller.start();
  await f.action("submitOpenRouterKey", "sk or bad");
  assert.deepEqual(f.saved, []);
  await f.action("submitOpenRouterKey", "  sk-or-pasted  ");
  assert.deepEqual(f.saved, [{ provider: "openrouter", apiKey: "sk-or-pasted", model: "openai/gpt-5" }]);
});

test("Configure provider: the page opens even with a key set, and a DeepSeek key replaces OpenRouter", async (t) => {
  const f = providerSetup(t);
  fs.mkdirSync(path.dirname(f.user), { recursive: true });
  fs.writeFileSync(
    f.user,
    JSON.stringify({ env: { BASE_URL: "https://openrouter.ai/api/v1", API_KEY: "sk-or-old", MODEL: "openai/gpt-5" } })
  );
  assert.equal(f.controller.start(), false, "without the command, a configured key shows the chat");
  assert.equal(f.controller.start(true), true);
  await f.action("ready");
  assert.equal((f.sent.at(-1) as { provider?: string }).provider, "openrouter");
  await f.action("submit", "sk-deepseek-new");
  assert.deepEqual(f.saved, [{ provider: "deepseek", apiKey: "sk-deepseek-new", model: "deepseek-flash" }]);
});
