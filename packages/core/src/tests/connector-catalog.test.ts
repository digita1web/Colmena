import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  CONNECTORS,
  addConnectorToUserSettings,
  connectorIdFromRegistryName,
  removeConnectorFromUserSettings,
  searchMcpRegistry,
  setUserMcpServerApproval,
} from "../mcp/connector-catalog";
import { parseRemoteMcpUrl } from "../mcp/mcp-remote-client";

test("every catalog connector is well formed and keeps its secrets out of the settings file", () => {
  const ids = new Set<string>();
  for (const connector of CONNECTORS) {
    assert.match(connector.id, /^[a-z0-9-]{1,64}$/, connector.id);
    assert.ok(!ids.has(connector.id), `duplicate id ${connector.id}`);
    ids.add(connector.id);
    assert.match(connector.docsUrl, /^https:\/\//, connector.id);
    if (connector.config.url) {
      assert.equal(parseRemoteMcpUrl(connector.id, connector.config.url).protocol, "https:", connector.id);
      assert.equal(connector.config.command, undefined, connector.id);
    } else {
      assert.ok(connector.config.command, `${connector.id} needs a url or a command`);
    }
    if (connector.auth.kind === "token") {
      assert.match(connector.auth.createUrl, /^https:\/\//);
      assert.deepEqual(
        connector.config.headers,
        { Authorization: `Bearer \${${connector.auth.env}}` },
        `${connector.id} reads its token from \${${connector.auth.env}}`
      );
    } else {
      assert.equal(connector.config.headers, undefined, `${connector.id} carries no header`);
    }
  }
  for (const id of ["github", "supabase", "cloudflare-docs", "cloudflare-workers", "cloudflare-observability"])
    assert.ok(ids.has(id), `${id} is in the catalog`);
});

function tempSettings(t: TestContext, content?: unknown) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-connectors-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "settings.json");
  if (content !== undefined) fs.writeFileSync(file, JSON.stringify(content));
  return file;
}

test("adding a connector writes the user settings and keeps everything else", (t) => {
  const file = tempSettings(t, { env: { API_KEY: "sk-x" }, mcpServers: { local: { command: "node" } } });
  addConnectorToUserSettings("supabase", { url: "https://mcp.supabase.com/mcp" }, file);
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(saved.env, { API_KEY: "sk-x" });
  assert.deepEqual(saved.mcpServers, { local: { command: "node" }, supabase: { url: "https://mcp.supabase.com/mcp" } });

  const fresh = tempSettings(t);
  addConnectorToUserSettings("github", { url: "https://api.githubcopilot.com/mcp/" }, fresh);
  if (process.platform !== "win32")
    assert.equal(fs.statSync(fresh).mode & 0o777, 0o600, "a new settings file is private");
  assert.throws(
    () => addConnectorToUserSettings("bad name;", { url: "https://x.example/mcp" }, fresh),
    /Invalid connector name/
  );

  const broken = tempSettings(t);
  fs.writeFileSync(broken, "{ not json");
  assert.throws(
    () => addConnectorToUserSettings("x", { url: "https://x.example/mcp" }, broken),
    "a broken file is never overwritten"
  );
  assert.equal(fs.readFileSync(broken, "utf8"), "{ not json");
});

test("registry search keeps the latest remote version of each server and skips what cannot connect", async () => {
  const latest = { "io.modelcontextprotocol.registry/official": { isLatest: true } };
  const old = { "io.modelcontextprotocol.registry/official": { isLatest: false } };
  const servers = [
    {
      server: {
        name: "com.example/docs",
        title: "Example Docs",
        description: "Docs",
        remotes: [{ type: "streamable-http", url: "https://mcp.example.com/mcp" }],
      },
      _meta: latest,
    },
    {
      server: { name: "com.example/docs", remotes: [{ type: "streamable-http", url: "https://old.example.com/mcp" }] },
      _meta: old,
    },
    {
      server: { name: "com.example/sse-only", remotes: [{ type: "sse", url: "https://sse.example.com/sse" }] },
      _meta: latest,
    },
    {
      server: {
        name: "com.example/templated",
        remotes: [{ type: "streamable-http", url: "https://{region}.example.com/mcp" }],
      },
      _meta: latest,
    },
    {
      server: {
        name: "com.example/plain-http",
        remotes: [{ type: "streamable-http", url: "http://insecure.example.com/mcp" }],
      },
      _meta: latest,
    },
    { server: { name: "com.example/local", packages: [{ registryType: "npm", identifier: "x" }] }, _meta: latest },
  ];
  let requested = "";
  const results = await searchMcpRegistry("docs", {
    fetchImpl: (async (url: URL) => {
      requested = url.toString();
      return new Response(JSON.stringify({ servers }), { status: 200 });
    }) as never,
  });
  assert.match(requested, /^https:\/\/registry\.modelcontextprotocol\.io\/v0\.1\/servers\?search=docs/);
  assert.deepEqual(results, [
    {
      registryName: "com.example/docs",
      title: "Example Docs",
      description: "Docs",
      url: "https://mcp.example.com/mcp",
      repository: undefined,
    },
  ]);
  assert.deepEqual(await searchMcpRegistry("   "), []);
  await assert.rejects(
    () => searchMcpRegistry("x", { fetchImpl: (async () => new Response("", { status: 503 })) as never }),
    /HTTP 503/
  );
});

test("a registry name becomes a valid settings key", () => {
  assert.equal(connectorIdFromRegistryName("com.example/my server!"), "my-server");
  assert.equal(connectorIdFromRegistryName("io.github.acme/tool_x"), "tool_x");
  assert.equal(connectorIdFromRegistryName("com.example/***"), "mcp");
});

test("removing a connector edits only the user's settings and reports when it is not there", (t) => {
  const file = tempSettings(t, {
    mcpServers: { github: { url: "https://api.githubcopilot.com/mcp/" }, local: { command: "node" } },
  });
  assert.equal(removeConnectorFromUserSettings("github", file), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).mcpServers, { local: { command: "node" } });
  assert.equal(removeConnectorFromUserSettings("github", file), false, "already gone");
  assert.equal(removeConnectorFromUserSettings("x", tempSettings(t, {})), false);
});

test("a connector's approval is written, writes goes back to the default, and an unknown one is refused", (t) => {
  const file = tempSettings(t, { mcpServers: { linear: { url: "https://mcp.linear.app/mcp" } }, model: "x" });
  assert.equal(setUserMcpServerApproval("linear", "never", file), true);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).mcpServers.linear.approval, "never");
  assert.equal(setUserMcpServerApproval("linear", "writes", file), true);
  const after = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(after.mcpServers.linear, { url: "https://mcp.linear.app/mcp" }, "the default is left out");
  assert.equal(after.model, "x", "the rest of the file stays");
  assert.equal(setUserMcpServerApproval("missing", "always", file), false);
  assert.throws(() => setUserMcpServerApproval("linear", "sometimes" as never, file));
});
