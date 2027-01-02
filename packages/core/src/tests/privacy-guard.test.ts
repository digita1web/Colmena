import { test } from "node:test";
import assert from "node:assert/strict";
import { createPrivacyGuard, genericHome, withPrivacy, PrivacyMaskError } from "../common/privacy";
import { wrapClientWithPrivacy } from "../common/privacy/client";
import { resolvePrivacy } from "../settings";

const home = "/home/mateo";
const guard = () =>
  createPrivacyGuard({
    key: "k".repeat(64),
    identity: { home, terms: ["mateo", "Mateo Castro", "mateo@ejemplo.co"] },
    terms: ["Acme SAS"],
    platform: "linux",
  });

const request = (...messages: unknown[]) => ({ model: "deepseek-flash", messages, stream: true });
const text = (body: Record<string, unknown>) => JSON.stringify(body.messages);

test("personal values, the identity and the home folder never reach the model", () => {
  const masked = guard().maskRequest(
    request(
      { role: "system", content: `root path: ${home}/proyecto, homedir: ${home}` },
      {
        role: "user",
        content:
          "Soy Mateo Castro de Acme SAS, escríbeme a ana@cliente.co o al +57 300 123 4567. Mi clave es sk-abcdefghijklmnopqrstuvwx",
      },
      {
        role: "tool",
        tool_call_id: "c1",
        content: '{"ok":true,"output":"Author: Mateo Castro <mateo@ejemplo.co>\\nhost 203.0.113.9"}',
      }
    )
  );
  const sent = text(masked);
  for (const secret of [
    "mateo",
    "Mateo",
    "Acme",
    "ana@cliente.co",
    "300 123 4567",
    "sk-abcdefghijklmnopqrstuvwx",
    "203.0.113.9",
  ])
    assert.equal(sent.includes(secret), false, `${secret} was sent`);
  assert.ok(sent.includes(`${genericHome("linux")}/proyecto`), "paths stay paths, under a generic home");
  assert.equal(masked.model, "deepseek-flash", "the technical fields stay as they are");
  assert.equal((masked.messages as Array<{ tool_call_id?: string }>)[2]?.tool_call_id, "c1");
});

test("the same value gives the same placeholder on every request, so the prompt cache keeps working", () => {
  const one = guard().maskRequest(request({ role: "user", content: "correo ana@cliente.co" }));
  const two = guard().maskRequest(
    request({ role: "user", content: "correo ana@cliente.co" }, { role: "assistant", content: "ok" })
  );
  assert.equal(
    (one.messages as Array<{ content: string }>)[0]!.content,
    (two.messages as Array<{ content: string }>)[0]!.content
  );
});

test("a short user name is masked only as a whole word", () => {
  const sent = text(guard().maskRequest(request({ role: "user", content: "mateo wrote a poem; mateos is a word" })));
  assert.ok(sent.includes("poem"));
  assert.ok(sent.includes("mateos is a word"));
  assert.equal(/(^|[^\w])mateo([^\w]|$)/.test(sent), false);
});

test("tool arguments in the history are masked and stay valid JSON", () => {
  const masked = guard().maskRequest(
    request({
      role: "assistant",
      content: "",
      tool_calls: [
        {
          id: "c1",
          type: "function",
          function: {
            name: "write",
            arguments: JSON.stringify({ file_path: `${home}/p/a.txt`, content: "ana@cliente.co" }),
          },
        },
      ],
    })
  );
  const call = (masked.messages as Array<{ tool_calls: Array<{ function: { name: string; arguments: string } }> }>)[0]!
    .tool_calls[0]!.function;
  assert.equal(call.name, "write");
  const args = JSON.parse(call.arguments) as { file_path: string; content: string };
  assert.equal(args.file_path, `${genericHome("linux")}/p/a.txt`);
  assert.equal(args.content.includes("ana@"), false);
});

test("what the model writes comes back with the real values, in text and in tool arguments", () => {
  const g = guard();
  const masked = text(g.maskRequest(request({ role: "user", content: "escribe a ana@cliente.co" })));
  const token = /<EMAIL_ADDRESS_[0-9a-f]{10}>/.exec(masked)![0];
  assert.equal(g.restore(`Listo, escribí a ${token}`), "Listo, escribí a ana@cliente.co");
  assert.equal(
    g.restore(JSON.stringify({ file_path: `${genericHome("linux")}/p/x`, content: token }), true),
    JSON.stringify({ file_path: `${home}/p/x`, content: "ana@cliente.co" })
  );
});

test("a placeholder or the generic home split across streamed pieces is put back whole", () => {
  const g = guard();
  const masked = text(g.maskRequest(request({ role: "user", content: "ana@cliente.co" })));
  const token = /<EMAIL_ADDRESS_[0-9a-f]{10}>/.exec(masked)![0];
  const restorer = g.createRestorer(false);
  const pieces = ["Hola ", token.slice(0, 9), token.slice(9), " en /home/usu", "ario/p y fin"];
  const out = pieces.map((piece) => restorer.push(piece)).join("") + restorer.flush();
  assert.equal(out, `Hola ana@cliente.co en ${home}/p y fin`);
});

