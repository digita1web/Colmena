/**
 * CLI argument parsing helpers.
 * Uses yargs for robust argument parsing and validation.
 */

import type { Argv } from "yargs";
import Yargs from "yargs";
import { getCliVersion } from "./utils/version";
import { writeStderrLine } from "./utils/stdio-helpers";
import { hideBin } from "yargs/helpers";
import { isValidSessionId } from "colmena-core/common/session-id";
import { getClipboardPasteShortcutLabel } from "./utils/clipboard-paste-shortcut";
import { getLanguage, t, type MessageKey } from "colmena-core";

type HelpKey = MessageKey extends infer K ? (K extends `cliHelp.${infer Name}` ? Name : never) : never;

/** A help text in the interface language (Spanish by default, English with COLMENA_LANGUAGE=en). */
const h = (key: HelpKey, params?: Record<string, string>) => t(`cliHelp.${key}`, params);

export { isValidSessionId };

export interface ParsedCliArgs {
  /** Replace the project-level settings input. */
  settingsFile: string | undefined;
  /** Connect to OpenRouter through the browser and exit: undefined when unused, the model otherwise ("" for the default). */
  openrouter: string | undefined;
  /** Use a model running on this computer (Ollama, LM Studio) and exit: undefined when unused, the model otherwise ("" to choose). */
  local: string | undefined;
  /** The model for this run only (COLMENA_MODEL), without touching the saved settings. */
  model: string | undefined;
  /** How much the model thinks for this run only: off, low, high or max. */
  effort: string | undefined;
  /** Diagnose installation, configuration, and API access. */
  doctor: boolean;
  /** Prompt text from -p / --prompt */
  prompt: string | undefined;
  /** Run one prompt without starting the interactive TUI. */
  exec: boolean;
  /** UUID to use when creating a new session in exec mode. */
  sessionId: string | undefined;
  /** Output the final assistant message as a single JSON object. */
  json: boolean;
  /**
   * Resume session identifier:
   *   - `undefined` — --resume was not used
   *   - `true`       — --resume was used without a session ID (show picker)
   *   - `string`     — --resume <sessionId> was used
   */
  resume: string | true | undefined;
  /** Fork source session. Bare --fork selects the most recent project session. */
  fork: string | true | undefined;
  /** True when --version / -v was passed */
  version: boolean;
  /** True when --help / -h was passed */
  help: boolean;
  /** True when --last / -l was passed (resume the most recent session for the current project) */
  last: boolean;
}

function epilog(): string {
  return [
    h("epConfiguration"),
    `  ~/.colmena/settings.json     ${h("epUserSettings")}`,
    `  ./.colmena/settings.json     ${h("epProjectSettings")}`,
    `  ./.colmena/skills/*/SKILL.md  ${h("epProjectNative")}`,
    `  ./.agents/skills/*/SKILL.md   ${h("epProjectShared")}`,
    `  ./.claude/skills/*/SKILL.md   ${h("epProjectClaude")}`,
    `  ~/.colmena/skills/*/SKILL.md  ${h("epUserNative")}`,
    `  ~/.agents/skills/*/SKILL.md   ${h("epUserShared")}`,
    `  ~/.claude/skills/*/SKILL.md   ${h("epUserClaude")}`,
    "",
    h("epInside"),
    `  enter            ${h("kSend")}`,
    `  shift+enter      ${h("kNewline")}`,
    `  shift+tab        ${h("kPlan")}`,
    `  home/end         ${h("kHome")}`,
    `  alt+left/right   ${h("kWord")}`,
    `  ctrl+w           ${h("kDeleteWord")}`,
    `  ${getClipboardPasteShortcutLabel().toLowerCase().padEnd(17)}${h("kPaste")}`,
    `  ctrl+x           ${h("kClearImages")}`,
    `  ctrl+o           ${h("kExpand")}`,
    `  ctrl+y           ${h("kCopy")}`,
    `  esc              ${h("kEsc")}`,
    `  /                ${h("kMenu")}`,
    `  /skills          ${h("cSkills")}`,
    `  /model           ${h("cModel")}`,
    `  /experimental    ${h("cExperimental")}`,
    `  /plan            ${h("cPlan")}`,
    `  /new             ${h("cNew")}`,
    `  /init            ${h("cInit")}`,
    `  /resume          ${h("cResume")}`,
    `  /fork            ${h("cFork")}`,
    `  /continue        ${h("cContinue")}`,
    `  /undo            ${h("cUndo")}`,
    `  /mcp             ${h("cMcp")}`,
    `  /raw             ${h("cRaw")}`,
    `  /exit            ${h("cExit")}`,
    `  ctrl+d twice     ${h("kQuit")}`,
  ].join("\n");
}

