import { OPENROUTER_DEFAULT_MODEL, openInBrowser, startOpenRouterSignIn, writeProviderConnection } from "colmena-core";

/**
 * `colmena --openrouter [model]`: connects to OpenRouter the way the VS Code panel does, through the
 * browser with PKCE, and saves the address, the key and the model in the user's settings. The key
 * is never printed. Messages are in Spanish, the product's language.
 */
export async function runOpenRouterSetup(model: string): Promise<number> {
  const chosen = model || OPENROUTER_DEFAULT_MODEL;
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  try {
    const signIn = await startOpenRouterSignIn({ signal: controller.signal });
    process.stdout.write(
      "Abriendo OpenRouter en el navegador. Inicia sesión y autoriza a Colmena; la clave llega sola.\n" +
        `Si el navegador no se abre, entra a esta dirección:\n  ${signIn.url.toString()}\n\n` +
        "Esperando… (Ctrl+C para cancelar)\n"
    );
    openInBrowser(signIn.url);
    const key = await signIn.key;
    writeProviderConnection({ provider: "openrouter", apiKey: key, model: chosen });
    process.stdout.write(
      `Listo: Colmena quedó conectada a OpenRouter con el modelo ${chosen}.\n` +
        "Para cambiar de modelo, usa /model dentro de Colmena o pon otro con: colmena --openrouter <modelo>.\n" +
        "Los nombres de los modelos están en https://openrouter.ai/models\n"
    );
    return 0;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    process.stderr.write(`No se pudo conectar con OpenRouter: ${reason}\n`);
    return 1;
  } finally {
    process.off("SIGINT", stop);
  }
}
