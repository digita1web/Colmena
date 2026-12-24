import { test } from "node:test";
import assert from "node:assert/strict";
import {
  changedLines,
  formatQualityFeedback,
  MAX_FINDINGS_PER_ROUND,
  newLineTexts,
  parseAislopReport,
  selectIntroducedFindings,
  type FileChange,
  type QualityFinding,
} from "../common/quality-gate";

const lines = (set: Set<number>) => [...set].sort((a, b) => a - b);

test("a created file has every line changed", () => {
  assert.deepEqual(lines(changedLines(null, "a\nb\nc\n")), [1, 2, 3]);
});

test("identical content has no changed lines", () => {
  assert.deepEqual(lines(changedLines("a\nb\n", "a\nb\n")), []);
});

test("an inserted line is the only change", () => {
  assert.deepEqual(lines(changedLines("a\nb\nc\n", "a\nb\nNEW\nc\n")), [3]);
});

test("a modified line is reported at its new position", () => {
  assert.deepEqual(lines(changedLines("a\nb\nc\nd\n", "a\nB\nc\nd\n")), [2]);
});

test("deleting lines changes no remaining line", () => {
  assert.deepEqual(lines(changedLines("a\nb\nc\nd\n", "a\nd\n")), []);
});

test("separate edits mark only their own lines, not the untouched lines between them", () => {
  const before = ["one", "two", "three", "four", "five", "six", "seven"].join("\n");
  const after = ["one", "TWO", "three", "four", "five", "SIX", "seven"].join("\n");
  assert.deepEqual(lines(changedLines(before, after)), [2, 6]);
});

test("line endings and a trailing newline do not count as changes", () => {
  assert.deepEqual(lines(changedLines("a\r\nb\r\n", "a\nb")), []);
});

test("an oversized differing region is marked as changed as a whole instead of being skipped", () => {
  const before = Array.from({ length: 2500 }, (_, i) => `old ${i}`).join("\n");
  const after = Array.from({ length: 2500 }, (_, i) => `new ${i}`).join("\n");
  const changed = changedLines(`head\n${before}\ntail`, `head\n${after}\ntail`);
  assert.equal(changed.size, 2500);
  assert.ok(!changed.has(1), "the common first line is not changed");
  assert.ok(!changed.has(2502), "the common last line is not changed");
});

test("aislop reports are parsed, formatting findings and malformed entries are dropped", () => {
  const findings = parseAislopReport({
    diagnostics: [
      {
        filePath: "src/a.ts",
        engine: "ai-slop",
        rule: "ai-slop/narrative-comment",
        severity: "warning",
        message: "m",
        line: 3,
        help: "h",
      },
      { filePath: "./src/b.ts", engine: "lint", rule: "x", severity: "error", message: "m2", line: 0 },
      { filePath: "src\\c.ts", engine: "code-quality", rule: "y", severity: "warning", message: "m3" },
      { filePath: "src/a.ts", engine: "format", rule: "format/biome", severity: "warning", message: "fmt", line: 1 },
      { filePath: "src/a.ts", rule: "z", severity: "fatal", message: "bad severity", line: 1 },
      { rule: "no-file", severity: "error", message: "m" },
      null,
    ],
  });
  assert.deepEqual(findings, [
    { file: "src/a.ts", line: 3, rule: "ai-slop/narrative-comment", severity: "warning", message: "m", help: "h" },
    { file: "src/b.ts", line: 0, rule: "x", severity: "error", message: "m2" },
    { file: "src/c.ts", line: 0, rule: "y", severity: "warning", message: "m3" },
  ]);
  assert.deepEqual(parseAislopReport(null), []);
  assert.deepEqual(parseAislopReport({ diagnostics: "nope" }), []);
});

function finding(overrides: Partial<QualityFinding>): QualityFinding {
  return { file: "src/a.ts", line: 1, rule: "r", severity: "warning", message: "m", ...overrides };
}

