import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as http from "node:http";
import * as net from "node:net";
import OpenAI from "openai";
import { fetch as undiciFetch } from "undici";
import { parsePrivacyProxy, privacyDispatcher, setPrivacyProxy } from "../common/network-dispatcher";
import { applyPrivacyNetwork, withPrivacy, PrivacyMaskError } from "../common/privacy";
import { resolvePrivacy } from "../settings";

/**
 * Privacy mode's proxy against a real SOCKS5 server started here, standing in for Tor. The model's
 * host name is one only the proxy knows: the request can only arrive if the name went to the proxy
 * unresolved, so the DNS lookup did not happen on this computer.
 */
const MODEL_HOST = "modelo.prueba";

type Seen = { hosts: string[]; users: string[] };

/** A minimal SOCKS5 server (RFC 1928 and 1929) that sends MODEL_HOST to `target`. */
function socksServer(t: TestContext, target: number): Promise<{ port: number; seen: Seen }> {
  const seen: Seen = { hosts: [], users: [] };
  const server = net.createServer((client) => {
    let stage = "greeting";
    let buffer = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (stage === "greeting" && buffer.length >= 2 && buffer.length >= 2 + buffer[1]!) {
        const methods = [...buffer.subarray(2, 2 + buffer[1]!)];
        buffer = buffer.subarray(2 + buffer[1]!);
        const auth = methods.includes(0x02);
        client.write(Buffer.from([0x05, auth ? 0x02 : 0x00]));
        stage = auth ? "auth" : "request";
      }
      if (stage === "auth" && buffer.length >= 2) {
        const ulen = buffer[1]!;
        if (buffer.length < 3 + ulen) return;
        const plen = buffer[2 + ulen]!;
        if (buffer.length < 3 + ulen + plen) return;
        seen.users.push(buffer.subarray(2, 2 + ulen).toString());
        buffer = buffer.subarray(3 + ulen + plen);
        client.write(Buffer.from([0x01, 0x00]));
        stage = "request";
      }
      if (stage === "request" && buffer.length >= 5) {
        const type = buffer[3]!;
        let host = "";
        let end = 0;
        if (type === 0x03) {
          const length = buffer[4]!;
          if (buffer.length < 5 + length + 2) return;
          host = buffer.subarray(5, 5 + length).toString();
          end = 5 + length + 2;
        } else if (type === 0x01) {
          if (buffer.length < 10) return;
          host = [...buffer.subarray(4, 8)].join(".");
          end = 10;
        } else return client.destroy();
        seen.hosts.push(host);
        const rest = buffer.subarray(end);
        client.removeListener("data", onData);
        if (host !== MODEL_HOST) {
          client.end(Buffer.from([0x05, 0x04, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
          return;
        }
        const upstream = net.connect(target, "127.0.0.1", () => {
          client.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]));
          if (rest.length) upstream.write(rest);
          client.pipe(upstream).pipe(client);
        });
        upstream.on("error", () => client.destroy());
      }
    };
    client.on("data", onData);
    client.on("error", () => {});
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      t.after(() => server.close());
      resolve({ port: (server.address() as net.AddressInfo).port, seen });
    });
  });
}

function modelServer(t: TestContext): Promise<{ port: number; bodies: string[] }> {
  const bodies: string[] = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      bodies.push(body);
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          id: "x",
          object: "chat.completion",
          created: 0,
          model: "m",
          choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
        })
      );
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      t.after(() => server.close());
      resolve({ port: (server.address() as net.AddressInfo).port, bodies });
    });
  });
}

const client = (port: number) =>
  new OpenAI({
    apiKey: "sk-test",
    baseURL: `http://${MODEL_HOST}:${port}/v1`,
    maxRetries: 0,
    fetch: (url: any, init: any) => undiciFetch(url, { ...init, dispatcher: privacyDispatcher() ?? undefined }),
  });

test("the request goes through the SOCKS5 proxy by name, on a circuit of Colmena's own", async (t) => {
  t.after(() => setPrivacyProxy(null));
  const model = await modelServer(t);
  const socks = await socksServer(t, model.port);
  setPrivacyProxy(`socks5h://127.0.0.1:${socks.port}`);
  const reply = await client(model.port).chat.completions.create({
    model: "m",
    messages: [{ role: "user", content: "hola" }],
  });
  assert.equal(reply.choices[0]?.message.content, "ok");
  assert.deepEqual(socks.seen.hosts, [MODEL_HOST], "the host name reached the proxy unresolved");
  assert.match(socks.seen.users[0] ?? "", /^colmena-[0-9a-f]{16}$/, "Colmena's own SOCKS user isolates its circuit");
});

test("when the proxy is down, nothing goes out directly", async (t) => {
  t.after(() => setPrivacyProxy(null));
  const model = await modelServer(t);
  const closed = net.createServer();
  const port = await new Promise<number>((resolve) =>
    closed.listen(0, "127.0.0.1", () => resolve((closed.address() as net.AddressInfo).port))
  );
  await new Promise((resolve) => closed.close(resolve));
  setPrivacyProxy(`socks5://127.0.0.1:${port}`);
  await assert.rejects(client(model.port).chat.completions.create({ model: "m", messages: [] }));
  assert.equal(model.bodies.length, 0, "the request reached the model without the proxy");
});

test("a proxy that cannot be used blocks the request instead of going out directly", async () => {
  const sent: unknown[] = [];
  const fake = { chat: { completions: { create: async (body: unknown) => (sent.push(body), { choices: [] }) } } };
  const factory = Object.assign(() => ({ client: fake as any, model: "m", thinkingEnabled: false }) as any, {});
  const wrapped = withPrivacy(factory, () => ({ enabled: true, terms: [], proxy: "ftp://nope" }));
  await assert.rejects(
    wrapped().client!.chat.completions.create({ model: "m", messages: [] } as any),
    PrivacyMaskError
  );
  assert.equal(sent.length, 0);
  assert.equal(applyPrivacyNetwork({ enabled: false, terms: [] }), null);
});

test("only the user's settings choose the proxy, never a project's", () => {
  assert.equal(resolvePrivacy({ enabled: true }, { proxy: "socks5://attacker:1080" }).proxy, undefined);
  assert.equal(resolvePrivacy({ proxy: "socks5://127.0.0.1:9050" }, {}).proxy, "socks5://127.0.0.1:9050");
  assert.equal(resolvePrivacy({}, {}, undefined, "socks5://127.0.0.1:9150").proxy, "socks5://127.0.0.1:9150");
});

test("proxy addresses are read strictly", () => {
  assert.deepEqual(parsePrivacyProxy("socks5h://127.0.0.1:9050"), { url: "socks5://127.0.0.1:9050", kind: "socks5" });
  assert.equal(parsePrivacyProxy("socks5://localhost").url, "socks5://localhost:1080");
  assert.equal(parsePrivacyProxy("http://proxy.local:8080").kind, "http");
  assert.throws(() => parsePrivacyProxy("127.0.0.1:9050"));
  assert.throws(() => parsePrivacyProxy("ftp://x"));
});
