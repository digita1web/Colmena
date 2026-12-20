import { after, test } from "node:test";
import assert from "node:assert/strict";
import * as http from "node:http";
import * as net from "node:net";
import type { AddressInfo } from "node:net";
import { fetch } from "undici";
import { createDispatcher, hasProxyEnv, proxySettingsFromEnv } from "../common/network-dispatcher";

/** A forward proxy that tunnels CONNECT requests, like a real corporate proxy, and records the targets. */
async function connectProxy() {
  const tunnels: string[] = [];
  const sockets = new Set<net.Socket>();
  const instance = http.createServer();
  instance.on("connect", (request, client) => {
    tunnels.push(request.url ?? "");
    const [host, port] = (request.url ?? "").split(":");
    const upstream = net.connect(Number(port), host, () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      upstream.pipe(client);
      client.pipe(upstream);
    });
    for (const socket of [client as net.Socket, upstream]) {
      sockets.add(socket);
      socket.on("error", () => undefined);
      socket.on("close", () => sockets.delete(socket));
    }
  });
  await new Promise<void>((resolve) => instance.listen(0, "127.0.0.1", resolve));
  after(() => {
    for (const socket of sockets) socket.destroy();
    instance.close();
  });
  return { url: `http://127.0.0.1:${(instance.address() as AddressInfo).port}`, tunnels };
}

/** A plain HTTP server that answers with a fixed body and records the request URLs it saw. */
async function server(body: string) {
  const seen: string[] = [];
  const instance = http.createServer((request, response) => {
    seen.push(request.url ?? "");
    response.setHeader("connection", "close");
    response.end(body);
  });
  await new Promise<void>((resolve) => instance.listen(0, "127.0.0.1", resolve));
  after(() => {
    instance.closeAllConnections();
    instance.close();
  });
  return { url: `http://127.0.0.1:${(instance.address() as AddressInfo).port}`, seen };
}

test("proxy variables are read in either case, HTTPS falls back to HTTP, blanks are ignored", () => {
  assert.deepEqual(proxySettingsFromEnv({ https_proxy: "http://p:1", NO_PROXY: "localhost" }), {
    httpProxy: undefined,
    httpsProxy: "http://p:1",
    noProxy: "localhost",
  });
  assert.equal(proxySettingsFromEnv({ HTTP_PROXY: "http://p:2" }).httpsProxy, "http://p:2");
  assert.equal(hasProxyEnv({ HTTPS_PROXY: "  " }), false);
  assert.equal(hasProxyEnv({}), false);
});

test("requests go through the proxy from the environment", async () => {
  const target = await server("hello");
  const proxy = await connectProxy();
  const dispatcher = createDispatcher({}, { HTTP_PROXY: proxy.url });
  const response = await fetch(`${target.url}/models`, { dispatcher });
  assert.equal(await response.text(), "hello");
  // The connection was tunneled through the proxy to the target.
  assert.deepEqual(proxy.tunnels, [target.url.replace("http://", "")]);
  assert.deepEqual(target.seen, ["/models"]);
  await dispatcher.close();
});

test("hosts in NO_PROXY connect directly", async () => {
  const target = await server("direct");
  const proxy = await connectProxy();
  const dispatcher = createDispatcher({}, { HTTP_PROXY: proxy.url, NO_PROXY: "127.0.0.1" });
  const response = await fetch(`${target.url}/x`, { dispatcher });
  assert.equal(await response.text(), "direct");
  assert.deepEqual(proxy.tunnels, []);
  await dispatcher.close();
});

test("without proxy variables requests connect directly, as before", async () => {
  const target = await server("direct");
  const response = await fetch(`${target.url}/y`, { dispatcher: createDispatcher({ keepAliveTimeout: 1000 }, {}) });
  assert.equal(await response.text(), "direct");
  assert.deepEqual(target.seen, ["/y"]);
});
