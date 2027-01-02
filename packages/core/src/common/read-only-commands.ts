/**
 * Commands that only inspect the project or run its checks. A read-only subagent may run only these,
 * and the main agent skips a permission prompt for them. The command is read like the shell reads it
 * (shell-words.ts), and each program is checked against what it may be given: options that write
 * files or run other code are refused, also when abbreviated or attached. Anything that cannot be read
 * with confidence is refused.
 *
 * "Checks" (npm test, pytest, cargo test, go test) run the project's own code by design: that is
 * what a check is. What this file keeps out is a command that looks like a read or a check and does
 * something else.
 */
import fs from "fs";
import path from "path";
import { parseShellWords } from "./shell-words";

/** Programs that only read, apart from the options checked below. */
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
  "fgrep",
  "rg",
  "ag",
  "fd",
  "awk",
  "sort",
  "uniq",
  "cut",
  "tr",
  "diff",
  "cmp",
  "comm",
  "paste",
  "join",
  "fold",
  "rev",
  "tac",
  "expand",
  "od",
  "strings",
  "sha256sum",
  "sha1sum",
  "md5sum",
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
  "uname",
  "date",
  "printenv",
  "sed",
  "find",
  "git",
  "cd",
  "command",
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
  "uv",
  "mvn",
  "gradle",
  "dotnet",
  "ctest",
  "make",
]);

/** A project's build wrapper runs like the build tool it wraps, as npm test runs the project's script. */
const BUILD_WRAPPERS: Record<string, string> = { "./mvnw": "mvn", "./gradlew": "gradle" };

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
  "stash",
  "reflog",
  "worktree",
  "config",
]);

/** git long options, matched also by prefix (git accepts unambiguous abbreviations), that run or write. */
const GIT_RISKY = [
  "output",
  "ext-diff",
  "open-files-in-pager",
  "exec-path",
  "upload-pack",
  "receive-pack",
  "config-env",
  "textconv",
  "filters",
];
const GIT_LIST_SHORT = { branch: /^-[arvl]+$/, tag: /^-[ln]\d*$/, remote: /^-v$/ } as const;
const GIT_LIST_LONG =
  /^--(all|remotes|list|verbose|merged|no-merged|contains|no-contains|points-at|sort|format|show-current|color|no-color|column|no-column|ignore-case|abbrev|no-abbrev)(=|$)/;

/** Package-manager subcommands that read or run the project's checks. */
const PACKAGE_SUBCOMMANDS = new Set(["test", "t", "run", "ls", "list", "outdated", "audit", "why", "view", "info"]);
/** Package-manager options that only choose where to run: skipped before the subcommand. */
const PACKAGE_FLAGS_WITH_VALUE = new Set(["--filter", "-F", "-w", "--workspace", "-C", "--dir"]);
const PACKAGE_FLAGS = new Set(["-r", "--recursive", "-s", "--silent", "--if-present", "-ws", "--workspaces"]);
/** Scripts `npm run` may start: the project's checks, never "deploy", "release" or a "fix" variant. */
const CHECK_SCRIPT = /^(test|tests|lint|typecheck|type-check|types|check|tsc|format:check|fmt:check)(:[\w:.-]+)?$/;
const WRITING_SCRIPT_PART = /(^|[:._-])(fix|write|update|format|watch|u|snapshot|apply)($|[:._-])/;
const NPX_TOOLS = new Set(["tsc", "eslint", "vitest", "jest", "mocha", "prettier", "biome", "oxlint", "knip"]);
/** The npm package behind each npx tool: npx downloads whatever package has the name when it is not installed. */
const NPX_PACKAGES: Readonly<Record<string, string>> = { tsc: "typescript", biome: "@biomejs/biome" };

/** A sed script that only prints or substitutes to stdout. No e, w, W, r or R commands, nor s///e or s///w. */
const SED_ADDRESS = String.raw`(\d+|\$|\/[^/]*\/)(,(\d+|\$|\/[^/]*\/))?`;
const SED_COMMAND = new RegExp(String.raw`^(${SED_ADDRESS})?(p|=|s([/|#:,])((?!\6).)*\6((?!\6).)*\6[gpiI0-9]*)$`);

/** The only variables a command may set in front of it; any other could load code or redirect a config. */
const HARMLESS_ASSIGNMENT = /^(CI|NODE_ENV|FORCE_COLOR|NO_COLOR|TERM|TZ|LANG|LC_[A-Z]+|COLUMNS|LINES)=/;

