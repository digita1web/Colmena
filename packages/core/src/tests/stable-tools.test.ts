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
 * DeepSeek bills the whole conversation again when the tool list changes (measured: about 30 times
 * the cost of that request in a long session; docs/investigacion/trabajos-grandes.md). These tests
 * check that a session keeps its tool list until re-caching is cheap or the user asked for it.
 */
function fixture(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-tools-"));
  const project = path.join(root, "project");
  fs.mkdirSync(project, { recursive: true });
  const toolNames: string[][] = [];
  const notices: string[] = [];
  const client = {
    chat: {
      completions: {
        create: async (request: any) => {
          if (request?.response_format?.type === "json_object") {
            return { choices: [{ message: { content: JSON.stringify({ skillNames: [] }) } }] };
          }
          toolNames.push((request.tools ?? []).map((tool: any) => tool.function.name));
          return {
            choices: [{ message: { content: "ok" } }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          };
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
      thinkingEnabled: false,
    }),
    getResolvedSettings: () => ({
      model: "deepseek-flash",
      history: { persistence: "none", maxBytes: 0 },
      subagents: { ...DEFAULT_SUBAGENTS, enabled: false },
      qualityGate: { ...DEFAULT_QUALITY_GATE, enabled: false },
      verificationGate: { ...DEFAULT_VERIFICATION_GATE, enabled: false },
    }),
    renderMarkdown: (text) => text,
    onAssistantMessage: (message) => notices.push(String(message.content ?? "")),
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
  const connectorTool = (name: string) => ({
    type: "function",
    function: { name, description: "A connector tool.", parameters: { type: "object", properties: {} } },
  });
  // Colmena's own tools can still change mid-session (here: AskUserQuestion goes away, as when a
  // session turns non-interactive; in real use, a new custom agent changes the Agent tool).
  const original = internal.getPromptToolOptions.bind(internal);
  const changeOwnTools = () => {
    internal.getPromptToolOptions = () => ({ ...original(), nonInteractive: true });
  };
  return { manager, internal, toolNames, notices, connectorTool, changeOwnTools };
}

const long = "Contexto del proyecto. ".repeat(4000); // well over 8000 tokens
const ASK = "AskUserQuestion";

test("a connector connecting mid-session never changes the tool list: its tools go to the library", async (t) => {
  const f = fixture(t);
  const id = await f.manager.createSession({ text: long });
  f.internal.mcpToolDefinitions = [f.connectorTool("mcp__github__create_issue")];
  await f.manager.replySession(id, { text: "second turn" });
  assert.deepEqual(f.toolNames[1], f.toolNames[0]);
  assert.ok(!f.toolNames[1]!.some((name) => name.startsWith("mcp__")));
  assert.equal(
    f.notices.some((text) => /Tools: Colmena's tool list|Herramientas: la lista de herramientas/.test(text)),
    false,
    "nothing waits"
  );
});

test("in a long conversation a change to Colmena's own tools waits, so the conversation is not billed again", async (t) => {
  const f = fixture(t);
  const id = await f.manager.createSession({ text: long });
  f.changeOwnTools();
  await f.manager.replySession(id, { text: "second turn" });
  assert.deepEqual(f.toolNames[1], f.toolNames[0], "the tool list stays the same");
  assert.ok(
    f.notices.some((text) => /Tools: Colmena's tool list|Herramientas: la lista de herramientas/.test(text)),
    "the user is told once"
  );
  await f.manager.replySession(id, { text: "third turn" });
  assert.deepEqual(f.toolNames[2], f.toolNames[0]);
  assert.equal(
    f.notices.filter((text) => /Tools: Colmena's tool list|Herramientas: la lista de herramientas/.test(text)).length,
    1
  );
});

test("a change the user makes, or a compaction, lets the new list in", async (t) => {
  const f = fixture(t);
  const id = await f.manager.createSession({ text: long });
  f.changeOwnTools();
  f.internal.allowToolRefreshEverywhere();
  await f.manager.replySession(id, { text: "after a change I made" });
  assert.ok(!f.toolNames[1]!.includes(ASK));

  const g = fixture(t);
  const other = await g.manager.createSession({ text: long });
  g.changeOwnTools();
  await g.manager.replySession(other, { text: "held" });
  assert.ok(g.toolNames[1]!.includes(ASK));
  g.internal.toolRefreshAllowed.add(other); // what a finished compaction does
  await g.manager.replySession(other, { text: "after compaction" });
  assert.ok(!g.toolNames[2]!.includes(ASK));
});

test("in a short conversation the new list applies at once: re-caching it costs almost nothing", async (t) => {
  const f = fixture(t);
  const id = await f.manager.createSession({ text: "hola" });
  f.changeOwnTools();
  await f.manager.replySession(id, { text: "second" });
  assert.ok(!f.toolNames[1]!.includes(ASK));
  assert.equal(
    f.notices.some((text) => /Tools: Colmena's tool list|Herramientas: la lista de herramientas/.test(text)),
    false
  );
});

test("each session keeps its own list", async (t) => {
  const f = fixture(t);
  const first = await f.manager.createSession({ text: long });
  f.changeOwnTools();
  await f.manager.createSession({ text: "new session" });
  assert.ok(!f.toolNames.at(-1)!.includes(ASK), "a new session starts with the current tools");
  await f.manager.replySession(first, { text: "back to the first" });
  assert.ok(f.toolNames.at(-1)!.includes(ASK), "the long one keeps its list");
});
