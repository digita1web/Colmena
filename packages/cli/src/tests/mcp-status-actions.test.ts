import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import type { McpServerStatus } from "colmena-core";
import { McpStatusList } from "../ui/views/McpStatusList";
import { terminal } from "./terminal-helper";

const DOWN = "\x1b[B";

const ready: McpServerStatus = {
  name: "supabase",
  status: "ready",
  connected: true,
  canSignOut: true,
  toolCount: 1,
  tools: ["mcp__supabase__list_tables"],
  promptCount: 0,
  prompts: [],
  resourceCount: 0,
  resources: [],
};

test("the /mcp detail offers sign-out and removal for a signed-in connector in the user's settings", async (t) => {
  const calls: string[] = [];
  const h = await terminal(
    t,
    React.createElement(McpStatusList, {
      statuses: [ready],
      onCancel: () => {},
      onReconnect: (name) => calls.push(`reconnect ${name}`),
      onSignOut: (name) => calls.push(`signout ${name}`),
      onRemove: (name) => calls.push(`remove ${name}`),
      removable: new Set(["supabase"]),
    }),
    100,
    { rows: 30 }
  );
  await h.send("\r");
  assert.match(h.frame(), /Sign out[\s\S]*Remove from my settings[\s\S]*mcp__supabase__list_tables/);
  await h.send("\r");
  assert.deepEqual(calls, ["signout supabase"]);
  await h.send("\r");
  await h.send(DOWN);
  await h.send("\r");
  assert.deepEqual(calls, ["signout supabase", "remove supabase"]);
});

test("without a saved sign-in or a personal setting, only the tools are listed", async (t) => {
  const h = await terminal(
    t,
    React.createElement(McpStatusList, {
      statuses: [{ ...ready, canSignOut: false }],
      onCancel: () => {},
      onReconnect: () => {},
      onSignOut: () => assert.fail("no sign-out"),
      onRemove: () => assert.fail("no removal"),
      removable: new Set<string>(),
    }),
    100,
    { rows: 30 }
  );
  await h.send("\r");
  assert.doesNotMatch(h.frame(), /Sign out|Remove from my settings/);
  assert.match(h.frame(), /mcp__supabase__list_tables/);
});
