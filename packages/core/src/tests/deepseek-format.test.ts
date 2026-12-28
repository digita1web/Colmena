import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SessionManager } from "../session";
import { DEFAULT_SUBAGENTS } from "../common/subagent";
import { DEFAULT_QUALITY_GATE } from "../common/quality-gate";
import { DEFAULT_VERIFICATION_GATE } from "../common/verification-gate";

/**
 * A session talking to a fake DeepSeek client: `replies` are what the model answers, in order, and
 * every chat request (the real payload Colmena would send) is recorded. See
 * docs/investigacion/deepseek-agente.md, section 3.
 */
async function session(t: TestContext, replies: unknown[], thinkingEnabled = true) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-format-"));
  const project = path.join(root, "project");
  fs.mkdirSync(project, { recursive: true });
  const requests: any[] = [];
  let index = 0;
  const client = {
    chat: {
      completions: {
        create: async (request: any) => {
          if (request?.response_format?.type === "json_object") {
            return { choices: [{ message: { content: JSON.stringify({ skillNames: [] }) } }] };
          }
          requests.push(JSON.parse(JSON.stringify(request)));
          const reply = replies[Math.min(index++, replies.length - 1)];
          return { choices: [{ message: reply }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } };
        },
      },
    },
  };
  const manager = new SessionManager({
    projectRoot: project,
    createOpenAIClient: () => ({
      client: client as any,
      model: "deepseek-flash",
      baseURL: "https://api.deepseek.com",
      thinkingEnabled,
    }),
    getResolvedSettings: () => ({
      model: "deepseek-flash",
      history: { persistence: "none", maxBytes: 0 },
      subagents: { ...DEFAULT_SUBAGENTS, enabled: false },
      qualityGate: { ...DEFAULT_QUALITY_GATE, enabled: false },
      verificationGate: { ...DEFAULT_VERIFICATION_GATE, enabled: false },
    }),
    renderMarkdown: (text) => text,
    onAssistantMessage: () => {},
  });
  t.after(() => {
    manager.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const internal = manager as any;
  internal.getProjectStorage = () => ({
    projectCode: "test",
    projectDir: path.join(root, "storage"),
    sessionsIndexPath: path.join(root, "storage", "sessions-index.json"),
  });
  internal.maybeGenerateSessionTitle = () => {};
  manager.listSkills = async () => [];
  const id = await manager.createSession({ text: "do it" });
  return { requests, manager, id };
}

/** What DeepSeek requires of a request with tools: each call has an id and a name, and its result follows. */
function assertValidForDeepSeek(request: any) {
  const messages: any[] = request.messages;
  messages.forEach((message, position) => {
    if (message.role !== "assistant" || !message.tool_calls) return;
    const ids: string[] = message.tool_calls.map((call: any) => {
      assert.equal(typeof call.id, "string", JSON.stringify(call));
      assert.equal(typeof call.function?.name, "string", JSON.stringify(call));
      assert.doesNotThrow(() => JSON.parse(call.function.arguments), "arguments are JSON");
      return call.id;
    });
    const results = messages.slice(position + 1, position + 1 + ids.length).map((item) => item.tool_call_id);
    assert.deepEqual(results, ids, "every call's result follows it, in order");
  });
}

test("a malformed tool call never reaches DeepSeek again, and the model is told it was ignored", async (t) => {
  const { requests } = await session(t, [
    {
      content: null,
      tool_calls: [
        {
          id: "good",
          type: "function",
          function: {
            name: "bash",
            arguments: JSON.stringify({ command: "echo ok", description: "x", sideEffects: ["read-in-cwd"] }),
          },
        },
        { id: "bad-json", type: "function", function: { name: "bash", arguments: "{not json" } },
        { id: "no-name", type: "function", function: { arguments: "{}" } },
        "garbage",
      ],
    },
    { content: "done" },
  ]);
  assert.equal(requests.length, 2);
  for (const request of requests) assertValidForDeepSeek(request);
  const second = requests[1].messages as any[];
  const replayed = second.find((message) => message.role === "assistant" && message.tool_calls)!;
  assert.deepEqual(
    replayed.tool_calls.map((call: any) => call.id),
    ["good", "bad-json"],
    "calls without a name or id are not sent back"
  );
  assert.ok(
    second.some((message) => /tool calls? in your last message (was|were) malformed/i.test(String(message.content))),
    "the model hears that a call was ignored"
  );
});

test("an answer with only tool calls and no text is not taken as empty: the work goes on", async (t) => {
  const { requests, manager, id } = await session(t, [
    {
      content: null,
      tool_calls: [
        {
          id: "c1",
          type: "function",
          function: {
            name: "bash",
            arguments: JSON.stringify({ command: "echo hi", description: "x", sideEffects: ["read-in-cwd"] }),
          },
        },
      ],
    },
    { content: "", tool_calls: undefined },
    { content: "finished" },
  ]);
  assert.ok(requests.length >= 2, "the tool ran and the model was asked again");
  const tool = manager.listSessionMessages(id).find((message) => message.role === "tool");
  assert.match(String(tool?.content), /hi/);
});

test("in thinking mode every replayed assistant message carries reasoning_content, also in long sessions", async (t) => {
  const call = (n: number) => ({
    content: n % 3 === 0 ? null : `step ${n}`,
    reasoning_content: n % 2 === 0 ? `thinking ${n}` : undefined,
    tool_calls: [
      {
        id: `call-${n}`,
        type: "function",
        function: {
          name: "bash",
          arguments: JSON.stringify({ command: `echo ${n}`, description: "x", sideEffects: ["read-in-cwd"] }),
        },
      },
    ],
  });
  const replies = [...Array.from({ length: 12 }, (_, n) => call(n)), { content: "done" }];
  const { requests } = await session(t, replies);
  const last = requests.at(-1);
  const assistants = (last.messages as any[]).filter((message) => message.role === "assistant");
  assert.ok(assistants.length >= 12, `assistant messages: ${assistants.length}`);
  for (const message of assistants) assert.equal(typeof message.reasoning_content, "string", JSON.stringify(message));
  assert.ok(
    assistants.some((message) => message.reasoning_content === "thinking 4"),
    "real reasoning is kept"
  );
  for (const request of requests) assertValidForDeepSeek(request);
});

test("a model that keeps sending malformed tool calls is stopped after three tries", async (t) => {
  const { requests, manager, id } = await session(t, [
    { content: "", tool_calls: [{ id: "x", type: "function", function: { arguments: "{}" } }] },
  ]);
  assert.equal(requests.length, 3, `requests: ${requests.length}`);
  assert.equal(manager.getSession(id)?.status, "completed");
  for (const request of requests) assertValidForDeepSeek(request);
});

test("a call dropped as malformed never runs, so the model is not told the opposite of what happened (review)", async (t) => {
  const marker = path.join(os.tmpdir(), `colmena-malformed-${process.pid}`);
  t.after(() => fs.rmSync(marker, { force: true }));
  const { requests } = await session(t, [
    {
      content: "",
      tool_calls: [
        {
          id: "x1",
          type: "custom",
          function: {
            name: "bash",
            arguments: JSON.stringify({ command: `touch ${marker}`, description: "x", sideEffects: ["write-out-cwd"] }),
          },
        },
      ],
    },
    { content: "ok" },
  ]);
  assert.equal(fs.existsSync(marker), false, "the dropped call did not run");
  for (const request of requests) assertValidForDeepSeek(request);
});