/** yargs' own words in Spanish, in the tone of the rest of the help. */
const YARGS_SPANISH: Record<string, string> = {
  "Commands:": "Comandos:",
  "Options:": "Opciones:",
  "Examples:": "Ejemplos:",
  "Positionals:": "Argumentos:",
  boolean: "sí/no",
  count: "cuenta",
  string: "texto",
  number: "número",
  array: "lista",
  required: "obligatorio",
  default: "por defecto",
  "default:": "por defecto:",
  "choices:": "opciones:",
  "aliases:": "alias:",
  "Show help": "Muestra la ayuda",
  "Show version number": "Muestra la versión",
  "Invalid values:": "Valores no válidos:",
  "Did you mean %s?": "¿Quisiste decir %s?",
  "Argument: %s, Given: %s, Choices: %s": "Opción: %s, recibido: %s, se acepta: %s",
  "Not enough arguments following: %s": "Falta el valor de: %s",
  "Unknown argument: %s": "Opción desconocida: %s",
  "Unknown arguments: %s": "Opciones desconocidas: %s",
};

async function configureYargs(argv?: string[]) {
  const rawArgv = argv ?? hideBin(process.argv);
  const yargsInstance = Yargs(rawArgv)
    .locale(getLanguage())
    // The bundle does not ship yargs' own translations, so its words would stay in English.
    .updateStrings(getLanguage() === "es" ? YARGS_SPANISH : {})
    .scriptName("colmena")
    .usage(h("usage"))
    .command("$0 [query..]", h("command"), (yargsInstance: Argv) =>
      yargsInstance
        .option("doctor", {
          type: "boolean",
          default: false,
          describe: h("doctor"),
        })
        .option("openrouter", {
          type: "string",
          describe: h("openrouter"),
        })
        .option("local", {
          type: "string",
          describe: h("local"),
        })
        .option("model", {
          alias: "m",
          type: "string",
          requiresArg: true,
          describe: h("model"),
        })
        .option("effort", {
          type: "string",
          requiresArg: true,
          choices: ["off", "low", "high", "max"],
          describe: h("effort"),
        })
        .option("settings", {
          alias: "s",
          type: "string",
          requiresArg: true,
          describe: h("settings"),
        })
        .option("prompt", {
          alias: "p",
          type: "string",
          describe: h("prompt"),
        })
        .option("exec", {
          alias: "x",
          type: "boolean",
          default: false,
          describe: h("exec"),
        })
        .option("session-id", {
          type: "string",
          requiresArg: true,
          describe: h("sessionId"),
        })
        .option("json", {
          type: "boolean",
          default: false,
          describe: h("json"),
        })
        .option("resume", {
          alias: "r",
          type: "string",
          describe: h("resume"),
        })
        .option("fork", {
          alias: "f",
          type: "string",
          describe: h("fork"),
        })
        .option("last", {
          alias: "l",
          type: "boolean",
          default: false,
          describe: h("last"),
        })
        .check((argv: { [x: string]: unknown }) => {
          const query = argv["query"] as string | string[] | undefined;
          const hasPositionalQuery = Array.isArray(query) ? query.length > 0 : !!query;
          const prompt = argv["prompt"] as string | undefined;
          const exec = argv["exec"] === true;
          const sessionId = argv["session-id"] as string | undefined;

          if (
            argv["doctor"] === true &&
            (prompt !== undefined ||
              hasPositionalQuery ||
              exec ||
              sessionId !== undefined ||
              argv["json"] === true ||
              argv["resume"] !== undefined ||
              argv["fork"] !== undefined ||
              argv["last"] === true)
          )
            return h("errDoctor");

          if (
            argv["openrouter"] !== undefined &&
            (argv["doctor"] === true ||
              prompt !== undefined ||
              hasPositionalQuery ||
              exec ||
              sessionId !== undefined ||
              argv["json"] === true ||
              argv["resume"] !== undefined ||
              argv["fork"] !== undefined ||
              argv["last"] === true)
          ) {
            return h("errOpenRouter");
          }

          if (
            argv["local"] !== undefined &&
            (argv["openrouter"] !== undefined ||
              argv["doctor"] === true ||
              prompt !== undefined ||
              hasPositionalQuery ||
              exec ||
              argv["resume"] !== undefined ||
              argv["fork"] !== undefined ||
              argv["last"] === true)
          ) {
            return h("errLocal");
          }

          if (typeof argv["settings"] === "string" && argv["settings"].trim() === "") {
            return h("errSettingsEmpty");
          }

          if (sessionId !== undefined) {
            if (!exec) return h("errSessionIdExec");
            if (argv["resume"] !== undefined || argv["fork"] !== undefined || argv["last"] === true) {
              return h("errSessionIdCombo");
            }
            if (!isValidSessionId(sessionId)) {
              return h("errSessionIdInvalid", { id: sessionId });
            }
          }
          if (argv["json"] === true && !exec) return h("errJsonExec");

          if (prompt && hasPositionalQuery) {
            return h("errPromptBoth");
          }
          // bare --resume conflicts with --prompt
          if (argv["resume"] === "" && prompt) {
            return h("errResumePrompt");
          }
          // --last conflicts with --resume
          if (argv["last"] === true && argv["resume"] !== undefined) {
            return h("errLastResume");
          }
          if (argv["fork"] !== undefined && argv["resume"] !== undefined) {
            return h("errForkResume");
          }
          if (argv["last"] === true && argv["fork"] !== undefined) {
            return h("errLastFork");
          }
          // validate --resume <sessionId> format if provided
          if (argv["resume"] && argv["resume"] !== "" && !isValidSessionId(argv["resume"] as string)) {
            return h("errIdInvalidExample", { id: String(argv["resume"]) });
          }
          if (argv["fork"] && argv["fork"] !== "" && !isValidSessionId(argv["fork"] as string)) {
            return h("errIdInvalidExample", { id: String(argv["fork"]) });
          }
          // empty prompt is meaningless
          if (prompt !== undefined && prompt.trim() === "") {
            return h("errPromptEmpty");
          }
          if (exec && (prompt === undefined || prompt.trim() === "")) {
            return h("errExecPrompt");
          }
          if (exec && argv["resume"] === "") {
            return h("errExecResume");
          }
          return true;
        })
    )
    .example("colmena", h("exLaunch"))
    .example("colmena --doctor", h("exDoctor"))
    .example("colmena -p <prompt>", h("exPrompt"))
    .example("colmena -x -p <prompt>", h("exExec"))
    .example("colmena -r, --resume [sessionId]", h("exResume"))
    .example("colmena -f, --fork [sessionId]", h("exFork"))
    .example(`cat error.log | colmena -x -p "${h("exPipePrompt")}"`, h("exPipe"))
    .epilog(epilog())
    .strict()
    .demandCommand(0, 0)
    .wrap(Math.min(process.stdout.columns || 80, 120));
  yargsInstance
    .version(await getCliVersion())
    .alias("v", "version")
    .help()
    .alias("h", "help");
  yargsInstance.wrap(yargsInstance.terminalWidth());
  return yargsInstance;
}