test("pictures are left out, since they cannot be masked", () => {
  const masked = guard().maskRequest(
    request({
      role: "user",
      content: [
        { type: "text", text: "mira" },
        { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
      ],
    })
  );
  assert.equal(text(masked).includes("base64"), false);
});

function fakeClient(reply: (body: Record<string, unknown>) => unknown) {
  const seen: Array<Record<string, unknown>> = [];
  const client = {
    chat: {
      completions: {
        create: async (body: Record<string, unknown>) => {
          seen.push(body);
          return reply(body);
        },
      },
    },
    models: { list: async () => [] },
  };
  return { client: client as any, seen };
}

test("the wrapped client masks what it sends and restores a streamed reply, tool calls included", async () => {
  const g = guard();
  const { client, seen } = fakeClient((body) => {
    const token = /<EMAIL_ADDRESS_[0-9a-f]{10}>/.exec(JSON.stringify(body.messages))![0];
    const args = JSON.stringify({ file_path: "/home/usuario/p/a.txt", content: token });
    return (async function* () {
      yield { choices: [{ index: 0, delta: { content: `Escribo a ${token.slice(0, 12)}` } }] };
      yield { choices: [{ index: 0, delta: { content: `${token.slice(12)}.` } }] };
      yield {
        choices: [
          {
            index: 0,
            delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "write", arguments: args.slice(0, 20) } }] },
          },
        ],
      };
      yield {
        choices: [
          {
            index: 0,
            delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(20) } }] },
            finish_reason: "tool_calls",
          },
        ],
      };
    })();
  });
  const wrapped = wrapClientWithPrivacy(client, g);
  const stream = (await wrapped.chat.completions.create({
    model: "m",
    messages: [{ role: "user", content: "escribe a ana@cliente.co" }],
    stream: true,
  } as any)) as unknown as AsyncIterable<any>;
  let content = "";
  let args = "";
  for await (const chunk of stream) {
    content += chunk.choices[0]?.delta?.content ?? "";
    for (const call of chunk.choices[0]?.delta?.tool_calls ?? []) args += call.function?.arguments ?? "";
  }
  assert.equal(JSON.stringify(seen[0]).includes("ana@cliente.co"), false, "the email was sent");
  assert.equal(content, "Escribo a ana@cliente.co.");
  assert.deepEqual(JSON.parse(args), { file_path: `${home}/p/a.txt`, content: "ana@cliente.co" });
});

test("a whole reply is restored too", async () => {
  const g = guard();
  const { client } = fakeClient((body) => {
    const token = /<EMAIL_ADDRESS_[0-9a-f]{10}>/.exec(JSON.stringify(body.messages))![0];
    return { choices: [{ index: 0, message: { role: "assistant", content: `Título para ${token}` } }] };
  });
  const reply = (await wrapClientWithPrivacy(client, g).chat.completions.create({
    model: "m",
    messages: [{ role: "user", content: "ana@cliente.co" }],
  } as any)) as any;
  assert.equal(reply.choices[0].message.content, "Título para ana@cliente.co");
});

test("when masking fails, nothing is sent", async () => {
  const failing = {
    ...guard(),
    maskRequest: () => {
      throw new Error("boom");
    },
  };
  const { client, seen } = fakeClient(() => ({ choices: [] }));
  await assert.rejects(
    wrapClientWithPrivacy(client, failing).chat.completions.create({ model: "m", messages: [] } as any),
    PrivacyMaskError
  );
  assert.equal(seen.length, 0);
});

test("off, the factory's client is used untouched", () => {
  const { client } = fakeClient(() => ({}));
  const factory = Object.assign(() => ({ client, model: "m", thinkingEnabled: false }) as any, {});
  assert.equal(withPrivacy(factory, () => ({ enabled: false, terms: [] }))().client, client);
  assert.equal(withPrivacy(factory, () => undefined)().client, client);
});

test("a project may turn privacy mode on but not off, and COLMENA_PRIVACY turns it on", () => {
  assert.equal(resolvePrivacy({ enabled: true }, { enabled: false }).enabled, true);
  assert.equal(resolvePrivacy({}, { enabled: true }).enabled, true);
  assert.equal(resolvePrivacy({}, {}, "1").enabled, true);
  assert.equal(resolvePrivacy({}, {}).enabled, false);
  assert.deepEqual(resolvePrivacy({ terms: ["Acme"] }, { terms: ["Cliente X", "Acme"] }).terms, ["Acme", "Cliente X"]);
});

test("tool descriptions are masked too, while names and schemas stay as they are", () => {
  const masked = guard().maskRequest({
    model: "m",
    messages: [],
    tools: [
      {
        type: "function",
        function: {
          name: "Agent",
          description: "Agents: acme-reviewer reviews code for Acme SAS, contact mateo@ejemplo.co",
          parameters: { type: "object", properties: { mode: { type: "string", enum: ["review", "work"] } } },
        },
      },
    ],
  });
  const tools = JSON.stringify(masked.tools);
  assert.equal(tools.includes("Acme SAS"), false);
  assert.equal(tools.includes("mateo@ejemplo.co"), false);
  assert.ok(tools.includes('"name":"Agent"'));
  assert.ok(tools.includes('"enum":["review","work"]'));
});

test("the headers that describe the computer are removed from each request", async () => {
  let options: any;
  const client = {
    chat: {
      completions: {
        create: async (_body: unknown, given: unknown) => {
          options = given;
          return { choices: [] };
        },
      },
    },
  };
  await wrapClientWithPrivacy(client as any, guard()).chat.completions.create(
    { model: "m", messages: [] } as any,
    { signal: undefined, headers: { "X-Custom": "1" } } as any
  );
  assert.equal(options.headers["X-Stainless-OS"], null);
  assert.equal(options.headers["X-Stainless-Runtime-Version"], null);
  assert.equal(options.headers["X-Custom"], "1");
});