/**
 * Long options that make a checker write files or run other code, compared without dashes or
 * underscores (--setupFiles and --setup-files are one) and matched by unambiguous prefix.
 */
const RISKY_LONG = [
  "write",
  "fix",
  "fixonly",
  "apply",
  "applyunsafe",
  "unsafe",
  "addnoqa",
  "output",
  "outfile",
  "outputfile",
  "out",
  "outdir",
  "outputdir",
  "declarationdir",
  "tsbuildinfofile",
  "build",
  "init",
  "watch",
  "incremental",
  "composite",
  "generatetrace",
  "junitxml",
  "junitprefix",
  "resultlog",
  "basetemp",
  "covreport",
  "html",
  "htmlreport",
  "jsonreport",
  "reportlog",
  "xmlreport",
  "txtreport",
  "linecountreport",
  "coberturaxmlreport",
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
  "overlay",
  "pkgdir",
  "modfile",
  "mod",
  "fuzz",
  "config",
  "configfile",
  "scriptshell",
  "shell",
  "package",
  "require",
  "import",
  "loader",
  "experimentalloader",
  "inspect",
  "inspectbrk",
  "envfile",
  "opensslconfig",
  "testreporterdestination",
  "reporters",
  "testresultsprocessor",
  "testrunner",
  "runner",
  "transform",
  "resolver",
  "testenvironment",
  "setupfiles",
  "setupfilesafterenv",
  "globalsetup",
  "globalteardown",
  "rulesdir",
  "resolvepluginsrelativeto",
  "parser",
  "plugin",
  "plugins",
  "cachelocation",
  "cachedir",
  "updatesnapshot",
  "coveragedirectory",
  "installtypes",
  "pythonexecutable",
  "manifestpath",
  "targetdir",
  "prefix",
  "userconfig",
  "globalconfig",
  "registry",
  "pager",
  "hostnamebin",
  "pre",
];
/** Options that are fine with a built-in name but run code when given a path (--reporter=./x.js). */
const PATH_VALUE_OPTIONS = new Set(["reporter", "testreporter", "format", "formatter"]);
/** Whole option names that merely begin a risky one. */
const COMPLETE_SAFE = new Set([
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
  "exit",
  "bail",
  "silent",
  "noemit",
  "pretty",
  "strict",
  "cov",
  "cover",
  "json",
  "collectonly",
  "co",
  "run",
]);

function normalizeOption(name: string): string {
  return name.toLowerCase().replace(/[-_]/g, "");
}

function looksLikePath(value: string | undefined): boolean {
  return value !== undefined && /[/\\]|^\.|\.(m?js|cjs|ts|py)$/.test(value);
}

/**
 * Whether a tool's arguments carry an option that writes files or runs code. `riskyShort` lists the
 * short options that do so for this tool (-o, -w, -c...), attached values included.
 */
function hasRiskyOption(args: readonly string[], riskyShort: RegExp): boolean {
  for (const [index, arg] of args.entries()) {
    if (arg === "--") return false;
    if (arg.startsWith("--")) {
      const [rawName, value] = arg.slice(2).split(/=(.*)/s, 2);
      const name = normalizeOption(rawName ?? "");
      if (!name) continue;
      if (PATH_VALUE_OPTIONS.has(name)) {
        if (looksLikePath(value ?? args[index + 1])) return true;
        continue;
      }
      if (RISKY_LONG.includes(name)) return true;
      if (COMPLETE_SAFE.has(name)) continue;
      if (name.length >= 2 && RISKY_LONG.some((option) => option.startsWith(name))) return true;
      // Report, cache and output locations by naming convention (--txt-report, --cache-dir, --log-file).
      if (/(report|xml|dir|directory|file|path|executable|bin)$/.test(name)) return true;
    } else if (arg.startsWith("-") && arg !== "-" && riskyShort.test(arg)) {
      return true;
    }
  }
  return false;
}

/** Arguments that point a test runner outside the project: an absolute path or one climbing out. */
function leavesProject(args: readonly string[]): boolean {
  return args.some((arg) => !arg.startsWith("-") && (path.isAbsolute(arg) || /(^|\/)\.\.(\/|$)/.test(arg)));
}

const WRAPPERS = new Set(["time", "nice", "timeout"]);

