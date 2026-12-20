import i18next from "i18next";
import { en, type Messages } from "../locales/en";
import { es } from "../locales/es";

/**
 * Interface language. Spanish is the default; COLMENA_LANGUAGE (environment) or the `language`
 * setting choose another one. Translations live in ../locales; `en` defines the keys.
 */

export type Language = "es" | "en";
export const LANGUAGES: readonly Language[] = ["es", "en"];
export const DEFAULT_LANGUAGE: Language = "es";
export const LANGUAGE_ENV = "COLMENA_LANGUAGE";

/** Dotted paths to every message, e.g. "usagePanel.title". */
type Paths<T, Prefix extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? `${Prefix}${K}` : Paths<T[K], `${Prefix}${K}.`>;
}[keyof T & string];

export type MessageKey = Paths<Messages>;

/** Accepts "es", "en", and locale tags such as "es-CO" or "en_US.UTF-8". */
export function parseLanguage(value: unknown): Language | undefined {
  if (typeof value !== "string") return undefined;
  const prefix = value.trim().toLowerCase().slice(0, 2);
  return (LANGUAGES as readonly string[]).includes(prefix) ? (prefix as Language) : undefined;
}

/**
 * The language forced by the environment, if any. This module is also bundled into the VS Code
 * webview, where `process` does not exist; reading it there would stop the whole panel from loading.
 */
function environmentLanguage(): Language | undefined {
  return typeof process === "undefined" || !process.env ? undefined : parseLanguage(process.env[LANGUAGE_ENV]);
}

const instance = i18next.createInstance();
void instance.init({
  resources: { en: { translation: en }, es: { translation: es } },
  lng: environmentLanguage() ?? DEFAULT_LANGUAGE,
  fallbackLng: "en",
  initAsync: false,
  interpolation: { escapeValue: false },
  returnNull: false,
});

/** The environment variable wins, so tests and scripts can pin a language over user settings. */
export function setLanguage(language: Language | undefined): Language {
  const next = environmentLanguage() ?? language ?? DEFAULT_LANGUAGE;
  if (instance.language !== next) void instance.changeLanguage(next);
  return next;
}

export function getLanguage(): Language {
  return parseLanguage(instance.language) ?? DEFAULT_LANGUAGE;
}

/** Every message in the active language; the VS Code webview receives this table as JSON. */
export function getMessages(): Messages {
  return getLanguage() === "es" ? es : en;
}

export function t(key: MessageKey, values?: Record<string, string | number>): string {
  return instance.t(key, values ?? {}) as string;
}