test("only problems the agent introduced are selected", () => {
  const changes = new Map<string, FileChange>([
    ["src/edited.ts", { created: false, lines: new Set([10, 11]) }],
    ["src/new.ts", { created: true, lines: new Set([1, 2, 3]) }],
  ]);
  const selected = selectIntroducedFindings(
    [
      finding({ file: "src/edited.ts", line: 10 }), // on a changed line
      finding({ file: "src/edited.ts", line: 50 }), // old problem elsewhere in the file
      finding({ file: "src/edited.ts", line: 0 }), // whole-file problem in an existing file
      finding({ file: "src/new.ts", line: 0, rule: "complexity/file-too-large" }), // whole-file, new file
      finding({ file: "src/new.ts", line: 2, severity: "info" }), // informational
      finding({ file: "src/untouched.ts", line: 1 }), // file the agent did not edit
    ],
    changes
  );
  assert.deepEqual(
    selected.map((item) => `${item.file}:${item.line}:${item.rule}`),
    ["src/edited.ts:10:r", "src/new.ts:0:complexity/file-too-large"]
  );
});

test("feedback lists findings with location and help, and caps the list", () => {
  const text = formatQualityFeedback(
    [
      finding({
        file: "src/a.ts",
        line: 4,
        rule: "ai-slop/hidden-fallback",
        message: "Hides failure",
        help: "Throw instead",
      }),
    ],
    1,
    2
  );
  assert.match(text, /round 1 of 2/);
  assert.match(text, /- src\/a\.ts:4 \[ai-slop\/hidden-fallback\] Hides failure \(Throw instead\)/);
  assert.match(text, /without changing behavior/);
  assert.match(text, /false positive/);
  assert.match(text, /Keep what the user explicitly asked for/);
  assert.match(text, /Security findings are the exception: if a safe way gives the same result, use it/);

  const many = Array.from({ length: MAX_FINDINGS_PER_ROUND + 5 }, (_, i) => finding({ line: i + 1 }));
  const capped = formatQualityFeedback(many, 2, 2);
  assert.equal(capped.split("\n").filter((line) => line.startsWith("- src/")).length, MAX_FINDINGS_PER_ROUND);
  assert.match(capped, /…and 5 more\./);
  assert.match(capped, /found 25 problem/);
});

test("security findings come first and the feedback says how to fix them", () => {
  const changes = new Map<string, FileChange>([["src/app.js", { created: false, lines: new Set([2, 7]) }]]);
  const selected = selectIntroducedFindings(
    [
      finding({ file: "src/app.js", line: 7, rule: "ai-slop/thin-wrapper" }),
      finding({ file: "src/app.js", line: 2, rule: "security/hardcoded-secret", severity: "error" }),
    ],
    changes
  );
  assert.deepEqual(
    selected.map((item) => item.rule),
    ["security/hardcoded-secret", "ai-slop/thin-wrapper"]
  );
  const text = formatQualityFeedback(selected, 1, 2);
  assert.match(text, /1 of them are security problems \(listed first\)/);
  assert.match(text, /Keep secrets out of source code/);
  assert.doesNotMatch(formatQualityFeedback([finding({})], 1, 2), /security problems/);
});

test("a vulnerable dependency counts only when the agent's manifest change names it", () => {
  const audit = (pkg: string) =>
    finding({
      file: "package.json",
      line: 0,
      rule: "security/vulnerable-dependency",
      severity: "error",
      message: `${pkg} (high) — upgrade to ${pkg}@9.9.9`,
    });
  const changes = new Map<string, FileChange>([
    [
      "package.json",
      {
        created: false,
        lines: new Set([5]),
        newText: new Map([
          [5, '    "lodash": "4.17.15",'],
          [6, '    "@scope/pkg": "1.0.0"'],
        ]),
      },
    ],
  ]);
  const selected = selectIntroducedFindings([audit("lodash"), audit("@scope/pkg"), audit("minimist")], changes);
  assert.deepEqual(
    selected.map((item) => item.message.split(" ")[0]),
    ["lodash", "@scope/pkg"],
    "minimist was already vulnerable before this change"
  );
  const unchangedManifest = new Map<string, FileChange>([["package.json", { created: false, lines: new Set([1]) }]]);
  assert.deepEqual(selectIntroducedFindings([audit("lodash")], unchangedManifest), []);
});

test("only lines with new substance count as added text", () => {
  const before = '{\n  "a": "1"\n}\n';
  const after = '{\n  "a": "1",\n  "b": "2"\n}\n';
  assert.deepEqual([...newLineTexts(before, after, changedLines(before, after))], [[3, '  "b": "2"']]);
  assert.deepEqual(
    [...newLineTexts(null, "x\ny\n", new Set([2, 1]))],
    [
      [1, "x"],
      [2, "y"],
    ]
  );
});
