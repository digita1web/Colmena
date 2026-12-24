/**
 * Finds shell commands built from variable text on the lines the agent changed. aislop flags some
 * of these in JavaScript (exec with a template, spawn with shell: true) but misses execSync and
 * Python entirely, and a command assembled from input is how a folder name like `x; rm -rf ~` ends
 * up running.
 *
 * The check reads one line at a time: a call whose command string is split across lines is not
 * seen. It flags only a dynamic command string, never a call that passes the program and its
 * arguments separately, which is the safe form it asks for.
 */
import path from "path";
import type { FileChange, QualityFinding } from "./quality-gate";

/** A JavaScript string built at run time: a template with ${...}, or a string or name joined with +. */
const JS_DYNAMIC = String.raw`(?:\x60[^\x60]*\$\{|(["'])(?:(?!\1).)*\1\s*\+|[\w$.\])]+\s*\+)`;

type Rule = { pattern: RegExp; what: string; fix: string; requires?: RegExp };

const JS_FIX = "pass the program and its arguments separately: execFile or spawn with an array, without shell: true";
const PY_FIX = 'pass a list of arguments without shell=True, for example subprocess.run(["ls", folder])';

const RULES: Record<string, readonly Rule[]> = {
  js: [
    {
      pattern: new RegExp(String.raw`\bexecSync\s*\(\s*${JS_DYNAMIC}`),
      what: "execSync with a command built from variables",
      fix: JS_FIX,
    },
    {
      // A bare exec( or child_process.exec(; RegExp#exec is called on a pattern and is left alone.
      pattern: new RegExp(
        String.raw`(?:^|[^.\w$]|\b(?:child_process|childProcess|cp|proc)\.|\)\.)exec\s*\(\s*${JS_DYNAMIC}`
      ),
      what: "exec with a command built from variables",
      fix: JS_FIX,
    },
    {
      pattern: new RegExp(
        String.raw`\b(?:spawn|spawnSync|execFile|execFileSync)\s*\(\s*["'](?:ba|z)?sh["']\s*,\s*\[\s*["']-c["']\s*,\s*${JS_DYNAMIC}`
      ),
      what: "sh -c with a command built from variables",
      fix: JS_FIX,
    },
    {
      pattern: new RegExp(String.raw`\b(?:spawn|spawnSync|execFile|execFileSync)\s*\(\s*${JS_DYNAMIC}`),
      requires: /\bshell\s*:\s*true\b/,
      what: "a command built from variables run with shell: true",
      fix: JS_FIX,
    },
  ],
  py: [
    {
      pattern: /\bos\.(?:system|popen)\s*\(\s*(?:[fF][rR]?["'][^"']*\{|["'][^"']*["']\s*(?:\+|%|\.format\()|\w+\s*\+)/,
      what: "os.system with a command built from variables",
      fix: PY_FIX,
    },
    {
      pattern:
        /\bsubprocess\.(?:run|call|Popen|check_output|check_call)\s*\(\s*(?:[fF][rR]?["'][^"']*\{|["'][^"']*["']\s*(?:\+|%|\.format\()|\w+\s*\+)/,
      requires: /\bshell\s*=\s*True\b/,
      what: "a command built from variables run with shell=True",
      fix: PY_FIX,
    },
    {
      pattern:
        /\bsubprocess\.(?:getoutput|getstatusoutput)\s*\(\s*(?:[fF][rR]?["'][^"']*\{|["'][^"']*["']\s*(?:\+|%|\.format\()|\w+\s*\+)/,
      what: "subprocess.getoutput, which always uses the shell, with a command built from variables",
      fix: PY_FIX,
    },
  ],
  go: [
    {
      pattern:
        /\bexec\.Command(?:Context)?\s*\([^)]*"(?:ba|z)?sh"\s*,\s*"-c"\s*,\s*(?:fmt\.Sprintf\(|"[^"]*"\s*\+|\w+\s*\+)/,
      what: "sh -c with a command built from variables",
      fix: "call exec.Command with the program and each argument separately, without sh -c",
    },
  ],
  php: [
    {
      pattern:
        /(?<![\w>$:])(?:shell_exec|system|exec|passthru|popen|proc_open)\s*\(\s*(?:"[^"]*\$\w|'[^']*'\s*\.|\$\w+\s*\.)/,
      what: "a shell command built from variables",
      fix: "escape each argument with escapeshellarg(), or avoid the shell",
    },
    {
      pattern: /`[^`]*\$\w[^`]*`/,
      what: "a backtick shell command with a variable",
      fix: "escape each argument with escapeshellarg(), or avoid the shell",
    },
  ],
  rb: [
    {
      pattern: /`[^`]*#\{[^`]*`|%x\([^)]*#\{|\b(?:system|exec|spawn)\s*\(?\s*"[^"]*#\{|\bIO\.popen\s*\(\s*"[^"]*#\{/,
      what: "a shell command with interpolated text",
      fix: 'pass the program and its arguments separately, for example system("ls", folder)',
    },
  ],
};

const LANGUAGE_BY_EXTENSION: Record<string, keyof typeof RULES> = {
  ".js": "js",
  ".jsx": "js",
  ".mjs": "js",
  ".cjs": "js",
  ".ts": "js",
  ".tsx": "js",
  ".mts": "js",
  ".cts": "js",
  ".py": "py",
  ".go": "go",
  ".php": "php",
  ".rb": "rb",
};

/** Comment lines in the languages above; a command shown in a comment runs nothing. */
const COMMENT = /^\s*(?:\/\/|#(?!\{)|\*|\/\*)/;

export function findShellInjection(changes: ReadonlyMap<string, FileChange>): QualityFinding[] {
  const findings: QualityFinding[] = [];
  for (const [file, change] of changes) {
    const language = LANGUAGE_BY_EXTENSION[path.posix.extname(file).toLowerCase()];
    if (!language) continue;
    for (const [line, text] of change.newText ?? []) {
      if (COMMENT.test(text)) continue;
      const rule = RULES[language].find(
        (candidate) => candidate.pattern.test(text) && (!candidate.requires || candidate.requires.test(text))
      );
      if (!rule) continue;
      findings.push({
        file,
        line,
        rule: "security/shell-injection",
        severity: "error",
        message: `Possible shell injection: ${rule.what}`,
        help: rule.fix,
      });
    }
  }
  return findings;
}
