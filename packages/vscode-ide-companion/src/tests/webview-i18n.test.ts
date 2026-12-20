import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { getMessages, setLanguage, t, type MessageKey } from "@vegamo/deepcode-core";

const html = fs.readFileSync(new URL("../../resources/webview.html", import.meta.url), "utf8");
const manifest = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8"));

function hasKey(messages: unknown, key: string): boolean {
  const value = key
    .split(".")
    .reduce<unknown>(
      (node, part) => (node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined),
      messages
    );
  return typeof value === "string";
}

function usedKeys(): string[] {
  const placeholders = [...html.matchAll(/\{\{t:([A-Za-z0-9_.]+)\}\}/g)].map((match) => match[1]);
  const calls = [...html.matchAll(/\bT\("([A-Za-z0-9_.]+)"/g)].map((match) => match[1]);
  return [...new Set([...placeholders, ...calls])];
}

test("every key the webview uses exists in the dictionary", () => {
  const keys = usedKeys();
  assert.ok(keys.length > 40, `expected many translated texts, found ${keys.length}`);
  const missing = keys.filter((key) => !hasKey(getMessages(), key));
  assert.deepEqual(missing, []);
});

/** Same substitution the extension performs in getWebviewHtml. */
function renderPlaceholders(): string {
  return html
    .replace(/\{\{t:([A-Za-z0-9_.]+)\}\}/g, (_match, key: string) => t(key as MessageKey))
    .replace(/\{\{i18nJson\}\}/g, () => JSON.stringify(getMessages()).replace(/</g, "\\u003c"));
}

test("in Spanish the panel shows Spanish text and no unreplaced placeholder", () => {
  const previous = process.env.COLMENA_LANGUAGE;
  process.env.COLMENA_LANGUAGE = "es";
  setLanguage("es");
  try {
    const page = renderPlaceholders();
    assert.doesNotMatch(page, /\{\{t:/);
    assert.match(page, /placeholder="Escribe un mensaje\.\.\."/);
    assert.match(page, /window\.COLMENA_I18N = \{"commands"/);
    assert.match(page, /"loadFailed":"No se pudo cargar Colmena\."/);
  } finally {
    if (previous === undefined) delete process.env.COLMENA_LANGUAGE;
    else process.env.COLMENA_LANGUAGE = previous;
    setLanguage(undefined);
  }
});

test("the injected dictionary cannot close the script tag", () => {
  const json = JSON.stringify({ text: "</script><script>alert(1)</script>" }).replace(/</g, "\\u003c");
  assert.doesNotMatch(json, /<\/script>/);
  assert.equal(JSON.parse(json).text, "</script><script>alert(1)</script>");
});

test("the manifest is localized through package.nls files that are packaged", () => {
  const english = JSON.parse(fs.readFileSync(new URL("../../package.nls.json", import.meta.url), "utf8"));
  const spanish = JSON.parse(fs.readFileSync(new URL("../../package.nls.es.json", import.meta.url), "utf8"));
  const referenced = [...JSON.stringify(manifest).matchAll(/"%([^%"]+)%"/g)].map((match) => match[1]);
  assert.ok(referenced.length >= 2);
  for (const key of referenced) {
    assert.equal(typeof english[key], "string", `package.nls.json misses ${key}`);
    assert.equal(typeof spanish[key], "string", `package.nls.es.json misses ${key}`);
  }
  assert.ok(manifest.files.includes("package.nls.json"));
  assert.ok(manifest.files.includes("package.nls.es.json"));
  assert.equal(spanish["colmena.openView"], "Abrir Colmena");
});