function stripPrefixes(words: string[]): string[] | null {
  let rest = words;
  for (;;) {
    const [first] = rest;
    if (first === undefined) return rest;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(first)) {
      if (!HARMLESS_ASSIGNMENT.test(first)) return null;
      rest = rest.slice(1);
    } else if (WRAPPERS.has(first)) {
      rest = rest.slice(1);
      if (first === "nice" && rest[0] === "-n") rest = rest.slice(2);
      if (first === "timeout") {
        while (rest[0]?.startsWith("-")) rest = rest.slice(1);
        if (!/^\d+(\.\d+)?[smhd]?$/.test(rest[0] ?? "")) return null;
        rest = rest.slice(1);
      }
    } else {
      return rest;
    }
  }
}

function segmentIsReadOnly(words: string[], projectRoot: string | undefined): boolean {
  const stripped = stripPrefixes(words);
  if (stripped === null) return false;
  if (stripped.length === 0) return true;
  const [program, ...args] = stripped as [string, ...string[]];
  // A program is named bare: ./cat or /tmp/x/grep is whatever binary sits there.
  const binTool = /^(\.\/)?node_modules\/\.bin\/([\w-]+)$/.exec(program)?.[2];
  const wrapped = BUILD_WRAPPERS[program];
  if (program.includes("/") && !(binTool && NPX_TOOLS.has(binTool)) && !wrapped) return false;
  const name = wrapped ?? binTool ?? program;
  if (!READ_ONLY_PROGRAMS.has(name) && !NPX_TOOLS.has(name)) return false;
  if (NPX_TOOLS.has(name) && !READ_ONLY_PROGRAMS.has(name)) return checkNpxTool(name, args);
  // Asking a program for its version reads nothing else.
  if (args.length === 1 && ["--version", "-v", "-V"].includes(args[0]!) && name !== "npx") return true;
  switch (name) {
    case "cd":
      return args.length <= 1;
    case "command":
      return args.length === 2 && args[0] === "-v";
    case "sed": {
      const scripts: string[] = [];
      let sawScript = false;
      for (let index = 0; index < args.length; index += 1) {
        const arg = args[index]!;
        if (arg === "-n" || arg === "-E" || arg === "-r") continue;
        if (arg === "-e") {
          scripts.push(args[index + 1] ?? "");
          index += 1;
          sawScript = true;
          continue;
        }
        if (arg.startsWith("-")) return false;
        if (!sawScript) {
          scripts.push(arg);
          sawScript = true;
        }
      }
      return (
        scripts.length > 0 &&
        scripts.every((script) => script.split(";").every((part) => SED_COMMAND.test(part.trim())))
      );
    }
    case "awk": {
      // system(), "cmd" | getline, @include, @load and indirect calls (@f) run code; print > file is a
      // redirection inside the program. Only -F and -v options, so no program file.
      const awkProgram = args.find(
        (arg, index) => !arg.startsWith("-") && args[index - 1] !== "-v" && args[index - 1] !== "-F"
      );
      // A > or | after print or printf sends output to a file or a command; elsewhere it compares.
      if (
        awkProgram !== undefined &&
        (/system|getline|@/.test(awkProgram) || /\bprintf?\b[^;{}]*[>|]/.test(awkProgram))
      )
        return false;
      return args.every(
        (arg, index) =>
          !arg.startsWith("-") || /^-[Fv]/.test(arg) || args[index - 1] === "-v" || args[index - 1] === "-F"
      );
    }
    case "uniq":
      return args.filter((arg, index) => !arg.startsWith("-") && !/^-[fsw]$/.test(args[index - 1] ?? "")).length <= 1;
    case "file":
      return !args.some((arg) => /^-[a-zA-Z]*C/.test(arg) || arg === "--compile");
    case "printf":
      return !args.some((arg) => arg.startsWith("-v"));
    case "test":
      return !args.some((arg) => arg.startsWith("-v"));
    case "rg":
      return !args.some((arg) => /^--(pre|hostname-bin)/.test(arg));
    case "ag":
      return !args.some((arg) => arg.startsWith("--pager"));
    case "fd":
      return !args.some((arg) => /^-(x|X)$|^--exec/.test(arg));
    case "sort":
      return !args.some((arg) => /^-[a-zA-Z]*o/.test(arg) || /^--(o|co)/.test(arg));
    case "tree":
      // -o writes the listing, -R writes an HTML file in each folder; also inside a cluster (-Jox).
      return !args.some((arg) => /^-[^-]*[oR]/.test(arg) || arg.startsWith("--o"));
    case "find":
      return !args.some(
        (arg) => ["-delete", "-exec", "-execdir", "-ok", "-okdir", "-fls"].includes(arg) || arg.startsWith("-fprint")
      );
    case "git":
      return checkGit(args);
    case "npm":
    case "pnpm":
    case "yarn":
    case "bun":
      return checkPackageManager(name, args);
    case "npx": {
      const toolIndex = args.findIndex((arg) => !arg.startsWith("-"));
      if (toolIndex === -1 || args.slice(0, toolIndex).some((arg) => arg !== "--no" && arg !== "--no-install"))
        return false;
      const tool = args[toolIndex]!;
      if (!NPX_TOOLS.has(tool)) return false;
      // Without the package installed, npx would download whatever package has that name.
      if (projectRoot !== undefined && !installed(projectRoot, tool)) return false;
      return checkNpxTool(tool, args.slice(toolIndex + 1));
    }
    case "node":
      return (
        (args[0] === "--test" || args[0] === "--check") &&
        !args.some((arg) => /^(-r|-e|-p|--require|--import|--loader|--experimental-loader|--eval|--print)/.test(arg)) &&
        !hasRiskyOption(args, /^-[rep]/) &&
        !leavesProject(args.slice(1))
      );
    case "python":
    case "python3": {
      const rest = args[0] === "-B" ? args.slice(1) : args;
      return (
        rest[0] === "-m" &&
        ["pytest", "mypy", "ruff", "unittest"].includes(rest[1] ?? "") &&
        !hasRiskyOption(rest.slice(2), /^-[ops]/) &&
        !leavesProject(rest.slice(2))
      );
    }
    case "uv":
      return args[0] === "run" && args.length > 1 && segmentIsReadOnly(args.slice(1), projectRoot);
    case "pytest":
      return !hasRiskyOption(args, /^-[op]/) && !leavesProject(args);
    case "mypy":
    case "eslint":
      return !hasRiskyOption(args, /^-[ocf]/);
    case "ruff": {
      const sub = args[0];
      if (sub === "check") return !hasRiskyOption(args.slice(1), /^-o/);
      // ruff format only reports what it would change with --check or --diff.
      if (sub === "format")
        return (
          (args.includes("--check") || args.includes("--diff")) &&
          !hasRiskyOption(
            args.slice(1).filter((arg) => arg !== "--check" && arg !== "--diff"),
            /^-o/
          )
        );
      return false;
    }
    case "cargo": {
      const rest = args[0]?.startsWith("+") ? args.slice(1) : args;
      const sub = rest[0] ?? "";
      if (sub === "fmt")
        return (
          rest.includes("--check") &&
          !hasRiskyOption(
            rest.slice(1).filter((arg) => arg !== "--check"),
            /^-Z/
          )
        );
      // -p names a package of the workspace here.
      const options = rest
        .slice(1)
        .filter((arg, index, all) => arg !== "-p" && all[index - 1] !== "-p" && !arg.startsWith("--package"));
      return ["test", "check", "clippy", "tree", "metadata"].includes(sub) && !hasRiskyOption(options, /^-Z/);
    }
    case "go": {
      // go flags take a single dash (-exec, -toolexec, -coverprofile, -C): read them as long options.
      const sub = args[0] ?? "";
      const options = args.slice(1).filter((arg, index, all) => arg !== "-p" && all[index - 1] !== "-p");
      return (
        ["test", "vet", "list", "version"].includes(sub) &&
        !options.some((arg) => /^-[cC]$|^-o/.test(arg)) &&
        !hasRiskyOption(
          options.map((arg) => (/^-[A-Za-z]{2,}/.test(arg) ? `-${arg}` : arg)),
          /^-o/
        )
      );
    }
    case "tsc":
      return checkTsc(args);
    case "mvn":
      // -f, -s, -gs and -D can point the build at another file, settings or repository: not accepted.
      return checkBuildTool(args, {
        goals: ["test", "verify"],
        flags: [
          "-q",
          "--quiet",
          "-B",
          "--batch-mode",
          "-o",
          "--offline",
          "-e",
          "--errors",
          "-ntp",
          "--no-transfer-progress",
          "-am",
          "--also-make",
        ],
        valued: ["-pl", "--projects"],
        properties: ["test", "it.test", "surefire.failIfNoSpecifiedTests"],
      });
    case "gradle":
      // -I and --init-script run another script, -p and -b build another project: not accepted.
      return checkBuildTool(args, {
        goals: ["test", "check"],
        flags: ["-q", "--quiet", "--offline", "--info", "--stacktrace", "--console=plain", "--no-daemon", "--continue"],
        valued: ["--tests"],
      });
    case "dotnet":
      // --logger, --results-directory, --diag and --settings write or load files: not accepted.
      return (
        args[0] === "test" &&
        checkBuildTool(args.slice(1), {
          flags: ["--no-restore", "--no-build", "--nologo"],
          valued: ["--filter", "-c", "--configuration", "-v", "--verbosity", "-f", "--framework"],
          paths: 1,
        })
      );
    case "ctest":
      // -S runs a script, -D submits to a dashboard, -O and --output-log write a file: not accepted.
      return checkBuildTool(args, {
        flags: ["--output-on-failure", "-V", "-VV", "--verbose", "-N", "--show-only", "-Q", "--quiet", "--progress"],
        valued: [
          "--test-dir",
          "-R",
          "--tests-regex",
          "-E",
          "--exclude-regex",
          "-C",
          "--build-config",
          "-L",
          "--label-regex",
          "-j",
          "--parallel",
          "--timeout",
        ],
        jobs: true,
      });
    case "make":
      // Only the test target: -f, -C, -e and VAR=value would run another makefile or change its commands.
      return checkBuildTool(args, {
        goals: ["test", "check"],
        flags: ["-s", "--silent", "-k", "--keep-going"],
        valued: ["-j", "--jobs"],
        jobs: true,
        singleGoal: true,
      });
    default:
      return true;
  }
}

