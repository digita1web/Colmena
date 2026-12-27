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
/**
 * Long options that make a checker write files or run other code: formatters and fixers, report and
 * output files, build modes, plugins, reporters, loaders, wrappers. Matched also by any unambiguous
 * prefix (npx prettier --wri is --write), as the tools themselves accept them.
 */
const RISKY_LONG_OPTIONS = [
  "write",
  "fix",
  "fix-only",
  "apply",
  "apply-unsafe",
  "unsafe",
  "output",
  "outfile",
  "output-file",
  "outputfile",
  "out",
  "outdir",
  "declarationdir",
  "tsbuildinfofile",
  "build",
  "init",
  "watch",
  "junitxml",
  "junit-xml",
  "junit-prefix",
  "result-log",
  "basetemp",
  "cov-report",
  "html",
  "html-report",
  "json-report",
  "report-log",
  "xml-report",
  "linecount-report",
  "emit",
  "coverprofile",
  "cpuprofile",
  "memprofile",
  "blockprofile",
  "mutexprofile",
  "trace",
  "exec",
  "toolexec",
  "vettool",
  "config",
  "script-shell",
  "shell",
  "package",
  "require",
  "import",
  "loader",
  "experimental-loader",
  "test-reporter",
  "test-reporter-destination",
  "reporter",
  "plugins",
  "plugin",
  "setup-files",
  "global-setup",
  "prefix",
  "userconfig",
  "globalconfig",
];
/** Whole option names that only happen to begin a risky one: --test is not --test-reporter. */
const COMPLETE_SAFE_OPTIONS = new Set([
  "test",
  "cache",
  "color",
  "check",
  "quiet",
  "verbose",
  "version",
  "help",
  "list",
  "all",
  "coverage",
  "exit",
  "bail",
  "silent",
  "noemit",
  "pretty",
  "strict",
]);

/** Short options with the same effect (-o out, -w write, -b build, -p plugin...), attached or not. */
const RISKY_SHORT_OPTION = /^-(o|w|b|p)/;

/** Whether a tool's arguments carry an option that writes files or runs other code. */
function hasRiskyOption(args: readonly string[]): boolean {
  return args.some((arg) => {
    if (arg === "--") return false;
    if (arg.startsWith("--")) {
      const name = arg.slice(2).split("=")[0]!.toLowerCase();
      if (RISKY_LONG_OPTIONS.includes(name)) return true;
      // A complete option that is merely the start of a risky one (--test, --cache) is that option.
      if (COMPLETE_SAFE_OPTIONS.has(name)) return false;
      return name.length >= 2 && RISKY_LONG_OPTIONS.some((option) => option.startsWith(name));
    }
    return arg.startsWith("-") && RISKY_SHORT_OPTION.test(arg);
  });
}

/** Scripts `npm run` may start: the project's checks, never "deploy" or "release". */
const CHECK_SCRIPT =
  /^(test|tests|lint|typecheck|type-check|types|check|tsc|format:check|fmt:check|(test|lint|check|typecheck):[\w:.-]+)$/;
/** A sed script that only prints: `10,20p`, `$p`, `/pattern/p`. No e, w, W or s///e, which run or write. */
const SED_PRINT_SCRIPT = /^((\d+|\$|\/[^/]*\/)(,(\d+|\$|\/[^/]*\/))?p)(;(\d+|\$|\/[^/]*\/)(,(\d+|\$|\/[^/]*\/))?p)*$/;
/**
 * What listing a branch, tag or remote may take: short flags and long options from this list only.
 * Anything else may create, delete, rename or retrack one.
 */
const GIT_LIST_SHORT = { branch: /^-[arvl]+$/, tag: /^-[ln]\d*$/, remote: /^-v$/ } as const;
const GIT_LIST_LONG =
  /^--(all|remotes|list|verbose|merged|no-merged|contains|no-contains|points-at|sort|format|show-current|color|no-color|column|no-column|ignore-case|abbrev|no-abbrev)(=|$)/;
