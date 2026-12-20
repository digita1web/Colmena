import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SessionManager, type SessionMessage } from "../session";
import {
  applyPrunedToolOutputs,
  buildPrunedToolContent,
  PRUNED_TOOL_OUTPUT_NOTICE,
  selectToolOutputsToPrune,
  type ToolOutputPruningOptions,
} from "../common/tool-output-pruning";

const SESSION = "prune-test";
const originalHome = process.env.HOME;
const originalUserProfile = process.env.USERPROFILE;
const directories: string[] = [];

afterEach(() => {
  if (originalHome === undefined) delete process.env.HOME;
  else process.env.HOME = originalHome;
  if (originalUserProfile === undefined) delete process.env.USERPROFILE;
  else process.env.USERPROFILE = originalUserProfile;
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

function msg(id: string, role: SessionMessage["role"], content: string, extra: Partial<SessionMessage> = {}) {
  return {
    id,
    sessionId: SESSION,
    role,
    content,
    contentParams: null,
    messageParams: null,
    visible: true,
    compacted: false,
    createTime: "2026-01-01T00:00:00Z",
    updateTime: "2026-01-01T00:00:00Z",
    ...extra,
  } satisfies SessionMessage;
}

function assistantCalling(id: string, callIds: string[]): SessionMessage {
  return msg(id, "assistant", "", {
    messageParams: {
      tool_calls: callIds.map((callId) => ({
        id: callId,
        type: "function",
        function: { name: "read", arguments: "{}" },
      })),
    },
  });
}

function toolResult(id: string, callId: string, output: string, meta?: SessionMessage["meta"]): SessionMessage {
  return msg(id, "tool", JSON.stringify({ ok: true, name: "read", output }), {
    messageParams: { tool_call_id: callId },
    meta,
  });
}

// Small numbers make the arithmetic obvious: each output's cost is its length.
const SMALL: ToolOutputPruningOptions = {
  protectTokens: 10,
  minimumTokens: 5,
  protectedUserTurns: 1,
  minimumOutputTokens: 1,
};
const byLength = (message: SessionMessage) => message.content?.length ?? 0;

function rawTool(id: string, size: number, meta?: SessionMessage["meta"]): SessionMessage {
  return msg(id, "tool", "x".repeat(size), { meta });
}

test("nothing is pruned without enough user turns before the protected ones", () => {
  const history = [rawTool("t1", 100), rawTool("t2", 100), msg("u1", "user", "go")];
  assert.deepEqual(selectToolOutputsToPrune(history, byLength, { ...SMALL, protectedUserTurns: 2 }), []);
});

test("the latest user turns are never pruned, however large", () => {
  const history = [msg("u1", "user", "go"), rawTool("t1", 1000), rawTool("t2", 1000)];
  assert.deepEqual(selectToolOutputsToPrune(history, byLength, SMALL), []);
});

test("user messages injected by tools do not count as user turns", () => {
  const history = [
    msg("u0", "user", "start"),
    rawTool("t1", 50),
    rawTool("recent", 10),
    msg("follow-up", "user", "image from a tool", { meta: { isToolFollowUp: true } }),
  ];
  // The only real user turn is u0, which is protected, so nothing is old enough to prune.
  assert.deepEqual(selectToolOutputsToPrune(history, byLength, SMALL), []);
});

test("the most recent output inside the protect window is kept and older output is pruned", () => {
  const history = [
    msg("u0", "user", "start"),
    rawTool("t1", 4),
    rawTool("t2", 4),
    rawTool("t3", 6),
    rawTool("t4", 6),
    msg("u1", "user", "now"),
  ];
  // Walking back: t4 (6) and t3 (12 >= 10) fill the window; t2 and t1 are older.
  assert.deepEqual(selectToolOutputsToPrune(history, byLength, SMALL), ["t2", "t1"]);
});

test("pruning waits until the batch reaches the minimum size", () => {
  const history = [msg("u0", "user", "start"), rawTool("t1", 4), rawTool("t2", 10), msg("u1", "user", "now")];
  assert.deepEqual(selectToolOutputsToPrune(history, byLength, SMALL), []);
  assert.deepEqual(selectToolOutputsToPrune(history, byLength, { ...SMALL, minimumTokens: 4 }), ["t1"]);
});

test("skill outputs and tiny outputs are never pruned", () => {
  const skill = { name: "s", path: "/s", description: "d" };
  const history = [
    msg("u0", "user", "start"),
    rawTool("skill", 50, { skill }),
    rawTool("tiny", 2),
    rawTool("big", 50),
    rawTool("recent", 10),
    msg("u1", "user", "now"),
  ];
  assert.deepEqual(selectToolOutputsToPrune(history, byLength, { ...SMALL, minimumOutputTokens: 3 }), ["big"]);
});

test("a previous pruning pass is a boundary, so older messages are not reconsidered", () => {
  const history = [
    msg("u0", "user", "start"),
    rawTool("older-kept", 50),
    rawTool("pruned", 50, { prunedOutput: true }),
    rawTool("t1", 20),
    rawTool("recent", 10),
    msg("u1", "user", "now"),
  ];
  assert.deepEqual(selectToolOutputsToPrune(history, byLength, SMALL), ["t1"]);
});

test("compacted messages are ignored", () => {
  const history = [
    msg("u0", "user", "start"),
    rawTool("gone", 50, undefined),
    rawTool("recent", 10),
    msg("u1", "user", "now"),
  ];
  history[1] = { ...history[1], compacted: true };
  assert.deepEqual(selectToolOutputsToPrune(history, byLength, SMALL), []);
});

test("pruned content keeps the tool name, the success flag and a short error", () => {
  const content = JSON.stringify({
    ok: false,
    name: "bash",
    error: "e".repeat(800),
    output: "long log",
    metadata: { exitCode: 1 },
  });
  const pruned = JSON.parse(buildPrunedToolContent(content));
  assert.equal(pruned.ok, false);
  assert.equal(pruned.name, "bash");
  assert.equal(pruned.output, PRUNED_TOOL_OUTPUT_NOTICE);
  assert.equal(pruned.error, `${"e".repeat(500)}...`);
  assert.deepEqual(pruned.metadata, { pruned: true });
});

test("pruned content falls back to the plain notice for non-object content", () => {
  assert.equal(buildPrunedToolContent("plain text"), PRUNED_TOOL_OUTPUT_NOTICE);
  assert.equal(buildPrunedToolContent("[1,2]"), PRUNED_TOOL_OUTPUT_NOTICE);
  assert.equal(buildPrunedToolContent(null), PRUNED_TOOL_OUTPUT_NOTICE);
});

test("applying pruning never mutates the stored messages", () => {
  const original = toolResult("t1", "c1", "secret output", { prunedOutput: true });
  const untouched = [toolResult("t2", "c2", "kept")];
  assert.equal(applyPrunedToolOutputs(untouched), untouched);
  const [applied] = applyPrunedToolOutputs([original]);
  assert.doesNotMatch(applied.content ?? "", /secret output/);
  assert.match(original.content ?? "", /secret output/);
});

// ---------------------------------------------------------------------------
// Integration with SessionManager
// ---------------------------------------------------------------------------

/** ~15k estimated tokens per output. */
const BIG = "x".repeat(50_000);

function longSession(): SessionMessage[] {
  const calls = ["c1", "c2", "c3", "c4", "c5", "c6"];
  return [
    msg("u1", "user", "read the whole project"),
    assistantCalling("a1", calls),
    ...calls.map((callId, index) => toolResult(`t${index + 1}`, callId, `${callId}-start ${BIG}`)),
    msg("u2", "user", "now fix the bug"),
    msg("a2", "assistant", "Looking at it."),
    msg("u3", "user", "continue"),
  ];
}

function fixture(history: SessionMessage[], toolOutputPruning?: boolean) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "deepcode-pruning-"));
  directories.push(root);
  process.env.HOME = root;
  process.env.USERPROFILE = root;
  const requests: any[] = [];
  const settings = { model: "test-model", contextWindow: 1_000_000, autoCompactWindow: 800_000, toolOutputPruning };
  const manager = new SessionManager({
    projectRoot: root,
    createOpenAIClient: () => ({
      model: settings.model,
      thinkingEnabled: false,
      client: {
        chat: {
          completions: {
            create: async (request: any) => {
              requests.push(JSON.parse(JSON.stringify(request)));
              return {
                choices: [{ message: { content: "ok" }, finish_reason: "stop" }],
                usage: { prompt_tokens: 1000, completion_tokens: 1, total_tokens: 1001 },
              };
            },
          },
        },
      } as any,
    }),
    getResolvedSettings: () => settings as any,
    renderMarkdown: (text) => text,
    onAssistantMessage: () => undefined,
  });
  const internal = manager as any;
  internal.saveSessionMessages(SESSION, history);
  return {
    requests,
    read: () => manager.listSessionMessages(SESSION),
    run: () => internal.requestSessionCompletion(SESSION, new AbortController().signal, 0),
  };
}

