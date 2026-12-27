import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SUBAGENTS,
  formatSubagentOutput,
  MAX_SUBAGENT_OUTPUT_CHARS,
  readOnlyPermissions,
  resolveSubagents,
  subagentInstructions,
  subagentModel,
} from "../common/subagent";
import { getSystemPrompt, getTools } from "../prompt";

test("subagent settings resolve with project values first and reject odd model names", () => {
  assert.deepEqual(resolveSubagents(null, null), DEFAULT_SUBAGENTS);
  assert.deepEqual(resolveSubagents({ reviewModel: "deepseek-v4-pro", enabled: true }, { enabled: false }), {
    enabled: false,
    reviewModel: "deepseek-v4-pro",
    exploreModel: null,
    planModel: null,
    debugModel: null,
    autoReview: { enabled: true, minFiles: 3, minLines: 80 },
    autoDebug: true,
    autoPlan: false,
  });
  assert.deepEqual(
    resolveSubagents({ planModel: "my-planner", autoDebug: true }, { debugModel: "my-debugger", autoDebug: false }),
    { ...DEFAULT_SUBAGENTS, planModel: "my-planner", debugModel: "my-debugger", autoDebug: false }
  );
  assert.equal(resolveSubagents({ autoDebug: "yes" }, null).autoDebug, true, "a non-boolean keeps the default");
  assert.equal(resolveSubagents({ autoPlan: true }, null).autoPlan, true);
  assert.equal(resolveSubagents({ autoPlan: true }, { autoPlan: false }).autoPlan, false, "the project wins");
  assert.equal(resolveSubagents({ autoPlan: "yes" }, null).autoPlan, false, "a non-boolean keeps the default");
  assert.equal(resolveSubagents({ reviewModel: "bad model; rm -rf" }, null).reviewModel, null);
  assert.deepEqual(
    resolveSubagents({ autoReview: { minLines: 200 } }, { autoReview: { enabled: false, minFiles: 0 } }).autoReview,
    { enabled: false, minFiles: 3, minLines: 200 },
    "a project may turn it off; invalid thresholds keep the default"
  );
});

test("reviewing, planning and debugging run on deepseek-v4-pro on DeepSeek, exploring on the main model", () => {
  for (const mode of ["review", "plan", "debug"] as const) {
    assert.equal(subagentModel(mode, "deepseek-flash", DEFAULT_SUBAGENTS), "deepseek-v4-pro", mode);
    assert.equal(subagentModel(mode, "gpt-4o", DEFAULT_SUBAGENTS), "gpt-4o", `${mode} off DeepSeek`);
  }
  const routed = { ...DEFAULT_SUBAGENTS, planModel: "my-planner", debugModel: "my-debugger" };
  assert.equal(subagentModel("plan", "deepseek-flash", routed), "my-planner");
  assert.equal(subagentModel("debug", "deepseek-flash", routed), "my-debugger");
  assert.equal(subagentModel("review", "deepseek-flash", routed), "deepseek-v4-pro", "each mode has its own setting");
  assert.equal(subagentModel("review", "deepseek-flash", DEFAULT_SUBAGENTS), "deepseek-v4-pro");
  assert.equal(subagentModel("review", "gpt-4o", DEFAULT_SUBAGENTS), "gpt-4o");
  assert.equal(subagentModel("explore", "deepseek-flash", DEFAULT_SUBAGENTS), "deepseek-flash");
  const configured = { ...DEFAULT_SUBAGENTS, reviewModel: "my-reviewer", exploreModel: "my-explorer" };
  assert.equal(subagentModel("review", "deepseek-flash", configured), "my-reviewer");
  assert.equal(subagentModel("explore", "deepseek-flash", configured), "my-explorer");
});

test("a subagent may read and query but not write, delete or change Git history", () => {
  const permissions = readOnlyPermissions({
    allow: ["write-in-cwd", "read-in-cwd", "network"],
    deny: ["mcp"],
    ask: [],
    defaultMode: "allowAll",
    addWorkingDirs: ["/extra"],
  });
  assert.deepEqual(permissions.allow, ["read-in-cwd", "network"]);
  for (const scope of [
    "write-in-cwd",
    "write-in-tmp",
    "write-out-cwd",
    "delete-in-cwd",
    "delete-out-cwd",
    "mutate-git-log",
    "mcp",
  ])
    assert.ok(permissions.deny.includes(scope as never), scope);
  assert.ok(!permissions.deny.includes("query-git-log"));
  assert.deepEqual(permissions.addWorkingDirs, ["/extra"]);
  assert.ok(readOnlyPermissions().deny.includes("write-in-cwd"), "works without configured permissions");
});

test("instructions tell the subagent it is read-only and how to answer", () => {
  const review = subagentInstructions("review");
  assert.match(review, /read-only: do not edit, create or delete files/);
  assert.match(review, /git diff/);
  assert.match(review, /APPROVE or CHANGES REQUESTED/);
  assert.match(review, /edits outside what was asked/);
  const explore = subagentInstructions("explore");
  assert.match(explore, /explore the code/);
  assert.doesNotMatch(explore, /APPROVE/);
  const plan = subagentInstructions("plan");
  assert.match(plan, /read-only/);
  assert.match(plan, /numbered steps/);
  assert.match(plan, /edge cases/);
  assert.match(plan, /Do not write the full implementation/);
  const debug = subagentInstructions("debug");
  assert.match(debug, /root cause/);
  assert.match(debug, /Run the failing command first/);
  assert.match(debug, /git show HEAD:<path>/);
});

test("long answers are cut before they reach the parent", () => {
  assert.deepEqual(formatSubagentOutput("  short  "), { text: "short", truncated: false });
  const long = formatSubagentOutput("x".repeat(MAX_SUBAGENT_OUTPUT_CHARS + 50));
  assert.equal(long.truncated, true);
  assert.ok(long.text.endsWith("…(truncated)"));
});

test("the Agent tool and its documentation appear only when subagents are enabled", () => {
  const withAgent = getTools({ subagentsEnabled: true }).find((tool) => tool.function.name === "Agent");
  assert.ok(withAgent, "offered to the main agent");
  assert.deepEqual((withAgent.function.parameters as { required: string[] }).required, [
    "description",
    "prompt",
    "mode",
  ]);
  assert.equal(
    getTools({}).some((tool) => tool.function.name === "Agent"),
    false,
    "not offered inside a subagent"
  );
  assert.match(getSystemPrompt("/tmp/project", { subagentsEnabled: true }), /## Agent/);
  assert.doesNotMatch(getSystemPrompt("/tmp/project", {}), /## Agent/);
});

test("through OpenRouter a DeepSeek main model does not send subagents to DeepSeek's own model name (audit N11)", () => {
  assert.equal(subagentModel("review", "deepseek/deepseek-chat", DEFAULT_SUBAGENTS), "deepseek/deepseek-chat");
  assert.equal(subagentModel("review", "deepseek-flash", DEFAULT_SUBAGENTS), "deepseek-v4-pro");
});
