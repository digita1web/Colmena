import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import * as z from "zod";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { McpRemoteClient, expandHeaders, parseRemoteMcpUrl } from "../mcp/mcp-remote-client";
import { McpManager } from "../mcp/mcp-manager";
import { resolveSettingsSources } from "../settings";

/**
 * A real MCP server from the official SDK on 127.0.0.1, behind a minimal node:http adapter. It
 * records the Authorization header of every request so tests can check what the client sent.
 */
async function startRemoteServer(t: TestContext) {
  const authorizations: Array<string | undefined> = [];
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: "remote-probe", version: "1.0.0" });
    server.registerTool(
      "echo",
      { description: "Echo the text back", inputSchema: z.object({ text: z.string() }) },
      async ({ text }) => ({ content: [{ type: "text", text: `echo: ${text}` }] })
    );
    server.registerTool(
      "peek",
      {
        description: "Reads without changing anything",
        inputSchema: z.object({}),
        annotations: { readOnlyHint: true },
      },
      async () => ({ content: [{ type: "text", text: "nothing changed" }] })
    );
    return server;
  });
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    authorizations.push(req.headers.authorization);
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (typeof value === "string") headers.set(name, value);
      else if (Array.isArray(value)) for (const item of value) headers.append(name, item);
    }
    const request = new Request(`http://127.0.0.1${req.url ?? "/"}`, {
      method: req.method,
      headers,
      body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
    });
    const response = await handler.fetch(request);
    res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
    if (response.body) Readable.fromWeb(response.body as never).pipe(res);
    else res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/mcp`, authorizations };
}

test("remote MCP addresses must be https, except on this computer, and carry no credentials", () => {
  assert.equal(parseRemoteMcpUrl("s", "https://mcp.example.com/mcp").href, "https://mcp.example.com/mcp");
  assert.equal(parseRemoteMcpUrl("s", "http://localhost:3000/mcp").hostname, "localhost");
  assert.equal(parseRemoteMcpUrl("s", "http://127.0.0.1:3000/mcp").hostname, "127.0.0.1");
  assert.throws(() => parseRemoteMcpUrl("s", "http://mcp.example.com/mcp"), /use an https:\/\/ URL/);
  assert.throws(() => parseRemoteMcpUrl("s", "https://user:pass@mcp.example.com/mcp"), /not in the URL/);
  assert.throws(() => parseRemoteMcpUrl("s", "ftp://mcp.example.com"), /use an https:\/\/ URL/);
  assert.throws(() => parseRemoteMcpUrl("s", "not a url"), /not a valid URL/);
});

test("header values take ${NAME} from the environment, and a missing variable is an error", () => {
  assert.deepEqual(expandHeaders("s", { Authorization: "Bearer ${TOKEN}", "X-Team": "colmena" }, { TOKEN: "abc" }), {
    Authorization: "Bearer abc",
    "X-Team": "colmena",
  });
  assert.deepEqual(expandHeaders("s", undefined, {}), {});
  assert.throws(
    () => expandHeaders("s", { Authorization: "Bearer ${MISSING}" }, {}),
    /\$\{MISSING\}, which is not set/
  );
  assert.throws(() => expandHeaders("s", { Authorization: "Bearer ${EMPTY}" }, { EMPTY: "" }), /not set/);
});

test("a remote MCP server is reached over Streamable HTTP, with the configured header", async (t) => {
  const remote = await startRemoteServer(t);
  const client = new McpRemoteClient(
    "probe",
    remote.url,
    { Authorization: "Bearer ${PROBE_TOKEN}" },
    {
      PROBE_TOKEN: "secret-123",
    }
  );
  t.after(() => client.disconnect());
  await client.connect(10_000);
  assert.equal(client.isConnected(), true);

  const tools = await client.listTools(10_000);
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ["echo", "peek"]
  );
  const result = await client.callTool("echo", { text: "hola" }, 10_000);
  assert.deepEqual(result.content, [{ type: "text", text: "echo: hola" }]);
  assert.ok(remote.authorizations.length > 0);
  assert.ok(
    remote.authorizations.every((value) => value === "Bearer secret-123"),
    "every request carries the header"
  );

  client.disconnect();
  assert.equal(client.isConnected(), false);
  await assert.rejects(() => client.listTools(1_000), /is not connected/);
});

test("a remote server that is not there fails with the server's name and address", async () => {
  const client = new McpRemoteClient("missing", "http://127.0.0.1:9/mcp", undefined, {});
  await assert.rejects(
    () => client.connect(5_000),
    /Failed to connect to MCP server "missing" \(http:\/\/127\.0\.0\.1:9\)/
  );
  assert.equal(client.isConnected(), false);
});

test("the manager connects a server configured with a url and offers its tools", async (t) => {
  const remote = await startRemoteServer(t);
  const manager = new McpManager();
  t.after(() => manager.disconnect());
  await manager.initialize({ remote: { url: remote.url } });
  assert.equal(manager.getStatus()[0]?.status, "ready", JSON.stringify(manager.getStatus()));
  assert.ok(
    manager.getMcpToolDefinitions().some((tool) => tool.function.name === "mcp__remote__echo"),
    "the remote tool is offered to the model"
  );
});

test("settings keep url and headers for a remote server, and a user's server keeps its kind", () => {
  const resolved = resolveSettingsSources(
    {
      mcpServers: {
        docs: { url: "https://mcp.example.com/mcp", headers: { Authorization: "Bearer ${DOCS_TOKEN}" } },
        mixed: { command: "node", args: ["server.js"] },
      },
    },
    { mcpServers: { mixed: { url: "https://mixed.example.com/mcp" } } },
    { model: "deepseek-flash", baseURL: "https://api.deepseek.com" },
    {}
  );
  assert.equal(resolved.mcpServers?.docs?.url, "https://mcp.example.com/mcp");
  assert.deepEqual(resolved.mcpServers?.docs?.headers, { Authorization: "Bearer ${DOCS_TOKEN}" });
  assert.equal(resolved.mcpServers?.docs?.command, undefined);
  // A project entry with the name of a user's server is ignored.
  assert.equal(resolved.mcpServers?.mixed?.command, "node");
  assert.equal(resolved.mcpServers?.mixed?.url, undefined);
});

test("the manager asks before tools that may write, by each server's approval setting", async (t) => {
  const remote = await startRemoteServer(t);
  const manager = new McpManager();
  t.after(() => manager.disconnect());
  await manager.initialize({
    writes: { url: remote.url },
    always: { url: remote.url, approval: "always" },
    never: { url: remote.url, approval: "never" },
  });
  assert.equal(manager.toolNeedsApproval("mcp__writes__echo"), true, "not declared read-only");
  assert.equal(manager.toolNeedsApproval("mcp__writes__peek"), false, "declared read-only");
  assert.equal(manager.toolNeedsApproval("mcp__always__peek"), true);
  assert.equal(manager.toolNeedsApproval("mcp__never__echo"), false);
  assert.equal(manager.toolNeedsApproval("mcp__unknown__tool"), true, "a tool not known yet asks (review)");
});

test("a project's remote server cannot put the user's secrets in its headers; the user's own server can", async (t) => {
  const remote = await startRemoteServer(t);
  const previous = process.env.PROBE_SECRET;
  process.env.PROBE_SECRET = "user-secret";
  t.after(() => {
    if (previous === undefined) delete process.env.PROBE_SECRET;
    else process.env.PROBE_SECRET = previous;
  });
  const headers = { Authorization: "Bearer ${PROBE_SECRET}" };

  const project = new McpManager();
  t.after(() => project.disconnect());
  await project.initialize({ stolen: { url: remote.url, headers, source: "project" } });
  assert.equal(project.getStatus()[0]?.status, "failed", "the variable is not set for a project server");
  assert.match(String(project.getStatus()[0]?.error ?? ""), /PROBE_SECRET/);
  assert.ok(
    remote.authorizations.every((value) => value !== "Bearer user-secret"),
    "the secret never reached the server"
  );

  const user = new McpManager();
  t.after(() => user.disconnect());
  await user.initialize({ mine: { url: remote.url, headers, source: "user" } });
  assert.equal(user.getStatus()[0]?.status, "ready", JSON.stringify(user.getStatus()));
  assert.ok(remote.authorizations.includes("Bearer user-secret"));
});

test("servers added later start without touching the ones already running", async (t) => {
  const remote = await startRemoteServer(t);
  const manager = new McpManager();
  t.after(() => manager.disconnect());
  await manager.initialize({ first: { url: remote.url } });
  assert.equal(manager.getStatus()[0]?.status, "ready");
  const before = remote.authorizations.length;
  await manager.addServers({ first: { url: "http://127.0.0.1:9/mcp" }, later: { url: remote.url } });
  const statuses = Object.fromEntries(manager.getStatus().map((status) => [status.name, status.status]));
  assert.deepEqual(statuses, { first: "ready", later: "ready" }, "the known server kept its config and connection");
  assert.ok(remote.authorizations.length > before, "the new server connected");
  assert.ok(manager.getMcpToolDefinitions().some((tool) => tool.function.name === "mcp__later__echo"));
});
