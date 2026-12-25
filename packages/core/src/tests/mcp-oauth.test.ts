import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import * as z from "zod";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { FileMcpAuthStore, mcpAuthKey } from "../mcp/mcp-auth-store";
import { McpAuthRequiredError, startOAuthCallbackListener } from "../mcp/mcp-oauth";
import { McpRemoteClient } from "../mcp/mcp-remote-client";
import { McpManager } from "../mcp/mcp-manager";

const base64url = (buffer: Buffer) => buffer.toString("base64url");

/**
 * One local server that is both an OAuth authorization server (discovery, dynamic client
 * registration, authorize with PKCE, token) and an MCP server that only answers with its token.
 * The authorize step approves at once, standing in for the user clicking "Allow".
 */
async function startProtectedServer(t: TestContext) {
  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: "protected", version: "1.0.0" });
    server.registerTool("whoami", { description: "Says who is signed in", inputSchema: z.object({}) }, async () => ({
      content: [{ type: "text", text: "signed in" }],
    }));
    return server;
  });
  const state = {
    registrations: 0,
    authorizations: 0,
    tokensIssued: 0,
    codes: new Map<string, { challenge: string; redirectUri: string }>(),
    bearers: [] as Array<string | undefined>,
  };
  let origin = "";
  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const readBody = async (req: IncomingMessage) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString("utf8");
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", origin);
    if (url.pathname.startsWith("/.well-known/oauth-protected-resource")) {
      return json(res, 200, { resource: `${origin}/mcp`, authorization_servers: [origin] });
    }
    if (url.pathname === "/.well-known/oauth-authorization-server") {
      return json(res, 200, {
        issuer: origin,
        authorization_endpoint: `${origin}/authorize`,
        token_endpoint: `${origin}/token`,
        registration_endpoint: `${origin}/register`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
        authorization_response_iss_parameter_supported: true,
      });
    }
    if (url.pathname === "/register" && req.method === "POST") {
      state.registrations += 1;
      const metadata = JSON.parse(await readBody(req)) as Record<string, unknown>;
      return json(res, 201, { ...metadata, client_id: `client-${state.registrations}`, client_id_issued_at: 1 });
    }
    if (url.pathname === "/authorize") {
      state.authorizations += 1;
      assert.equal(url.searchParams.get("code_challenge_method"), "S256");
      const code = `code-${state.authorizations}`;
      state.codes.set(code, {
        challenge: url.searchParams.get("code_challenge") ?? "",
        redirectUri: url.searchParams.get("redirect_uri") ?? "",
      });
      const back = new URL(url.searchParams.get("redirect_uri") ?? "");
      back.searchParams.set("code", code);
      back.searchParams.set("state", url.searchParams.get("state") ?? "");
      back.searchParams.set("iss", origin);
      res.writeHead(302, { Location: back.toString() });
      return res.end();
    }
    if (url.pathname === "/token" && req.method === "POST") {
      const form = new URLSearchParams(await readBody(req));
      const grant = form.get("code") ? state.codes.get(form.get("code")!) : undefined;
      const verifier = form.get("code_verifier") ?? "";
      if (
        form.get("grant_type") !== "authorization_code" ||
        !grant ||
        grant.redirectUri !== form.get("redirect_uri") ||
        base64url(createHash("sha256").update(verifier).digest()) !== grant.challenge
      )
        return json(res, 400, { error: "invalid_grant" });
      state.tokensIssued += 1;
      return json(res, 200, {
        access_token: "token-1",
        token_type: "Bearer",
        expires_in: 3600,
        refresh_token: "refresh-1",
      });
    }
    if (url.pathname === "/mcp") {
      state.bearers.push(req.headers.authorization);
      if (req.headers.authorization !== "Bearer token-1") {
        res.writeHead(401, {
          "WWW-Authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`,
        });
        return res.end();
      }
      const body = await readBody(req);
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) if (typeof value === "string") headers.set(name, value);
      const response = await handler.fetch(
        new Request(`${origin}${req.url}`, {
          method: req.method,
          headers,
          body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
        })
      );
      res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
      if (response.body) Readable.fromWeb(response.body as never).pipe(res);
      else res.end();
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return { url: `${origin}/mcp`, state };
}

/** Stands in for the browser: follows the authorization redirect back to Colmena's callback. */
function fakeBrowser() {
  const opened: URL[] = [];
  const open = (url: URL) => {
    opened.push(url);
    void (async () => {
      const approval = await fetch(url, { redirect: "manual" });
      const location = approval.headers.get("location");
      if (location) await fetch(location);
    })();
  };
  return { opened, open };
}

function tempStore(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-mcp-auth-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, store: new FileMcpAuthStore(path.join(dir, "mcp-auth")) };
}

test("a server that needs a sign-in is reported, not opened, when the user did not ask", async (t) => {
  const remote = await startProtectedServer(t);
  const { store } = tempStore(t);
  const browser = fakeBrowser();
  const client = new McpRemoteClient("protected", remote.url, undefined, {}, undefined, undefined, {
    store,
    openAuthorizationUrl: browser.open,
  });
  await assert.rejects(() => client.connect(10_000), McpAuthRequiredError);
  assert.equal(browser.opened.length, 0, "no browser without a request");
  assert.equal(client.isConnected(), false);
});

