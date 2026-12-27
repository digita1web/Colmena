import {
  DEFAULT_BASE_URL,
  OPENROUTER_DEFAULT_MODEL,
  isOpenRouterBaseUrl,
  listOpenRouterModels,
  resolveApiKeySetup,
  resolveEffectivePlusSettings,
  startOpenRouterSignIn,
  submitApiKey,
  t,
  verifyAndSavePlusKey,
  writeProviderConnection,
  type ApiKeySetup,
  type OpenRouterModel,
  type OpenRouterSignIn,
  type ProviderConnection,
  type ResolvedDeepcodingSettings,
  type SettingsTrace,
} from "colmena-core";

type SetupState =
  | ReturnType<typeof submitApiKey>
  | { step: "input"; endpoint?: string | null; provider?: "deepseek" | "openrouter"; error?: string }
  | { step: "verifying" }
  | { step: "connecting" }
  | { step: "loadingModels" };

/** What the page needs from VS Code: opening the browser and a searchable model picker. */
export type ProviderSetupHost = {
  openExternal: (url: string) => Promise<unknown>;
  /** Shows the models (VS Code's quick pick, with search) and resolves with the chosen id. */
  pickModel: (models: OpenRouterModel[], suggested: string) => Promise<string | undefined>;
  startSignIn?: () => Promise<OpenRouterSignIn>;
  listModels?: (signal: AbortSignal) => Promise<OpenRouterModel[]>;
  saveConnection?: (connection: ProviderConnection) => void;
};

// One instance per chat view. Never put a key in a webview response or session state.
export class ApiKeySetupController {
  private setup: ApiKeySetup | null = null;
  private pendingKey?: string;
  private verification?: AbortController;
  private signIn?: OpenRouterSignIn;
  private skipped = false;

  constructor(
    private readonly settings: (trace: SettingsTrace) => ResolvedDeepcodingSettings,
    private readonly post: (message: { type: "apiKeySetup" } & SetupState) => void,
    private readonly verify = verifyAndSavePlusKey,
    private readonly host?: ProviderSetupHost
  ) {}

  private readSetup() {
    const trace: SettingsTrace = { sources: {}, ignored: [] };
    return resolveApiKeySetup(this.settings(trace), trace);
  }

  /**
   * Whether the page should show. Without a key it always does; with `force` (the "Configure
   * provider and model" command) it shows even when a key is set, so the user can switch.
   */
  start(force = false): boolean {
    this.dispose();
    if (this.skipped && !force) return false;
    if (force) this.skipped = false;
    try {
      this.setup = this.readSetup();
      if (!this.setup && force) {
        const settings = this.settings({ sources: {}, ignored: [] });
        this.setup = {
          baseURL: settings.baseURL,
          subscriptionPlan: resolveEffectivePlusSettings(settings).subscriptionPlan,
        };
      }
    } catch {
      // Preserve the existing error path for invalid configurations.
      return false;
    }
    return this.setup !== null;
  }

  private showInput({ baseURL }: ApiKeySetup, error?: string) {
    let endpoint: string | null = null;
    const openRouter = isOpenRouterBaseUrl(baseURL);
    if (baseURL !== DEFAULT_BASE_URL && !openRouter) {
      try {
        endpoint = new URL(baseURL).origin;
      } catch {
        endpoint = "invalid URL";
      }
    }
    this.post({
      type: "apiKeySetup",
      step: "input",
      endpoint,
      // The provider choice exists only where the host can open a browser and pick models.
      ...(this.host ? { provider: openRouter ? "openrouter" : "deepseek" } : {}),
      ...(error ? { error } : {}),
    });
  }

  private cancelVerification() {
    this.verification?.abort();
    this.verification = undefined;
    this.pendingKey = undefined;
    this.signIn?.cancel();
    this.signIn = undefined;
  }

  dispose() {
    this.cancelVerification();
    this.setup = null;
  }

  private finish() {
    this.dispose();
    this.post({ type: "apiKeySetup", step: "done" });
  }

  /** After an OpenRouter key arrived: pick the model, then save address, key and model together. */
  private async chooseModelAndSave(key: string, controller: AbortController) {
    if (!this.host || !this.setup) return;
    this.post({ type: "apiKeySetup", step: "loadingModels" });
    let models: OpenRouterModel[];
    try {
      models = await (this.host.listModels ?? listOpenRouterModels)(controller.signal);
    } catch {
      if (controller.signal.aborted) return;
      this.verification = undefined;
      this.showInput({ ...this.setup, baseURL: "https://openrouter.ai/api/v1" }, t("apiKeySetup.errModels"));
      return;
    }
    if (controller.signal.aborted) return;
    const model = await this.host.pickModel(models, OPENROUTER_DEFAULT_MODEL);
    if (controller.signal.aborted) return;
    this.verification = undefined;
    if (!model) {
      this.showInput({ ...this.setup, baseURL: "https://openrouter.ai/api/v1" }, t("apiKeySetup.errNoModel"));
      return;
    }
    try {
      (this.host.saveConnection ?? writeProviderConnection)({ provider: "openrouter", apiKey: key, model });
    } catch {
      this.showInput({ ...this.setup, baseURL: "https://openrouter.ai/api/v1" }, t("apiKeySetup.errSaveUser"));
      return;
    }
    this.finish();
  }

