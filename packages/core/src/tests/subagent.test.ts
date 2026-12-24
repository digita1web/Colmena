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
    autoReview: { enabled: true, minFiles: 3, minLines: 80 },
  });
  assert.equal(resolveSubagents({ reviewModel: "bad model; rm -rf" }, null).reviewModel, null);
  assert.deepEqual(
    resolveSubagents({ autoReview: { minLines: 200 } }, { autoReview: { enabled: false, minFiles: 0 } }).autoReview,
    { enabled: false, minFiles: 3, minLines: 200 },
    "a project may turn it off; invalid thresholds keep the default"
  );
});

test("reviews run on deepseek-v4-pro on DeepSeek, exploring on the main model", () => {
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