type BuildToolRules = {
  /** The goals or tasks that run the tests; when listed, at least one must be given. */
  goals?: readonly string[];
  flags?: readonly string[];
  /** Options that take a value, given apart or after "=". */
  valued?: readonly string[];
  /** Properties accepted as -Dname=value. */
  properties?: readonly string[];
  /** How many project or solution paths may be named. */
  paths?: number;
  /** -j4 and --jobs=4 name how many tests run at once. */
  jobs?: boolean;
  singleGoal?: boolean;
};

/**
 * A build tool's test command, accepted only as a whitelist: its test goals and the options listed,
 * with no value that reaches outside the project. Anything else (another build file, a script, a
 * report written somewhere) makes the command not read-only.
 */
function checkBuildTool(args: readonly string[], rules: BuildToolRules): boolean {
  const goals = rules.goals ?? [];
  let goalCount = 0;
  let paths = 0;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (goals.includes(arg)) {
      goalCount += 1;
      continue;
    }
    if (rules.flags?.includes(arg)) continue;
    if (rules.jobs && /^(-j\d+|--jobs=\d+|--parallel=\d+)$/.test(arg)) continue;
    const property = /^-D([\w.-]+)=(.*)$/s.exec(arg);
    if (property) {
      if (!rules.properties?.includes(property[1]!) || leavesProject([property[2]!])) return false;
      continue;
    }
    const [name, inline] = arg.startsWith("--") ? arg.split(/=(.*)/s, 2) : [arg, undefined];
    if (rules.valued?.includes(name!)) {
      const value = inline ?? args[(index += 1)];
      if (value === undefined || value.startsWith("-") || leavesProject([value])) return false;
      continue;
    }
    if (!arg.startsWith("-") && paths < (rules.paths ?? 0) && !leavesProject([arg])) {
      paths += 1;
      continue;
    }
    return false;
  }
  if (rules.singleGoal && goalCount > 1) return false;
  return goals.length === 0 || goalCount > 0;
}