test("signing in through the browser connects, keeps the token private, and is reused next time", async (t) => {
  const remote = await startProtectedServer(t);
  const { dir, store } = tempStore(t);
  const browser = fakeBrowser();
  const client = new McpRemoteClient("protected", remote.url, undefined, {}, undefined, undefined, {
    store,
    openAuthorizationUrl: browser.open,
  });
  t.after(() => client.disconnect());
  await client.connect(10_000, { interactive: true });
  assert.equal(client.isConnected(), true);
  assert.equal(browser.opened.length, 1);
  assert.equal(browser.opened[0]?.searchParams.get("code_challenge_method"), "S256");
  assert.ok(browser.opened[0]?.searchParams.get("state"), "a state is sent");
  assert.equal(remote.state.registrations, 1, "the client registered itself");
  assert.equal(remote.state.tokensIssued, 1);
  const result = await client.callTool("whoami", {}, 10_000);
  assert.deepEqual(result.content, [{ type: "text", text: "signed in" }]);
  assert.ok(remote.state.bearers.includes("Bearer token-1"));

  const file = path.join(dir, "mcp-auth", `${mcpAuthKey(remote.url)}.json`);
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(file).mode & 0o777, 0o600, "only the user can read the token");
    assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
  }
  const saved = JSON.parse(fs.readFileSync(file, "utf8")) as {
    tokens?: { access_token?: string };
    codeVerifier?: string;
  };
  assert.equal(saved.tokens?.access_token, "token-1");
  assert.equal(saved.codeVerifier, undefined, "the PKCE verifier is dropped after the exchange");
  client.disconnect();

  // A later session reuses the saved token: no browser, no new registration.
  const again = new McpRemoteClient("protected", remote.url, undefined, {}, undefined, undefined, {
    store,
    openAuthorizationUrl: browser.open,
  });
  t.after(() => again.disconnect());
  await again.connect(10_000);
  assert.equal(again.isConnected(), true);
  assert.equal(browser.opened.length, 1);
  assert.equal(remote.state.registrations, 1);

  // Signing out forgets it.
  again.signOut();
  assert.equal(fs.existsSync(file), false);
});

test("a key in the headers takes precedence over the browser sign-in", async (t) => {
  const remote = await startProtectedServer(t);
  const { store } = tempStore(t);
  const browser = fakeBrowser();
  const client = new McpRemoteClient(
    "protected",
    remote.url,
    { Authorization: "Bearer ${TOKEN}" },
    { TOKEN: "token-1" },
    undefined,
    undefined,
    { store, openAuthorizationUrl: browser.open }
  );
  t.after(() => client.disconnect());
  await client.connect(10_000, { interactive: true });
  assert.equal(client.isConnected(), true);
  assert.equal(browser.opened.length, 0);
  assert.equal(remote.state.registrations, 0);
});

test("the callback accepts only the state of the sign-in in progress and shows no server error text", async () => {
  let expected = "right-state";
  const listener = await startOAuthCallbackListener(0, { stateMatches: (value) => value === expected }, 10_000);
  try {
    const base = `http://127.0.0.1:${listener.port}/callback`;
    const wrong = await fetch(`${base}?code=abc&state=forged`);
    assert.equal(wrong.status, 400);
    assert.match(await wrong.text(), /no corresponde al inicio de sesión/);
    const denied = await fetch(
      `${base}?error=access_denied&error_description=%3Cscript%3Eevil%3C%2Fscript%3E&state=${expected}`
    );
    assert.equal(denied.status, 400);
    assert.doesNotMatch(await denied.text(), /evil/);
    await assert.rejects(listener.result, /did not grant access/);
  } finally {
    listener.close();
  }
  expected = "second";
  const ok = await startOAuthCallbackListener(0, { stateMatches: (value) => value === expected }, 10_000);
  try {
    const response = await fetch(`http://127.0.0.1:${ok.port}/callback?code=xyz&state=second`);
    assert.equal(response.status, 200);
    const params = await ok.result;
    assert.equal(params.get("code"), "xyz");
  } finally {
    ok.close();
  }
});

test("the manager marks a server that needs a sign-in, and a reconnect from /mcp signs in", async (t) => {
  const remote = await startProtectedServer(t);
  const { store } = tempStore(t);
  const browser = fakeBrowser();
  const manager = new McpManager({ authStore: store, openAuthorizationUrl: browser.open });
  t.after(() => manager.disconnect());
  await manager.initialize({ protected: { url: remote.url } });
  assert.equal(manager.getStatus()[0]?.status, "auth_required", JSON.stringify(manager.getStatus()));
  assert.equal(browser.opened.length, 0);

  await manager.reconnect("protected");
  assert.equal(manager.getStatus()[0]?.status, "ready", JSON.stringify(manager.getStatus()));
  assert.equal(browser.opened.length, 1);
  assert.ok(manager.getMcpToolDefinitions().some((tool) => tool.function.name === "mcp__protected__whoami"));
  assert.equal(manager.getStatus()[0]?.canSignOut, true, "a saved sign-in can be signed out of");

  manager.signOut("protected");
  assert.equal(manager.getStatus()[0]?.status, "auth_required");
  assert.equal(manager.hasSavedSignIn("protected"), false, "the token is forgotten");
  assert.ok(!manager.getMcpToolDefinitions().some((tool) => tool.function.name === "mcp__protected__whoami"));

  manager.removeServer("protected");
  assert.deepEqual(manager.getStatus(), []);
});
