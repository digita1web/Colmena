import { settingsEnvVarName, writeUserApiKey, type ResolvedDeepcodingSettings, type SettingsTrace } from "./settings";
import { t } from "./common/i18n";

export type ApiKeySetup = {
  baseURL: string;
  regularKeyOverride?: string;
};

export function resolveApiKeySetup(settings: ResolvedDeepcodingSettings, trace: SettingsTrace): ApiKeySetup | null {
  if (settings.apiKey) return null;
  // A blank higher-priority value can hide an existing user key. Don't overwrite it.
  const source = trace.sources["env.API_KEY"]?.[0];
  const regularKeyOverride =
    source === "environment.API_KEY"
      ? settingsEnvVarName("API_KEY")
      : source === "project.env.API_KEY"
        ? t("apiKeySetup.projectOverride")
        : undefined;
  return { baseURL: settings.baseURL, regularKeyOverride };
}

export function submitApiKey(setup: ApiKeySetup, input: string): { step: "input"; error: string } | { step: "done" } {
  const key = input.trim();
  if (!key) return { step: "input", error: t("apiKeySetup.errEmpty") };
  if (/[\p{Cc}\u2028\u2029]/u.test(key)) return { step: "input", error: t("apiKeySetup.errMultiline") };
  if (setup.regularKeyOverride) {
    return {
      step: "input",
      error: t("apiKeySetup.errOverride", { source: setup.regularKeyOverride }),
    };
  }
  try {
    writeUserApiKey(key);
    return { step: "done" };
  } catch {
    return { step: "input", error: t("apiKeySetup.errSaveUser") };
  }
}
