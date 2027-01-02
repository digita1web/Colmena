import {
  contextFix,
  detectLocalServers,
  findOllama,
  loadOllamaModel,
  ollamaPowerCommand,
  localModelProblems,
  writeLocalConnection,
  type LocalModel,
  type LocalServer,
} from "colmena-core";

const NAMES = { ollama: "Ollama", lmstudio: "LM Studio" } as const;

/**
 * `colmena --local [model]`: finds Ollama or LM Studio running on this computer, picks the model
 * (the one named, or the one already loaded, or the first), checks that it can call tools and that
 * its context holds Colmena's instructions, and saves it in the user's settings. Nothing is sent
 * anywhere but this computer. Messages are in Spanish, the product's language.
 */
export async function runLocalSetup(
  requested: string,
  deps: {
    detect?: typeof detectLocalServers;
    load?: typeof loadOllamaModel;
    write?: typeof writeLocalConnection;
    findOllama?: typeof findOllama;
    out?: (text: string) => void;
  } = {}
): Promise<number> {
  const out = deps.out ?? ((text: string) => process.stdout.write(text));
  const servers = await (deps.detect ?? detectLocalServers)();
  if (servers.length === 0) {
    const ollama = (deps.findOllama ?? findOllama)();
    if (ollama.installed) {
      out(
        "Ollama está instalado, pero apagado.\n\n" +
          `Enciéndelo con:  ${ollamaPowerCommand("start", ollama)}\n` +
          "y vuelve a correr colmena --local. Para apagarlo después: " +
          `${ollamaPowerCommand("stop", ollama)}\n`
      );
      return 1;
    }
    out(
      "No encontré ningún modelo local corriendo en tu equipo.\n\n" +
        "Instala uno de estos y vuelve a correr colmena --local:\n" +
        "  Ollama:    https://ollama.com/download   después: ollama serve  y  ollama pull qwen2.5-coder:7b\n" +
        "  LM Studio: https://lmstudio.ai            descarga un modelo y activa el servidor (Developer, Start Server)\n\n" +
        "Para que Colmena trabaje bien, el modelo necesita unos 16.000 tokens de contexto y saber usar herramientas.\n"
    );
    return 1;
  }
  const all = servers.flatMap((server) => server.models.map((model) => ({ server, model })));
  if (all.length === 0) {
    const server = servers[0]!;
    out(
      `${NAMES[server.kind]} está corriendo, pero no tiene modelos.\n` +
        (server.kind === "ollama"
          ? "Descarga uno con: ollama pull qwen2.5-coder:7b   (o qwen2.5-coder:1.5b en un equipo sin tarjeta de video)\n"
          : "Descarga uno desde la pestaña Discover de LM Studio.\n")
    );
    return 1;
  }
  let choice: { server: LocalServer; model: LocalModel } | undefined;
  if (requested) {
    choice =
      all.find(({ model }) => model.name === requested) ?? all.find(({ model }) => model.name.startsWith(requested));
    if (!choice) {
      out(
        `No encontré el modelo "${requested}". Los que hay:\n${all.map(({ server, model }) => `  ${model.name}  (${NAMES[server.kind]})`).join("\n")}\n`
      );
      return 1;
    }
  } else {
    // The one already loaded first, then one that can call tools.
    choice =
      all.find(({ model }) => model.loadedContext !== null && model.tools !== false) ??
      all.find(({ model }) => model.tools === true) ??
      all[0];
  }
  const { server } = choice!;
  let model = choice!.model;
  if (server.kind === "ollama" && model.loadedContext === null) {
    out(`Cargando ${model.name} en Ollama para ver con cuánto contexto trabaja...\n`);
    const loaded = await (deps.load ?? loadOllamaModel)(server.baseURL.replace(/\/v1$/, ""), model.name);
    model = { ...model, loadedContext: loaded };
  }
  (deps.write ?? writeLocalConnection)({
    baseURL: server.baseURL,
    model: model.name,
    contextWindow: model.loadedContext,
  });
  out(`Listo: Colmena usa ${model.name} en ${NAMES[server.kind]}, en tu equipo. Nada sale de él.\n`);
  const problems = localModelProblems(model);
  if (problems.includes("no-tools"))
    out(
      "⚠ Este modelo no sabe usar herramientas: podrá conversar, pero no leer, editar ni correr comandos. Elige otro, por ejemplo qwen2.5-coder.\n"
    );
  if (problems.includes("context-small"))
    out(
      `⚠ Está cargado con ${model.loadedContext} tokens de contexto, y las instrucciones de Colmena ocupan unos 10.000: el servidor cortaría el comienzo de cada pedido. Dale al menos 16.384:\n  ${contextFix(server.kind)}\n`
    );
  if (problems.includes("context-unknown"))
    out(
      `ℹ No pude saber con cuánto contexto está cargado. Si el modelo parece perder las instrucciones, dale al menos 16.384 tokens:\n  ${contextFix(server.kind)}\n`
    );
  if (all.length > 1)
    out(
      `Otros modelos disponibles: ${all
        .filter((entry) => entry !== choice)
        .map(({ model: other }) => other.name)
        .join(", ")}. Cámbialo con: colmena --local <modelo>\n`
    );
  out("Para volver a DeepSeek u OpenRouter, pon tu clave de nuevo desde Colmena o usa colmena --openrouter.\n");
  return 0;
}