function checkTsc(args: readonly string[]): boolean {
  // Without --noEmit the compiler writes its output; "--noEmit false" turns it back on. -p names the project.
  const noEmit = args.findIndex((arg) => arg.toLowerCase() === "--noemit");
  if (noEmit === -1 || /^(true|false)$/i.test(args[noEmit + 1] ?? "")) return false;
  return !hasRiskyOption(
    args.filter((arg, index) => arg !== "-p" && args[index - 1] !== "-p"),
    /^-[bwo]/
  );
}

function checkNpxTool(tool: string, args: readonly string[]): boolean {
  switch (tool) {
    case "tsc":
      return checkTsc(args);
    case "jest":
    case "vitest":
      // -u updates snapshots; -c names a config that loads code; --coverage writes a coverage folder.
      return !hasRiskyOption(args, /^-[ucwo]/) && !args.some((arg) => normalizeOption(arg) === "coverage");
    case "mocha":
      return !hasRiskyOption(args, /^-[rRO]/);
    case "eslint":
      return !hasRiskyOption(args, /^-[ocf]/);
    default:
      return !hasRiskyOption(args, /^-[owcu]/);
  }
}

function checkGit(args: readonly string[]): boolean {
  // No global options but --no-pager and -P: --git-dir, --work-tree, -C, -c and --paginate point git
  // at other configuration or programs.
  const subIndex = args.findIndex((arg) => !arg.startsWith("-"));
  if (subIndex === -1 || args.slice(0, subIndex).some((arg) => arg !== "--no-pager" && arg !== "-P")) return false;
  const sub = args[subIndex]!;
  if (!GIT_READ_SUBCOMMANDS.has(sub)) return false;
  const rest = args.slice(subIndex + 1);
  for (const arg of rest) {
    if (arg === "--") break;
    if (arg.startsWith("-O")) return false;
    if (arg.startsWith("--")) {
      const name = arg.slice(2).split("=")[0]!;
      if (name.length >= 2 && GIT_RISKY.some((option) => option.startsWith(name))) return false;
    }
  }
  if (sub === "branch" || sub === "tag" || sub === "remote") {
    if (sub === "remote" && rest[0] === "get-url") return rest.length === 2;
    const listing = rest.some((arg) => GIT_LIST_SHORT[sub].test(arg) || GIT_LIST_LONG.test(arg));
    return rest.every(
      (arg) => GIT_LIST_SHORT[sub].test(arg) || GIT_LIST_LONG.test(arg) || (listing && !arg.startsWith("-"))
    );
  }
  if (sub === "stash") return rest[0] === "list" || rest[0] === "show";
  if (sub === "worktree") return rest[0] === "list";
  if (sub === "reflog") return rest.length === 0 || rest[0] === "show" || rest[0]!.startsWith("-");
  if (sub === "config") return ["--get", "--get-all", "--get-regexp", "--list", "-l"].includes(rest[0] ?? "");
  return true;
}