  async handle(message: Record<string, unknown>) {
    if (!this.setup) return;
    if (message.action === "ready") {
      // VS Code can recreate the page after the sidebar has been hidden.
      this.cancelVerification();
      this.showInput(this.setup);
      return;
    }
    if (message.action === "skip") {
      this.skipped = true;
      this.finish();
      return;
    }
    if (message.action === "back") {
      this.cancelVerification();
      if (this.host) this.showInput(this.setup);
      else this.post({ type: "apiKeySetup", step: "input" });
      return;
    }
    if (this.verification) return;

    // OpenRouter: sign in through the browser (PKCE), or paste a key; then choose the model.
    if (this.host && message.action === "connectOpenRouter") {
      const controller = new AbortController();
      this.verification = controller;
      this.post({ type: "apiKeySetup", step: "connecting" });
      let key: string;
      try {
        const signIn = await (this.host.startSignIn ?? (() => startOpenRouterSignIn()))();
        this.signIn = signIn;
        await this.host.openExternal(signIn.url.toString());
        key = await signIn.key;
      } catch (error) {
        if (controller.signal.aborted) return;
        this.verification = undefined;
        this.signIn = undefined;
        const reason = error instanceof Error ? error.message : String(error);
        this.showInput(
          { ...this.setup, baseURL: "https://openrouter.ai/api/v1" },
          t("apiKeySetup.errConnect", { reason })
        );
        return;
      }
      this.signIn = undefined;
      await this.chooseModelAndSave(key, controller);
      return;
    }
    if (this.host && message.action === "submitOpenRouterKey" && typeof message.key === "string") {
      const key = message.key.trim();
      if (!key || /[\s\p{Cc}]/u.test(key)) {
        this.showInput({ ...this.setup, baseURL: "https://openrouter.ai/api/v1" }, t("apiKeySetup.errEmpty"));
        return;
      }
      const controller = new AbortController();
      this.verification = controller;
      await this.chooseModelAndSave(key, controller);
      return;
    }

    const confirming = message.action === "confirm" && this.pendingKey;
    const submitting = message.action === "submit" && !this.pendingKey && typeof message.key === "string";
    if (!confirming && !submitting) return;

    // Settings can change while the sidebar is open, e.g. after CLI setup.
    let current;
    try {
      current = this.readSetup();
    } catch {
      this.pendingKey = undefined;
      this.post({ type: "apiKeySetup", step: "input", error: "Unable to read settings. Check your configuration." });
      return;
    }
    if (!current) {
      // A key is already set: the "Configure provider and model" command, switching to DeepSeek or
      // replacing its key. The model stays when it is already a DeepSeek one.
      if (submitting && this.host) {
        const model = this.settings({ sources: {}, ignored: [] }).model;
        try {
          (this.host.saveConnection ?? writeProviderConnection)({
            provider: "deepseek",
            apiKey: String(message.key),
            model: model.startsWith("deepseek") ? model : "deepseek-flash",
          });
        } catch {
          this.showInput(this.setup, t("apiKeySetup.errSaveUser"));
          return;
        }
      }
      return this.finish();
    }
    if (current.baseURL !== this.setup.baseURL || current.subscriptionPlan !== this.setup.subscriptionPlan) {
      this.pendingKey = undefined;
      this.setup = current;
      this.showInput(current);
      return;
    }
    if (!confirming) {
      const key = String(message.key).trim();
      const result = submitApiKey(current, key);
      if (result.step === "done") return this.finish();
      if (result.step === "confirm") this.pendingKey = key;
      this.post({ type: "apiKeySetup", ...result });
      return;
    }

    const key = confirming;
    this.pendingKey = undefined;
    const controller = new AbortController();
    this.verification = controller;
    this.post({ type: "apiKeySetup", step: "verifying" });
    const error = await this.verify(key, controller.signal).catch(
      () => "Unable to verify the API Key. Please try again later."
    );
    if (controller.signal.aborted) return;
    this.verification = undefined;
    if (!error) return this.finish();
    this.post({ type: "apiKeySetup", step: "input", error });
  }
}
