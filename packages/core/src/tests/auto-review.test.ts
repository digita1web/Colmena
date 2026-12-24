import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildAutoReviewPrompt,
  changeSize,
  DEFAULT_AUTO_REVIEW,
  formatAutoReviewFeedback,
  isLargeChange,
  reviewVerdict,
} from "../common/auto-review";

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
