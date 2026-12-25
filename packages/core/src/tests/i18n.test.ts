import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { en } from "../locales/en";
import { es } from "../locales/es";
import { DEFAULT_LANGUAGE, getLanguage, LANGUAGE_ENV, parseLanguage, setLanguage, t } from "../common/i18n";
import { BUILTIN_SLASH_COMMANDS } from "../common/slash-commands";
import { resolveSettingsSources } from "../settings";

const originalEnv = process.env[LANGUAGE_ENV];

afterEach(() => {
  if (originalEnv === undefined) delete process.env[LANGUAGE_ENV];
  else process.env[LANGUAGE_ENV] = originalEnv;
  setLanguage(undefined);
});

function leaves(value: unknown, prefix = ""): Map<string, string> {
  const result = new Map<string, string>();
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof child === "string") result.set(path, child);
    else for (const [p, v] of leaves(child, path)) result.set(p, v);
  }
  return result;
}

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]).sort();
}

test("Spanish has every English key, with the same placeholders and no empty text", () => {
  const english = leaves(en);
  const spanish = leaves(es);
  assert.deepEqual([...spanish.keys()].sort(), [...english.keys()].sort());
  for (const [key, text] of english) {
    const translated = spanish.get(key)!;
    assert.ok(translated.trim(), `${key} is empty in Spanish`);
    assert.deepEqual(placeholders(translated), placeholders(text), `${key} placeholders differ`);
  }
});

test("language tags are parsed by their prefix", () => {
  assert.equal(parseLanguage("es"), "es");
  assert.equal(parseLanguage("es-CO"), "es");
  assert.equal(parseLanguage(" EN_us.UTF-8 "), "en");
  assert.equal(parseLanguage("fr"), undefined);
  assert.equal(parseLanguage(42), undefined);
  assert.equal(DEFAULT_LANGUAGE, "es");
});

test("messages are translated and interpolated in the active language", () => {
  delete process.env[LANGUAGE_ENV];
  assert.equal(setLanguage("es"), "es");
  assert.equal(t("usagePanel.title"), "Consumo");
  assert.equal(t("settingsMenu.saved", { scope: "este proyecto" }), "Ajuste guardado (este proyecto)");
  assert.equal(setLanguage("en"), "en");
  assert.equal(t("usagePanel.title"), "Usage");
  assert.equal(getLanguage(), "en");
});

test("without a setting the interface is Spanish", () => {
  delete process.env[LANGUAGE_ENV];
  assert.equal(setLanguage(undefined), "es");
  assert.equal(t("commands.exit"), "Sale de Colmena");
});

test("the environment variable wins over the setting", () => {
  process.env[LANGUAGE_ENV] = "en";
  assert.equal(setLanguage("es"), "en");
  assert.equal(t("commands.compact"), "Compact the current conversation");
});

test("slash command descriptions follow the active language when read", () => {
  delete process.env[LANGUAGE_ENV];
  const compact = BUILTIN_SLASH_COMMANDS.find((item) => item.kind === "compact")!;
  setLanguage("es");
  assert.equal(compact.description, "Compacta la conversación actual");
  setLanguage("en");
  assert.equal(compact.description, "Compact the current conversation");
  // JSON (used by the VS Code webview) carries the translated text.
  assert.match(JSON.stringify(compact), /Compact the current conversation/);
});

test("the language setting resolves with project over user and defaults to Spanish", () => {
  const defaults = { model: "m", baseURL: "https://x" };
  assert.equal(resolveSettingsSources({}, {}, defaults, {}).language, "es");
  assert.equal(resolveSettingsSources({ language: "en" }, {}, defaults, {}).language, "en");
  assert.equal(resolveSettingsSources({ language: "en" }, { language: "es-MX" }, defaults, {}).language, "es");
  assert.equal(resolveSettingsSources({ language: "klingon" }, {}, defaults, {}).language, "es");
});

test("welcome screen labels fit their 20-column column in every language", () => {
  for (const [language, messages] of [
    ["en", en],
    ["es", es],
  ] as const) {
    for (const key of ["model", "thinkingEnabled", "reasoningEffort", "cwd"] as const) {
      const label = messages.welcome[key];
      assert.ok(label.length < 20, `${language} welcome.${key} "${label}" is too long`);
    }
  }
});

test("bundled skills show a description in the interface language; other skills keep their own", async () => {
  const { skillDisplayDescription } = await import("../common/slash-commands");
  const { getLanguage, setLanguage } = await import("../common/i18n");
  const before = getLanguage();
  const env = process.env.COLMENA_LANGUAGE;
  try {
    process.env.COLMENA_LANGUAGE = "es";
    setLanguage("es");
    assert.match(
      skillDisplayDescription({
        name: "systematic-debugging",
        path: "bundled:systematic-debugging/SKILL.md",
        description: "Use when...",
      }),
      /^Encuentra la causa/
    );
    assert.equal(
      skillDisplayDescription({ name: "mine", path: "/home/u/.colmena/skills/mine/SKILL.md", description: "Mi skill" }),
      "Mi skill",
      "a user's skill keeps its description"
    );
    assert.equal(
      skillDisplayDescription({ name: "unknown", path: "bundled:unknown/SKILL.md", description: "Original" }),
      "Original",
      "a bundled skill without a translation keeps its own"
    );
  } finally {
    if (env === undefined) delete process.env.COLMENA_LANGUAGE;
    else process.env.COLMENA_LANGUAGE = env;
    setLanguage(before);
  }
});