/**
 * Parse CLI arguments with validation.
 *
 * On validation failure the `.fail()` handler prints the error, shows help,
 * and calls `process.exit(1)`, so this function always either returns a
 * valid `ParsedCliArgs` or terminates the process.
 */
export async function parseArguments(argv?: string[]): Promise<ParsedCliArgs> {
  const y = (await configureYargs(argv)).exitProcess(false).fail((msg, _err, yargs) => {
    writeStderrLine(msg || _err?.message || "Unknown error");
    yargs.showHelp();
    process.exit(1);
  });

  const parsed = y.parseSync() as Record<string, unknown>;

  const resumeRaw = parsed.resume as string | undefined;
  let resume: ParsedCliArgs["resume"];
  if (resumeRaw === undefined) {
    resume = undefined;
  } else if (resumeRaw === "") {
    resume = true;
  } else {
    resume = resumeRaw;
  }

  const forkRaw = parsed.fork as string | undefined;
  let fork: ParsedCliArgs["fork"];
  if (forkRaw === undefined) {
    fork = undefined;
  } else if (forkRaw === "") {
    fork = true;
  } else {
    fork = forkRaw;
  }

  return {
    settingsFile: parsed.settings as string | undefined,
    openrouter: typeof parsed.openrouter === "string" ? parsed.openrouter.trim() : undefined,
    local: typeof parsed.local === "string" ? parsed.local.trim() : undefined,
    model: typeof parsed.model === "string" && parsed.model.trim() ? parsed.model.trim() : undefined,
    effort: typeof parsed.effort === "string" ? parsed.effort : undefined,
    doctor: parsed.doctor === true,
    prompt: parsed.prompt as string | undefined,
    exec: parsed.exec === true,
    sessionId: (parsed["session-id"] as string | undefined)?.toLowerCase(),
    json: parsed.json === true,
    resume,
    fork,
    version: parsed.version === true,
    help: parsed.help === true,
    last: parsed.last === true,
  };
}
