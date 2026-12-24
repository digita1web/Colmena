import { test } from "node:test";
import assert from "node:assert/strict";
import { findShellInjection } from "../common/injection-scan";
import type { FileChange } from "../common/quality-gate";

function scan(file: string, lines: string[]) {
  const newText = new Map(lines.map((text, index) => [index + 1, text]));
  const change: FileChange = { created: false, lines: new Set(newText.keys()), newText };
  return findShellInjection(new Map([[file, change]]));
}

const flagged = (file: string, lines: string[]) => scan(file, lines).map((finding) => finding.line);

test("JavaScript and TypeScript commands built from variables are found, including the ones aislop misses", () => {
  const lines = [
    'return execSync("ls " + dir).toString();',
    "return execSync(`ls -la ${dir}`).toString();",
    "exec(`du -sh ${dir}`, callback);",
    'return cp.execSync("cat " + file);',
    'return child_process.exec(command + " --verbose");',
    'require("child_process").exec(`rm ${target}`);',
    'spawn("sh", ["-c", `ls ${dir}`]);',
    "spawn(`ls ${dir}`, { shell: true });",
    'const out = execSync(base + " " + args.join(" "));',
  ];
  assert.deepEqual(flagged("src/run.ts", lines), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const [finding] = scan("src/run.js", [lines[0]]);
  assert.equal(finding.rule, "security/shell-injection");
  assert.equal(finding.severity, "error");
  assert.match(finding.help ?? "", /execFile or spawn with an array/);
});

test("safe calls, regular expressions, constants and comments are not flagged", () => {
  assert.deepEqual(
    flagged("src/safe.js", [
      'execFileSync("ls", ["-la", dir]);',
      'spawn("ls", ["-la", dir]);',
      'spawn("git", ["log", `--since=${date}`]);',
      'execSync("npm test");',
      "execSync(`npm test`);",
      "const match = /a(b)/.exec(text);",
      "const parts = pattern.exec(line + suffix);",
      "while ((m = re.exec(source)) !== null) {}",
      "// execSync(`ls ${dir}`) would be unsafe here",
      ' * execSync("ls " + dir)',
      "spawn(`ls ${dir}`, { shell: false });",
    ]),
    []
  );
});

test("Python commands built from variables are found when the shell runs them", () => {
  assert.deepEqual(
    flagged("app/run.py", [
      'os.system("ls " + folder)',
      'os.system(f"ls {folder}")',
      'subprocess.run(f"ls {folder}", shell=True)',
      'subprocess.check_output("ls %s" % folder, shell=True)',
      'subprocess.call("ls {}".format(folder), shell=True)',
      'subprocess.getoutput("du -sh " + folder)',
      'os.popen(f"cat {name}")',
    ]),
    [1, 2, 3, 4, 5, 6, 7]
  );
  assert.deepEqual(
    flagged("app/safe.py", [
      'subprocess.run(["ls", folder])',
      'subprocess.run(f"ls {folder}")',
      'subprocess.run("ls -la", shell=True)',
      'os.system("clear")',
      '# os.system("ls " + folder)',
    ]),
    [],
    "a list of arguments, no shell, or a constant command is fine"
  );
});

test("Go, PHP and Ruby shells with variables are found", () => {
  assert.deepEqual(
    flagged("cmd/main.go", [
      'exec.Command("sh", "-c", "ls " + dir)',
      'exec.Command("sh", "-c", fmt.Sprintf("ls %s", dir))',
      'exec.Command("ls", "-la", dir)',
    ]),
    [1, 2]
  );
  assert.deepEqual(
    flagged("web/index.php", [
      'shell_exec("ls $dir");',
      "system('ls ' . $dir);",
      "$out = `ls $dir`;",
      "$db->exec($sql);",
      'system("ls");',
    ]),
    [1, 2, 3]
  );
  assert.deepEqual(
    flagged("lib/run.rb", ["out = `ls #{dir}`", 'system("ls #{dir}")', 'system("ls", dir)', "%x(du -sh #{dir})"]),
    [1, 2, 4]
  );
});

test("files in other languages and unchanged lines are ignored", () => {
  assert.deepEqual(flagged("README.md", ['execSync("ls " + dir)']), []);
  const change: FileChange = { created: false, lines: new Set([2]), newText: new Map([[2, "const a = 1;"]]) };
  assert.deepEqual(findShellInjection(new Map([["src/a.js", change]])), []);
});
