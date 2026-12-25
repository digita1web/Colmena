import { settingsEnvVarName, writeUserApiKey, type ResolvedDeepcodingSettings, type SettingsTrace } from "./settings";
import {
  checkPlusSubscription,
  getPlusApiKeyRegion,
  normalizePlusApiKey,
  resolveEffectivePlusSettings,
  resolveOpenAIConnection,
  writeDeepcodePlusApiKey,
  type SubscriptionPlan,
} from "./common/plus-subscription";
import { t } from "./common/i18n";

export type ApiKeySetup = {
  baseURL: string;
  subscriptionPlan: SubscriptionPlan;
  regularKeyOverride?: string;
};

export function resolveApiKeySetup(settings: ResolvedDeepcodingSettings, trace: SettingsTrace): ApiKeySetup | null {
  const plus = resolveEffectivePlusSettings(settings);
  if (resolveOpenAIConnection(settings, plus.apiKey, plus.subscriptionPlan).apiKey) return null;
  // A blank higher-priority value can hide an existing user key. Don't overwrite it.
  const source = trace.sources["env.API_KEY"]?.[0];
  const regularKeyOverride =
    source === "environment.API_KEY"
      ? settingsEnvVarName("API_KEY")
      : source === "project.env.API_KEY"
        ? t("apiKeySetup.projectOverride")
        : undefined;
  return { baseURL: settings.baseURL, subscriptionPlan: plus.subscriptionPlan, regularKeyOverride };
}

export function submitApiKey(
  setup: ApiKeySetup,
  input: string
): { step: "input"; error: string } | { step: "confirm"; cn: boolean; question: string } | { step: "done" } {
  const key = input.trim();
  if (!key) return { step: "input", error: t("apiKeySetup.errEmpty") };
  if (/[\p{Cc}\u2028\u2029]/u.test(key)) return { step: "input", error: t("apiKeySetup.errMultiline") };
  const region = getPlusApiKeyRegion(key);
  if (region) {
    if (setup.subscriptionPlan === "off") {
      return {
        step: "input",
        error: t("apiKeySetup.errPlusDisabled"),
      };
    }
    const cn = region === "cn";
    return {
      step: "confirm",
      cn,
      question: t("apiKeySetup.confirmPlus"),
    };
  }
  if (setup.subscriptionPlan === "on") {
    return { step: "input", error: t("apiKeySetup.errPlusRequired") };
  }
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

export type PlusSetupDependencies = {
  checkSubscription?: typeof checkPlusSubscription;
  saveKey?: (apiKey: string) => void;
};

export async function verifyAndSavePlusKey(
  answer: string,
  signal: AbortSignal,
  dependencies: PlusSetupDependencies = {}
): Promise<string | undefined> {
  let key: string;
  try {
    key = normalizePlusApiKey(answer)!;
  } catch {
    return t("apiKeySetup.errFormat");
  }

  const status = await (dependencies.checkSubscription ?? checkPlusSubscription)(key, signal);
  signal.throwIfAborted();
  if (status !== "full ability") {
    return status === "api only" ? t("apiKeySetup.errNoPlus") : t("apiKeySetup.errVerify");
  }
  try {
    (dependencies.saveKey ?? writeDeepcodePlusApiKey)(key);
  } catch {
    return t("apiKeySetup.errSavePlus");
  }
  return undefined;
}