function toolContents(request: any): Map<string, string> {
  return new Map(
    request.messages
      .filter((message: any) => message.role === "tool")
      .map((message: any) => [message.tool_call_id, message.content])
  );
}

test("old tool output is replaced in the request while the stored content is kept", async () => {
  const f = fixture(longSession());
  await f.run();

  const sent = toolContents(f.requests[0]);
  // Newest outputs fill the 40k protect window; the three oldest are pruned.
  for (const callId of ["c1", "c2", "c3"]) {
    assert.match(sent.get(callId) ?? "", new RegExp(PRUNED_TOOL_OUTPUT_NOTICE.replace(/[.[\]]/g, "\\$&")));
    assert.doesNotMatch(sent.get(callId) ?? "", /xxxx/);
  }
  for (const callId of ["c4", "c5", "c6"]) {
    assert.match(sent.get(callId) ?? "", new RegExp(`${callId}-start x+`));
  }
  // Every tool call still has its paired result.
  assert.equal(sent.size, 6);

  const stored = f.read();
  for (const id of ["t1", "t2", "t3"]) {
    const message = stored.find((item) => item.id === id)!;
    assert.equal(message.meta?.prunedOutput, true);
    assert.match(message.content ?? "", /xxxx/, "stored content must stay intact for the UI and history");
  }
  for (const id of ["t4", "t5", "t6"]) {
    assert.equal(stored.find((item) => item.id === id)!.meta?.prunedOutput, undefined);
  }
});

test("pruning is stable across requests so the prompt prefix can be cached", async () => {
  const f = fixture(longSession());
  await f.run();
  const afterFirst = f.read();
  await f.run();

  assert.deepEqual(f.read(), afterFirst, "a second request must not prune again");
  assert.deepEqual(f.requests[1].messages, f.requests[0].messages);
});

test("pruned requests are smaller than unpruned ones", async () => {
  const pruned = fixture(longSession());
  await pruned.run();
  const disabled = fixture(longSession(), false);
  await disabled.run();
  const size = (request: any) => JSON.stringify(request.messages).length;
  assert.ok(
    size(pruned.requests[0]) < size(disabled.requests[0]) / 1.9,
    `expected roughly half: ${size(pruned.requests[0])} vs ${size(disabled.requests[0])}`
  );
});

test("toolOutputPruning: false disables pruning", async () => {
  const f = fixture(longSession(), false);
  await f.run();
  for (const content of toolContents(f.requests[0]).values()) {
    assert.match(content, /xxxx/);
  }
  assert.ok(f.read().every((message) => !message.meta?.prunedOutput));
});
