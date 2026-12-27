/**
 * Commands a read-only subagent may run. The permission system classifies a bash command by the
 * side effects the model declares; here Colmena reads the command itself and allows only programs
 * that inspect the project or run its checks. Anything it cannot read with confidence is refused.
 */

/** Programs that only read, whatever their arguments (apart from the exceptions checked below). */
const READ_ONLY_PROGRAMS = new Set([
  "cat",
  "head",
  "tail",
  "wc",
  "ls",
  "tree",
  "pwd",
  "echo",
  "printf",
  "grep",
  "egrep",
  "rg",
  "ag",
  "awk",
  "sort",
  "uniq",
  "cut",
  "tr",
  "diff",
  "cmp",
  "file",
  "stat",
  "du",
  "jq",
  "which",
  "type",
  "true",
  "false",
  "test",
  "basename",
  "dirname",
  "realpath",
  "readlink",
  "nl",
  "column",
  "sed",
  "find",
  "git",
  "node",
  "npm",
  "pnpm",
  "yarn",
  "bun",
  "npx",
  "pytest",
  "ruff",
  "mypy",
  "cargo",
  "go",
  "tsc",
  "eslint",
  "python",
  "python3",
]);

const GIT_READ_SUBCOMMANDS = new Set([
  "status",
  "diff",
  "log",
  "show",
  "blame",
  "grep",
  "ls-files",
  "ls-tree",
  "rev-parse",
  "describe",
  "shortlog",
  "cat-file",
  "merge-base",
  "branch",
  "tag",
  "remote",
]);

/** Package-manager subcommands that run the project's own checks. */
const PACKAGE_SUBCOMMANDS = new Set(["test", "t", "run", "ls", "list", "outdated", "audit", "why", "view", "info"]);
/** Scripts `npm run` may start: the project's checks, never "deploy" or "release". */
const CHECK_SCRIPT =
  /^(test|tests|lint|typecheck|type-check|types|check|tsc|format:check|fmt:check|(test|lint|check|typecheck):[\w:.-]+)$/;
/** A sed script that only prints: `10,20p`, `$p`, `/pattern/p`. No e, w, W or s///e, which run or write. */
const SED_PRINT_SCRIPT = /^((\d+|\$|\/[^/]*\/)(,(\d+|\$|\/[^/]*\/))?p)(;(\d+|\$|\/[^/]*\/)(,(\d+|\$|\/[^/]*\/))?p)*$/;
/** git options that run programs or write files: -c (config such as core.pager), --output, external diff, pager for grep. */
const GIT_UNSAFE_OPTION =
  /^(-c|--config-env|--exec-path|--output|--ext-diff|-O|--open-files-in-pager|--upload-pack|--receive-pack)/;
const NPX_TOOLS = new Set(["tsc", "eslint", "vitest", "jest", "mocha", "prettier", "biome", "oxlint", "knip"]);

const SEPARATOR = /&&|\|\||;|\||&|\n/;
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=\S*\s+/;
const WRAPPER =
  /^(?:time|command|nice(?:\s+-n\s*-?\d+)?|timeout(?:\s+-{1,2}[A-Za-z-]+(?:[= ]\S+)?)*\s+\d+(?:\.\d+)?[smhd]?)\s+/;
// Redirections that cannot write a file: to stderr/stdout or /dev/null.
const HARMLESS_REDIRECTION = /\d*>&\d+|\d*>>?\s*\/dev\/null|&>\s*\/dev\/null/g;

function words(segment: string): string[] {
  return segment.trim().split(/\s+/).filter(Boolean);
}

function segmentIsReadOnly(raw: string): boolean {
  let text = raw
    .trim()
    .replace(/^\(+\s*/, "")
    .replace(/\s*\)+$/, "");
  if (!text) return true;
  for (let previous = ""; previous !== text; ) {
    previous = text;
    text = text.replace(ENV_ASSIGNMENT, "").replace(WRAPPER, "");
  }
  const [program, ...args] = words(text);
  const name = program.split("/").pop() ?? program;
  if (!READ_ONLY_PROGRAMS.has(name)) return false;
  switch (name) {
    case "sed": {
      // Only `sed -n '<print script>' files`: other scripts can run commands (e) or write files (w).
      const flags = args.filter((arg) => arg.startsWith("-"));
      const [script] = args.filter((arg) => !arg.startsWith("-"));
      const unquoted = (script ?? "").replace(/^(['"])(.*)\1$/, "$2");
      return flags.length > 0 && flags.every((flag) => flag === "-n") && SED_PRINT_SCRIPT.test(unquoted);
    }
    case "awk":
      // system() and "cmd" | getline run programs; print > file is refused with every redirection.
      return !args.some((arg) => /system|getline|\|/.test(arg));
    case "rg":
      return !args.some((arg) => arg === "--pre" || arg.startsWith("--pre="));
    case "sort":
      return !args.some(
        (arg) => /^-[a-zA-Z]*o/.test(arg) || arg.startsWith("--output") || arg.startsWith("--compress-program")
      );
    case "tree":
      return !args.some((arg) => arg === "-o" || arg.startsWith("--output"));
    case "find":
      return !args.some((arg) =>
        ["-delete", "-exec", "-execdir", "-ok", "-okdir", "-fprint", "-fprintf", "-fls"].includes(arg)
      );
    case "git": {
      if (args.some((arg) => GIT_UNSAFE_OPTION.test(arg))) return false;
      const sub = args.find((arg) => !arg.startsWith("-"));
      if (!sub || !GIT_READ_SUBCOMMANDS.has(sub)) return false;
      // Listing branches, tags or remotes reads; creating or deleting them does not.
      if (["branch", "tag", "remote"].includes(sub))
        return args
          .filter((arg) => arg !== sub)
          .every((arg) => arg.startsWith("-") && !/^-[dDmMcC]$|^--(delete|move|copy|set|add)/.test(arg));
      return true;
    }
    case "npm":
    case "pnpm":
    case "yarn":
    case "bun": {
      const sub = args[0];
      if (sub === undefined || !PACKAGE_SUBCOMMANDS.has(sub)) return false;
      if (sub === "run") return CHECK_SCRIPT.test(args[1] ?? "");
      return true;
    }
    case "npx": {
      const tool = args.find((arg) => !arg.startsWith("-"));
      return tool !== undefined && NPX_TOOLS.has(tool);
    }
    case "node":
      return args[0] === "--test" || args[0] === "--check" || args[0] === "--version";
    case "python":
    case "python3":
      return args[0] === "-m" && ["pytest", "mypy", "ruff", "unittest"].includes(args[1] ?? "");
    case "cargo":
      return ["test", "check", "clippy", "tree", "metadata"].includes(args[0] ?? "");
    case "go":
      return ["test", "vet", "list", "build", "version"].includes(args[0] ?? "");
    case "ruff":
      return args[0] === "check" && !args.includes("--fix");
    case "eslint":
      return !args.includes("--fix");
    default:
      return true;
  }
}

/** Whether a read-only subagent may run this shell command. */
export function isReadOnlyCommand(command: string): boolean {
  // Command and process substitution can hide any program inside an allowed one.
  if (/`|\$\(|<\(|>\(/.test(command)) return false;
  const withoutHarmless = command.replace(HARMLESS_REDIRECTION, " ");
  if (/>/.test(withoutHarmless)) return false;
  return withoutHarmless.split(SEPARATOR).every(segmentIsReadOnly);
}