/** git options that run programs or write files: -c (config such as core.pager), --output, external diff, pager for grep. */
const GIT_UNSAFE_OPTION =
  /^(-c|--config-env|--exec-path|--output|--ext-diff|-O|--open-files-in-pager|--upload-pack|--receive-pack)/;
const NPX_TOOLS = new Set(["tsc", "eslint", "vitest", "jest", "mocha", "prettier", "biome", "oxlint", "knip"]);

const SEPARATOR = /&&|\|\||;|\||&|\n/;
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=\S*\s+/;
/**
 * The only variables a read-only command may set in front of it. Any other one could make a program
 * load code (LD_PRELOAD, NODE_OPTIONS, RUSTC_WRAPPER, GOFLAGS...) or read a config elsewhere (HOME,
 * XDG_CONFIG_HOME, RIPGREP_CONFIG_PATH...), and the list of such variables has no end.
 */
const HARMLESS_ASSIGNMENT =
  /^(CI|NODE_ENV|FORCE_COLOR|NO_COLOR|TERM|TZ|LANG|LC_[A-Z]+|COLUMNS|LINES|DEBUG_COLORS|PYTEST_ADDOPTS_DISABLED)=/;
const WRAPPER =
  /^(?:time|command|nice(?:\s+-n\s*-?\d+)?|timeout(?:\s+-{1,2}[A-Za-z-]+(?:[= ]\S+)?)*\s+\d+(?:\.\d+)?[smhd]?)\s+/;
