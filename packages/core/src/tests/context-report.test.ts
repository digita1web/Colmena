import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SessionManager, type SessionMessage } from "../session";
import { buildContextReport, CONTEXT_CATEGORIES } from "../common/context-report";
import { buildPrunedToolContent } from "../common/tool-output-pruning";

const SESSION = "context-test";
const directories: string[] = [];
const originalHome = process.env.HOME;
const originalUserProfile = process.env.USERPROFILE;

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

const byLength = {
  estimateMessage: (message: SessionMessage) => message.content?.length ?? 0,
  estimateToolContent: (content: string | null) => content?.length ?? 0,
  prunedContent: () => "cut",
  compactionThreshold: 1000,
  contextWindow: 5000,
  lastPromptTokens: null,
};

test("messages are grouped by what they are", () => {
  const report = buildContextReport({
    ...byLength,
    toolDefinitionTokens: 7,
    messages: [
      msg("s", "system", "sys"),
      msg("skill", "system", "skill text", { meta: { skill: { name: "a", path: "/a", description: "d" } } }),
      msg("sum", "user", "summary!", { meta: { isSummary: true } }),
      msg("u", "user", "hello"),
      msg("a", "assistant", "answer"),
      msg("t", "tool", "tool output"),
      msg("old", "user", "compacted away", { compacted: true }),
    ],
  });
  assert.deepEqual(report.categories, {
    systemPrompt: 3,
    toolDefinitions: 7,
    skills: 10,
    summary: 8,
    user: 5,
    assistant: 6,
    toolResults: 11,
  });
  assert.equal(report.total, 3 + 7 + 10 + 8 + 5 + 6 + 11);
  assert.equal(Object.keys(report.categories).length, CONTEXT_CATEGORIES.length);
});

test("pruned tool results count their notice and report the tokens saved", () => {
  const report = buildContextReport({
    ...byLength,
    toolDefinitionTokens: 0,
    messages: [msg("t1", "tool", "x".repeat(100), { meta: { prunedOutput: true } }), msg("t2", "tool", "kept")],
  });
  assert.equal(report.categories.toolResults, 3 + 4);
  assert.equal(report.prunedMessages, 1);
  assert.equal(report.prunedTokens, 97);
});

test("the session context report matches what pruning sends and reads limits from settings", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "deepcode-context-"));
  directories.push(root);
  process.env.HOME = root;
  process.env.USERPROFILE = root;
  const manager = new SessionManager({
    projectRoot: root,
    createOpenAIClient: () => ({ model: "deepseek-flash", thinkingEnabled: false, client: null as any }),
    getResolvedSettings: () => ({ model: "deepseek-flash", contextWindow: 1_048_576, autoCompactWindow: 209_715 }),
    renderMarkdown: (text) => text,
    onAssistantMessage: () => undefined,
  });
  const big = JSON.stringify({ ok: true, name: "read", output: "x".repeat(10_000) });
  (manager as any).saveSessionMessages(SESSION, [
    msg("u", "user", "read it"),
    msg("a", "assistant", "", {
      messageParams: { tool_calls: [{ id: "c1", type: "function", function: { name: "read", arguments: "{}" } }] },
    }),
    msg("t", "tool", big, { messageParams: { tool_call_id: "c1" }, meta: { prunedOutput: true } }),
  ]);

  const report = manager.getSessionContextReport(SESSION);
  assert.equal(report.compactionThreshold, 209_715);
  assert.equal(report.contextWindow, 1_048_576);
  assert.equal(report.prunedMessages, 1);
  assert.ok(report.prunedTokens > 2_500, `saved ${report.prunedTokens}`);
  assert.ok(report.categories.toolDefinitions > 0, "tool definitions are part of every request");
  assert.ok(report.categories.toolResults < 200, "the pruned notice is small");
  assert.equal(report.lastPromptTokens, null);
  assert.equal(buildPrunedToolContent(big).includes("x".repeat(100)), false);
});
