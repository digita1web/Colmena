import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { CONNECTORS, type Connector, type RegistryConnector } from "colmena-core";
import { ConnectorsView } from "../ui/views/ConnectorsView";
import { terminal } from "./terminal-helper";

const DOWN = "\x1b[B";

test("/conectores lists the catalog by category, marks what is added and adds the chosen one", async (t) => {
  const added: Array<{ connector: Connector } | { registry: RegistryConnector }> = [];
  let cancelled = false;
  const h = await terminal(
    t,
    React.createElement(ConnectorsView, {
      configured: new Set(["supabase"]),
      onAdd: async (choice) => {
        added.push(choice);
        return "connector" in choice ? `added ${choice.connector.id}` : `added ${choice.registry.registryName}`;
      },
      onSearch: async () => [],
      onCancel: () => {
        cancelled = true;
      },
    }),
    120,
    { rows: 40 }
  );
  const frame = h.frame();
  assert.match(frame, /Connectors/);
  assert.match(frame, /Code[\s\S]*GitHub[\s\S]*token/);
  assert.match(frame, /✓ Supabase/, "an added connector is marked");
  assert.match(frame, /Cloudflare Docs[\s\S]*no account/);

  await h.send("\r");
  assert.equal(added.length, 1);
  assert.equal("connector" in added[0]! && added[0].connector.id, "github", "Enter adds the first connector");
  assert.match(h.frame(), /added github/);
  await h.send("\r");
  assert.match(h.frame(), /GitHub/, "back to the list");
  await h.send("\x1b");
  assert.equal(cancelled, true);
});

test("the registry search shows results as unverified and adds the chosen one", async (t) => {
  const queries: string[] = [];
  const added: Array<{ connector: Connector } | { registry: RegistryConnector }> = [];
  const h = await terminal(
    t,
    React.createElement(ConnectorsView, {
      configured: new Set<string>(),
      onAdd: async (choice) => {
        added.push(choice);
        return "ok";
      },
      onSearch: async (query) => {
        queries.push(query);
        return [
          {
            registryName: "com.example/docs",
            title: "Example Docs",
            description: "Docs",
            url: "https://mcp.example.com/mcp",
          },
        ];
      },
      onCancel: () => {},
    }),
    120,
    { rows: 40 }
  );
  // The search entry is the last row, after every catalog connector.
  await h.send(DOWN.repeat(CONNECTORS.length + 2));
  await h.send("\r");
  assert.match(h.frame(), /Search remote MCP servers in the official registry/);
  await h.send("docs");
  await h.send("\r");
  assert.deepEqual(queries, ["docs"]);
  assert.match(h.frame(), /Colmena has not verified them/);
  assert.match(h.frame(), /Example Docs/);
  await h.send("\r");
  assert.equal(added.length, 1);
  assert.equal("registry" in added[0]! && added[0].registry.url, "https://mcp.example.com/mcp");
});