// Redirections that cannot write a file: to stderr/stdout or /dev/null, followed by a word boundary
// (">&2FILE" writes a file named 2FILE, and "/dev/nullx" is a file too).
const HARMLESS_REDIRECTION = /(\d*>&\d+|\d*>>?\s*\/dev\/null|&>\s*\/dev\/null)(?=$|[\s;&|)])/g;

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
    if (ENV_ASSIGNMENT.test(text) && !HARMLESS_ASSIGNMENT.test(text)) return false;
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
      // A program read from a file (-f) cannot be checked, nor extensions (-l, -i): only -F and -v.
      return (
        !args.some((arg) => /system|getline|\|/.test(arg)) &&
        args.every((arg, index) => !arg.startsWith("-") || /^-[Fv]/.test(arg) || args[index - 1] === "-v")
      );
    case "uniq":
      // uniq INPUT OUTPUT writes the second file.
      return args.filter((arg) => !arg.startsWith("-")).length <= 1;
    case "file":
      // -C compiles a magic file and writes it.
      return !args.some((arg) => /^-[a-zA-Z]*C/.test(arg) || arg === "--compile");
    case "printf":
      // printf -v (or -vNAME) assigns a variable, which an expansion can then turn into a command.
      return !args.some((arg) => arg.startsWith("-v"));
    case "test":
      // -v NAME evaluates an array subscript as arithmetic, which can run $(...).
      return !args.some((arg) => arg.startsWith("-v"));
    case "rg":
      return !args.some((arg) => arg === "--pre" || arg.startsWith("--pre="));
    case "sort":
      // GNU accepts any unambiguous prefix: --out and --comp are --output and --compress-program.
      return !args.some((arg) => /^-[a-zA-Z]*o/.test(arg) || /^--(o|co)/.test(arg));
    case "tree":
      // -o (also inside a cluster such as -Jox) writes the listing to a file.
      return !args.some((arg) => /^-[^-]*o/.test(arg) || arg.startsWith("--o"));
    case "find":
      return !args.some(
        (arg) => ["-delete", "-exec", "-execdir", "-ok", "-okdir", "-fls"].includes(arg) || arg.startsWith("-fprint")
      );
    case "git": {
      if (args.some((arg) => GIT_UNSAFE_OPTION.test(arg))) return false;
      // No global options but --no-pager: --git-dir, --work-tree, -C, -c and --paginate all point git
      // at other configuration or programs.
      const subIndex = args.findIndex((arg) => !arg.startsWith("-"));
      if (subIndex === -1 || args.slice(0, subIndex).some((arg) => arg !== "--no-pager")) return false;
      const sub = args[subIndex]!;
      if (!GIT_READ_SUBCOMMANDS.has(sub)) return false;
      const rest = args.slice(subIndex + 1);
      // cat-file --filters and --textconv run the repository's filter and textconv programs.
      if (sub === "cat-file" && rest.some((arg) => /^--(filters|textconv)/.test(arg))) return false;
      // Listing branches, tags or remotes reads; creating, deleting or retracking them does not.
      if (sub === "branch" || sub === "tag" || sub === "remote")
        return rest.every((arg) => GIT_LIST_SHORT[sub].test(arg) || GIT_LIST_LONG.test(arg));
      return true;
    }
    case "npm":
    case "pnpm":
    case "yarn":
    case "bun": {
      const sub = args[0];
      if (sub === undefined || !PACKAGE_SUBCOMMANDS.has(sub) || hasRiskyOption(args)) return false;
      if (sub === "run") return CHECK_SCRIPT.test(args[1] ?? "");
      // "npm audit fix" changes the dependencies.
      if (sub === "audit") return !args.includes("fix") && !args.some((arg) => arg.startsWith("--f"));
      return true;
    }
    case "npx": {
      const tool = args.find((arg) => !arg.startsWith("-"));
      const toolArgs = tool === "tsc" ? args.filter((arg, index) => arg !== "-p" && args[index - 1] !== "-p") : args;
      if (tool === undefined || !NPX_TOOLS.has(tool) || hasRiskyOption(toolArgs)) return false;
      // npx tsc writes its output files unless told not to.
      return tool !== "tsc" || args.includes("--noEmit");
    }
    case "node":
      // Only running the tests or checking syntax; a loader or a preload runs any code first.
      return (
        (args[0] === "--test" || args[0] === "--check" || args[0] === "--version") &&
        !args.some((arg) => /^(-r|-e|-p|--require|--import|--loader|--experimental-loader|--eval|--print)/.test(arg)) &&
        !hasRiskyOption(args)
      );
    case "python":
    case "python3":
      return (
        args[0] === "-m" &&
        ["pytest", "mypy", "ruff", "unittest"].includes(args[1] ?? "") &&
        !hasRiskyOption(args.slice(2))
      );
    case "cargo":
      return ["test", "check", "clippy", "tree", "metadata"].includes(args[0] ?? "") && !hasRiskyOption(args.slice(1));
    case "go":
      // go build writes a binary (anywhere with -o), so it is not a read.
      // go flags take a single dash: -exec, -toolexec, -vettool and -coverprofile run or write.
      return (
        ["test", "vet", "list", "version"].includes(args[0] ?? "") &&
        !hasRiskyOption(args.slice(1).map((arg) => (/^-[a-z]{2,}/.test(arg) ? `-${arg}` : arg)))
      );
    case "ruff":
      return args[0] === "check" && !hasRiskyOption(args.slice(1));
    case "eslint":
    case "pytest":
    case "mypy":
      return !hasRiskyOption(args);
    case "tsc":
      // Without --noEmit the compiler writes its output files; -b builds and writes .tsbuildinfo.
      // tsc's -p names the project, not a plugin.
      return (
        args.includes("--noEmit") &&
        !hasRiskyOption(args.filter((arg, index) => arg !== "-p" && args[index - 1] !== "-p"))
      );
    default:
      return true;
  }
}

/** Whether a read-only subagent may run this shell command. */
export function isReadOnlyCommand(command: string): boolean {
  // Command and process substitution can hide any program inside an allowed one. So can expansions
  // beyond a plain ${NAME}: ${x@P} expands a prompt with its $(...), and ${a[x]} or $((x)) evaluate
  // arithmetic, which runs $(...) inside a variable's value.
  if (/`|\$\(|<\(|>\(|\$\[|\(\(/.test(command)) return false;
  if (/\$\{(?![A-Za-z_][A-Za-z0-9_]*\})/.test(command)) return false;
  const withoutHarmless = command.replace(HARMLESS_REDIRECTION, " ");
  if (/>/.test(withoutHarmless)) return false;
  return withoutHarmless.split(SEPARATOR).every(segmentIsReadOnly);
}
