import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CALL_TOOL_NAME,
  describeLibrary,
  expandLibraryCall,
  libraryToolDefinitions,
  searchTools,
} from "../common/tool-library";
import type { ToolDefinition } from "../prompt";

const tool = (name: string, description: string, properties: Record<string, unknown> = {}): ToolDefinition => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties } },
});

const library = [
  tool("mcp__github__create_issue", "Create a new issue in a GitHub repository.", { repo: {}, title: {}, body: {} }),
  tool("mcp__github__list_issues", "List issues in a repository.", { repo: {}, state: {} }),
  tool("mcp__github__create_pull_request", "Open a pull request.", { repo: {}, head: {}, base: {} }),
  tool("mcp__slack__post_message", "Post a message to a Slack channel.", { channel: {}, text: {} }),
  tool("mcp__supabase__execute_sql", "Run a SQL query on the project database.", { query: {} }),
  tool("mcp__linear__create_issue", "Create an issue in Linear.", { team: {}, title: {} }),
];

test("the best match comes first: words in the name and server weigh more than the description", () => {
  assert.equal(searchTools(library, "create github issue").results[0]!.name, "mcp__github__create_issue");
  assert.equal(searchTools(library, "slack message").results[0]!.name, "mcp__slack__post_message");
  assert.equal(searchTools(library, "sql database").results[0]!.name, "mcp__supabase__execute_sql");
  assert.equal(searchTools(library, "linear issue").results[0]!.name, "mcp__linear__create_issue");
});

test("plural endings and the start of a word also match", () => {
  assert.equal(searchTools(library, "github issues").results[0]!.name.startsWith("mcp__github__"), true);
  assert.ok(
    searchTools(library, "pull requests").results.some((item) => item.name === "mcp__github__create_pull_request")
  );
  assert.equal(
    searchTools(library, "messag").results[0]!.name,
    "mcp__slack__post_message",
    "a 4+ letter word matches longer ones"
  );
  assert.equal(searchTools(library, "mes").results.length, 0, "shorter words do not");
  assert.equal(searchTools(library, "repos").results.length > 0, true);
});

test("an exact name returns only that tool, with its full schema", () => {
  const found = searchTools(library, "mcp__slack__post_message");
  assert.equal(found.total, 1);
  assert.deepEqual(found.results[0]!.parameters, { type: "object", properties: { channel: {}, text: {} } });
});

test("results come in pages, and an empty query lists the tools by name", () => {
  const first = searchTools(library, "", { limit: 2 });
  assert.deepEqual(
    first.results.map((item) => item.name),
    ["mcp__github__create_issue", "mcp__github__create_pull_request"]
  );
  assert.equal(first.nextOffset, 2);
  const last = searchTools(library, "", { limit: 10, offset: 4 });
  assert.equal(last.results.length, 2);
  assert.equal(last.nextOffset, null);
  assert.equal(
    searchTools(library, "", { limit: 500 }).results.length,
    library.length,
    "the limit is capped, not an error"
  );
});

test("the catalog line per connector is short and sorted", () => {
  assert.equal(
    describeLibrary(library),
    [
      "- github (3 tools): create_issue, create_pull_request, list_issues",
      "- linear (1 tool): create_issue",
      "- slack (1 tool): post_message",
      "- supabase (1 tool): execute_sql",
    ].join("\n")
  );
  assert.equal(describeLibrary([]), "");
});

test("CallTool becomes the connector tool it names, with the same id", () => {
  const call = {
    id: "c1",
    type: "function",
    function: {
      name: CALL_TOOL_NAME,
      arguments: JSON.stringify({ name: "mcp__github__create_issue", arguments: { repo: "a/b", title: "x" } }),
    },
  };
  assert.deepEqual(expandLibraryCall(call), {
    id: "c1",
    type: "function",
    function: { name: "mcp__github__create_issue", arguments: JSON.stringify({ repo: "a/b", title: "x" }) },
  });
});

test("CallTool never reaches Colmena's own tools or a malformed name; those stay CallTool and fail", () => {
  for (const name of ["bash", "write", "Agent", "mcp__", "mcp__x", "mcp__a b__c", "../mcp__a__b"]) {
    const call = {
      id: "c",
      type: "function",
      function: { name: CALL_TOOL_NAME, arguments: JSON.stringify({ name, arguments: {} }) },
    };
    assert.deepEqual(expandLibraryCall(call), call, name);
  }
  const broken = { id: "c", type: "function", function: { name: CALL_TOOL_NAME, arguments: "{not json" } };
  assert.deepEqual(expandLibraryCall(broken), broken);
  const other = { id: "c", type: "function", function: { name: "bash", arguments: "{}" } };
  assert.equal(expandLibraryCall(other), other);
});

test("the rewrite depends only on the call, not on which connectors are connected", () => {
  // The permission check and the execution rewrite separately: the same call gives the same result.
  const call = {
    id: "c",
    type: "function",
    function: { name: CALL_TOOL_NAME, arguments: JSON.stringify({ name: "mcp__new__tool", arguments: {} }) },
  };
  assert.deepEqual(expandLibraryCall(call), expandLibraryCall(call));
  assert.equal((expandLibraryCall(call) as any).function.name, "mcp__new__tool");
});

test("ToolSearch and CallTool are plain function definitions with a fixed text", () => {
  const definitions = libraryToolDefinitions();
  assert.deepEqual(
    definitions.map((item) => item.function.name),
    ["ToolSearch", "CallTool"]
  );
  assert.equal(JSON.stringify(libraryToolDefinitions()), JSON.stringify(definitions), "the same text every time");
});

test("CallTool arguments sent as a JSON string are read; anything else is not run with no arguments (review)", () => {
  const make = (args: unknown) => ({
    id: "c",
    type: "function",
    function: {
      name: CALL_TOOL_NAME,
      arguments: JSON.stringify({ name: "mcp__github__create_issue", arguments: args }),
    },
  });
  assert.equal(
    (expandLibraryCall(make(JSON.stringify({ repo: "a/b" }))) as any).function.arguments,
    JSON.stringify({ repo: "a/b" })
  );
  for (const bad of ["{not json", "[1,2]", 7, ["a"]]) {
    const call = make(bad);
    assert.deepEqual(expandLibraryCall(call), call, JSON.stringify(bad));
  }
});

test("very long connector descriptions are cut in search results", () => {
  const long = [tool("mcp__x__y", "d".repeat(5000))];
  assert.ok(searchTools(long, "y").results[0]!.description.length <= 1003);
});
