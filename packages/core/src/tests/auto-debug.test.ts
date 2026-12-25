import { test } from "node:test";
import assert from "node:assert/strict";
import { buildAutoDebugPrompt, formatAutoDebugSection, shouldAutoDebug } from "../common/auto-debug";

test("a diagnosis is asked for only when a check failed again after the gate sent the agent back", () => {
  const failed = [{ command: "npm test", reason: "failed" as const }];
  const notRun = [{ command: "npm test", reason: "not-run" as const }];
  assert.equal(shouldAutoDebug(failed, 0, false), false, "the first round goes back to the agent alone");
  assert.equal(shouldAutoDebug(failed, 1, false), true);
  assert.equal(shouldAutoDebug(failed, 1, true), false, "once per cycle");
  assert.equal(shouldAutoDebug(notRun, 1, false), false, "a check that was not run needs running, not debugging");
  assert.equal(shouldAutoDebug([...notRun, { command: "npm run lint", reason: "failed" }], 2, false), true);
});

test("the debugger gets the request, the failing checks and the changed files", () => {
  const files = Array.from({ length: 32 }, (_, index) => `src/f${index}.ts`);
  const prompt = buildAutoDebugPrompt(
    "  sort the list by date  ",
    [
      { command: "npm test", reason: "failed" },
      { command: "npm run lint", reason: "not-run" },
    ],
    files
  );
  assert.match(prompt, /The user asked for:\n\nsort the list by date\n/);
  assert.match(prompt, /- `npm test`/);
  assert.doesNotMatch(prompt, /npm run lint/, "only the checks that failed");
  assert.match(prompt, /- src\/f29\.ts\n- …and 2 more/);
  assert.match(
    buildAutoDebugPrompt("", [{ command: "pytest", reason: "failed" }], []),
    /\(the request was not recorded\)/
  );
});

test("the diagnosis is handed to the agent with its model and a warning to check it", () => {
  const section = formatAutoDebugSection("  src/a.ts:3 - off by one  ", "deepseek-v4-pro");
  assert.match(section, /debugging subagent on deepseek-v4-pro/);
  assert.match(section, /\n\nsrc\/a\.ts:3 - off by one\n\n/);
  assert.match(section, /Check the diagnosis against the code/);
});