function checkPackageManager(name: string, args: readonly string[]): boolean {
  let index = 0;
  while (index < args.length) {
    const arg = args[index]!;
    if (PACKAGE_FLAGS_WITH_VALUE.has(arg)) index += 2;
    else if (PACKAGE_FLAGS.has(arg) || /^--(filter|workspace)=/.test(arg)) index += 1;
    else break;
  }
  const sub = args[index];
  const rest = args.slice(index + 1);
  if (sub === undefined) return false;
  if (hasRiskyOption(rest, /^-[pwo]/)) return false;
  const checkScript = (script: string | undefined) =>
    script !== undefined && CHECK_SCRIPT.test(script) && !WRITING_SCRIPT_PART.test(script.replace(/^[a-z-]+/, ""));
  if (sub === "run") return checkScript(rest.find((arg) => !arg.startsWith("-")));
  if (sub === "audit") return !rest.includes("fix") && !rest.some((arg) => arg.startsWith("--f"));
  if (PACKAGE_SUBCOMMANDS.has(sub)) return true;
  // yarn lint, pnpm lint: a script run by name.
  return (name === "yarn" || name === "pnpm" || name === "bun") && checkScript(sub);
}

function installed(projectRoot: string, tool: string): boolean {
  const packageName = NPX_PACKAGES[tool] ?? tool;
  for (let dir = path.resolve(projectRoot); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, "node_modules", ".bin", tool))) return true;
    if (fs.existsSync(path.join(dir, "node_modules", packageName, "package.json"))) return true;
    if (path.dirname(dir) === dir) return false;
  }
}

/**
 * Whether a command only reads or runs the project's checks. `projectRoot`, when given, lets npx be
 * trusted only for tools installed in the project.
 */
export function isReadOnlyCommand(command: string, projectRoot?: string): boolean {
  const segments = parseShellWords(command);
  if (segments === null) return false;
  return segments.every((words) => segmentIsReadOnly(words, projectRoot));
}
