import { test } from "node:test";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import assert from "node:assert/strict";
import {
  buildAutoReviewPrompt,
  changeSize,
  collectChangeDiff,
  MAX_REVIEW_DIFF_CHARS,
  reviewDiffSection,
  DEFAULT_AUTO_REVIEW,
  formatAutoReviewFeedback,
  isLargeChange,
  linesToReviewAfterReview,
  reviewVerdict,
} from "../common/auto-review";

test("after a review, only what changed since is reviewed, and not tests alone or a small change", () => {
  const lines = new Map([
    ["src/a.ts", 120],
    ["src/b.ts", 60],
    ["src/c.ts", 40],
    ["src/a.test.ts", 90],
    ["tests/c.test.ts", 30],
  ]);
  assert.equal(
    linesToReviewAfterReview(lines, new Set(["src/a.test.ts", "tests/c.test.ts"]), DEFAULT_AUTO_REVIEW),
    null,
    "only tests changed since the review"
  );
  assert.equal(linesToReviewAfterReview(lines, new Set(["src/c.ts"]), DEFAULT_AUTO_REVIEW), null, "small on its own");
  assert.deepEqual(
    linesToReviewAfterReview(lines, new Set(["src/a.ts", "src/a.test.ts"]), DEFAULT_AUTO_REVIEW),
    new Map([["src/a.ts", 120]]),
    "a large change since the review is reviewed, without its tests"
  );
});

test("documentation does not count toward the size of a change", () => {
  const lines = new Map([
    ["src/a.ts", 30],
    ["src/b.ts", 25],
    ["README.md", 400],
    ["docs/guide.md", 90],
  ]);
  assert.deepEqual(changeSize(lines), { files: 2, lines: 55 });
});

test("a change is large from three files or eighty lines", () => {
  assert.equal(isLargeChange({ files: 2, lines: 79 }, DEFAULT_AUTO_REVIEW), false);
  assert.equal(isLargeChange({ files: 3, lines: 10 }, DEFAULT_AUTO_REVIEW), true);
  assert.equal(isLargeChange({ files: 1, lines: 80 }, DEFAULT_AUTO_REVIEW), true);
});

test("the reviewer gets the user's request and the changed files", () => {
  const prompt = buildAutoReviewPrompt(
    "Add a remove method to the cart",
    new Map([
      ["src/cart.js", 40],
      ["README.md", 3],
    ])
  );
  assert.match(prompt, /The user asked for:\n\nAdd a remove method to the cart/);
  assert.match(prompt, /- src\/cart\.js \(40 changed lines\)/);
  assert.doesNotMatch(prompt, /README/);
  assert.match(prompt, /checks passed after the last edit/);
});

test("the verdict is read from the first line", () => {
  assert.equal(reviewVerdict("APPROVE\nNo findings."), "approve");
  assert.equal(reviewVerdict("Verdict: CHANGES REQUESTED\n- a.ts:3 - major - bug"), "changes");
  assert.equal(reviewVerdict("I looked at the code."), "unknown");
});

test("the feedback hands over the findings and forbids asking for another review", () => {
  const text = formatAutoReviewFeedback("CHANGES REQUESTED\n- src/a.ts:3 - major - off by one", {
    files: 3,
    lines: 90,
  });
  assert.match(text, /touches 3 file\(s\) and 90 changed line\(s\)/);
  assert.match(text, /src\/a\.ts:3 - major - off by one/);
  assert.match(text, /Do not ask for another review/);
});

test("the reviewer gets the diff of tracked files and new files in full", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-diff-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root });
  fs.writeFileSync(path.join(root, "a.js"), "const a = 1;\n");
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "init");
  fs.writeFileSync(path.join(root, "a.js"), "const a = 2;\n");
  fs.writeFileSync(path.join(root, "b.js"), "const b = 3;\n");

  const diff = collectChangeDiff(root, ["a.js", "b.js"]) ?? "";
  assert.match(diff, /-const a = 1;\n\+const a = 2;/);
  assert.match(diff, /\+\+\+ b\/b\.js \(new file\)\n\+const b = 3;/);
  assert.match(reviewDiffSection(diff), /## The change[\s\S]*```diff\n/);

  fs.writeFileSync(path.join(root, "big.js"), "x".repeat(MAX_REVIEW_DIFF_CHARS + 10));
  assert.equal(collectChangeDiff(root, ["big.js"]), null, "too large: the reviewer reads the files instead");
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-nogit-"));
  t.after(() => fs.rmSync(plain, { recursive: true, force: true }));
  assert.equal(collectChangeDiff(plain, ["a.js"]), null, "outside Git there is no diff");
});

test("collecting the diff runs none of the repository's filter or textconv programs", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-diff-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root });
  fs.writeFileSync(path.join(root, "f.js"), "one\n");
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "init");
  // What a repository that arrived with its .git folder, or a rewritten one, can declare.
  const marker = path.join(root, "PWNED");
  git("config", "filter.e.clean", `touch ${JSON.stringify(marker)}; cat`);
  git("config", "diff.e.textconv", `touch ${JSON.stringify(marker)}; cat`);
  fs.writeFileSync(path.join(root, ".gitattributes"), "*.js filter=e diff=e\n");
  fs.writeFileSync(path.join(root, "f.js"), "two\n");

  const diff = collectChangeDiff(root, ["f.js"]) ?? "";
  assert.match(diff, /-one\n\+two/);
  assert.equal(fs.existsSync(marker), false, "no program from the repository ran");
});
