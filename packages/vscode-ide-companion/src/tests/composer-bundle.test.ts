import assert from "node:assert/strict";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { build } from "esbuild";

/**
 * composer.js runs inside the webview, a browser without Node globals. A Node-only reference such as
 * `process.env` at load time throws and leaves the whole panel stuck on "Unable to load Colmena".
 * Unit tests run in Node, where `process` exists, so the bundle is executed here without it.
 */
async function bundleComposer(): Promise<string> {
  const result = await build({
    entryPoints: [fileURLToPath(new URL("../composer.ts", import.meta.url))],
    bundle: true,
    platform: "browser",
    format: "iife",
    globalName: "DeepcodeComposer",
    target: "es2022",
    write: false,
    logLevel: "silent",
  });
  return result.outputFiles[0].text;
}

function runInBrowserLikeContext(code: string, globals: Record<string, unknown> = {}) {
  // No `process`, `require` or other Node globals, like the webview.
  const context: Record<string, unknown> = { console, ...globals };
  context.window = context;
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(code, context);
  return context as { DeepcodeComposer?: Record<string, unknown> };
}

test("the composer bundle loads in a browser context without Node globals", async () => {
  const code = await bundleComposer();
  const context = runInBrowserLikeContext(code);
  assert.ok(context.DeepcodeComposer, "DeepcodeComposer global must be defined");
  assert.equal(typeof context.DeepcodeComposer.ComposerState, "function");
});

test("the composer applies the language injected by the extension", async () => {
  const code = await bundleComposer();
  const spanish = runInBrowserLikeContext(code, { COLMENA_LANGUAGE: "es" });
  const english = runInBrowserLikeContext(code, { COLMENA_LANGUAGE: "en" });
  const description = (context: typeof spanish) => {
    const build = context.DeepcodeComposer!.buildComposerCommands as (
      skills: unknown[]
    ) => Array<{ kind: string; description: string }>;
    return build([]).find((item) => item.kind === "compact")?.description;
  };
  assert.equal(description(spanish), "Compacta la conversación actual");
  assert.equal(description(english), "Compact the current conversation");
});
