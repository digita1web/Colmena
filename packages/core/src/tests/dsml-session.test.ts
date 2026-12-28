import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SessionManager } from "../session";
import { DEFAULT_SUBAGENTS } from "../common/subagent";
import { DEFAULT_QUALITY_GATE } from "../common/quality-gate";
import { DEFAULT_VERIFICATION_GATE } from "../common/verification-gate";

/** A session whose model answers with `replies` in order: text that may carry DSML. */
async function session(t: TestContext, replies: Array<{ content: string; reasoning_content?: string }>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-dsml-"));
  const project = path.join(root, "project");
  fs.mkdirSync(project, { recursive: true });
  const manager = new SessionManager({
    projectRoot: project,
    createOpenAIClient: () => ({ client: {} as any, model: "deepseek-flash", thinkingEnabled: false }),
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
  let index = 0;
  internal.requestSessionCompletion = async () => ({
    choices: [{ message: replies[Math.min(index++, replies.length - 1)] }],
  });
  const id = await manager.createSession({ text: "list files" });
  return { requests: index, messages: manager.listSessionMessages(id) };
}

const dsml = (command: string) =>
  `<｜DSML｜tool_calls>\n<｜DSML｜invoke name="bash">\n<｜DSML｜parameter name="command" string="true">${command}</｜DSML｜parameter>\n<｜DSML｜parameter name="description" string="true">list</｜DSML｜parameter>\n<｜DSML｜parameter name="sideEffects" string="false">["read-in-cwd"]</｜DSML｜parameter>\n</｜DSML｜invoke>\n</｜DSML｜tool_calls>`;

test("a tool call that reached Colmena as DSML text runs as a normal call", async (t) => {
  const run = await session(t, [{ content: `Let me look. ${dsml("echo from-dsml")}` }, { content: "done" }]);
  const tool = run.messages.find((m) => m.role === "tool");
  assert.ok(tool, "the call ran");
  assert.match(String(tool!.content), /from-dsml/);
  const assistant = run.messages.find((m) => m.role === "assistant");
  assert.doesNotMatch(String(assistant!.content ?? ""), /DSML/, "the markup is not shown as text");
});

test("one written inside the reasoning runs too", async (t) => {
  const run = await session(t, [
    { content: "", reasoning_content: `I will list. ${dsml("echo from-thinking")}` },
    { content: "done" },
  ]);
  assert.match(String(run.messages.find((m) => m.role === "tool")?.content ?? ""), /from-thinking/);
});

test("half a call runs nothing and the model is asked to repeat it", async (t) => {
  const cut = '<｜DSML｜invoke name="bash">\n<｜DSML｜parameter name="command" string="true">rm -rf';
  const run = await session(t, [{ content: cut }, { content: "done" }]);
  assert.equal(run.messages.filter((m) => m.role === "tool").length, 0, "nothing ran");
  assert.ok(run.messages.some((m) => /cut short, so nothing ran/.test(String(m.content ?? ""))));
  assert.equal(run.requests, 2);
});
