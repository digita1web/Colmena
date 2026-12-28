import { test } from "node:test";
import assert from "node:assert/strict";
import { LoopDetector, loopFeedback, toolCallKey } from "../common/loop-detection";

test("the same tool call five times in a row is a loop; four is not", () => {
  const detector = new LoopDetector();
  for (let i = 0; i < 4; i += 1) assert.equal(detector.addToolCall("bash", '{"command":"git status --short"}'), null);
  const loop = detector.addToolCall("bash", '{"command":"git status --short"}');
  assert.equal(loop?.kind, "tool-calls");
  assert.match(loopFeedback(loop!), /Possible loop: the same bash call 5 times/);
});

test("argument order does not hide a repetition, and different arguments are work", () => {
  assert.equal(toolCallKey("read", '{"path":"a","limit":5}'), toolCallKey("read", '{"limit":5,"path":"a"}'));
  const detector = new LoopDetector();
  for (let i = 0; i < 20; i += 1)
    assert.equal(detector.addToolCall("read", JSON.stringify({ path: `src/f${i}.ts` })), null);
});

test("a cycle of calls repeated five times is a loop (edit, build, edit, build...)", () => {
  const detector = new LoopDetector();
  let loop = null;
  for (let i = 0; i < 5 && !loop; i += 1) {
    loop = detector.addToolCall("edit", '{"file":"a.ts","old":"x","new":"y"}');
    if (!loop) loop = detector.addToolCall("bash", '{"command":"npm run build"}');
  }
  assert.equal(loop?.kind, "tool-calls");
  assert.match(loop!.detail, /the same 2 tool calls repeated 5 times/);
});

test("rebuilding after different edits is progress, not a loop", () => {
  const detector = new LoopDetector();
  for (let i = 0; i < 10; i += 1) {
    assert.equal(detector.addToolCall("edit", JSON.stringify({ file: "a.ts", old: `v${i}`, new: `v${i + 1}` })), null);
    assert.equal(detector.addToolCall("bash", '{"command":"npm run build"}'), null);
  }
});

test("a new user message starts the count over", () => {
  const detector = new LoopDetector();
  for (let i = 0; i < 4; i += 1) detector.addToolCall("bash", '{"command":"ls"}');
  detector.reset();
  for (let i = 0; i < 4; i += 1) assert.equal(detector.addToolCall("bash", '{"command":"ls"}'), null);
});

test("the same sentence over and over is a loop", () => {
  const detector = new LoopDetector();
  let loop = null;
  for (let i = 0; i < 30 && !loop; i += 1) loop = detector.addContent("Let me summarize the changes clearly. ");
  assert.equal(loop?.kind, "content");
});

test("varied prose, lists and code do not count as text loops", () => {
  const detector = new LoopDetector();
  for (let i = 0; i < 40; i += 1) {
    assert.equal(
      detector.addContent(`Paso ${i}: revisé el archivo número ${i * 7} y encontré ${i % 3} problemas. `),
      null
    );
  }
  const code = new LoopDetector();
  assert.equal(code.addContent("```js\n"), null);
  for (let i = 0; i < 40; i += 1) assert.equal(code.addContent("assert.equal(value, expected);\n"), null);
  const list = new LoopDetector();
  for (let i = 0; i < 40; i += 1)
    assert.equal(list.addContent(`- Updated the import in packages/module-${i}/index.ts\n`), null);
});

test("separator lines and runs of one character are not text loops (review)", () => {
  const detector = new LoopDetector();
  assert.equal(detector.addContent("=".repeat(200)), null);
  assert.equal(detector.addContent("─".repeat(200)), null);
  assert.equal(detector.addContent("0x00, ".repeat(60)), null);
});
