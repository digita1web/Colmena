import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SessionManager } from "../session";
import { DEFAULT_SUBAGENTS } from "../common/subagent";
import { DEFAULT_QUALITY_GATE } from "../common/quality-gate";
import { DEFAULT_VERIFICATION_GATE } from "../common/verification-gate";

const connector = [
  {
    type: "function",
    function: {
      name: "mcp__github__create_issue",
      description: "Create a new issue in a GitHub repository.",
      parameters: {
        type: "object",
        properties: { repo: { type: "string" }, title: { type: "string" } },
        required: ["repo", "title"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "mcp__slack__post_message",
      description: "Post to Slack.",
      parameters: { type: "object", properties: {} },
    },
  },
];

/** A session with a fake DeepSeek client (`replies`, in order) and a fake connector manager. */
async function session(t: TestContext, replies: unknown[], permissions?: any) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-library-"));
  const project = path.join(root, "project");
  fs.mkdirSync(project, { recursive: true });
  const requests: any[] = [];
  const executed: Array<{ name: string; args: unknown }> = [];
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
      thinkingEnabled: false,
    }),
    getResolvedSettings: () => ({
      model: "deepseek-flash",
      history: { persistence: "none", maxBytes: 0 },
      subagents: { ...DEFAULT_SUBAGENTS, enabled: false },
      qualityGate: { ...DEFAULT_QUALITY_GATE, enabled: false },
      verificationGate: { ...DEFAULT_VERIFICATION_GATE, enabled: false },
      ...(permissions ? { permissions } : {}),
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
  const mcp = internal.mcpManager;
  mcp.getMcpToolDefinitions = () => connector;
  mcp.isMcpTool = (name: string) => connector.some((item) => item.function.name === name);
  mcp.toolNeedsApproval = () => false;
  mcp.executeMcpTool = async (name: string, args: unknown) => {
    executed.push({ name, args });
    return { ok: true, name, output: "issue #7 created" };
  };
  internal.mcpToolDefinitions = connector;
  const id = await manager.createSession({ text: "open an issue" });
  return { requests, executed, manager, id };
}

const call = (id: string, name: string, args: unknown) => ({
  content: "",
  tool_calls: [{ id, type: "function", function: { name, arguments: JSON.stringify(args) } }],
});

test("the model finds a connector tool with ToolSearch and runs it with CallTool; the tool list never changes", async (t) => {
  const run = await session(t, [
    call("s1", "ToolSearch", { query: "create github issue" }),
    call("c1", "CallTool", { name: "mcp__github__create_issue", arguments: { repo: "a/b", title: "Bug" } }),
    { content: "done" },
  ]);
  assert.equal(run.requests.length, 3);
  const lists = run.requests.map((request) => JSON.stringify(request.tools));
  assert.ok(
    lists.every((list) => list === lists[0]),
    "the same tool list in every request"
  );
  const names = run.requests[0].tools.map((tool: any) => tool.function.name);
  assert.ok(names.includes("ToolSearch") && names.includes("CallTool"));
  assert.ok(!names.some((name: string) => name.startsWith("mcp__")), "connector tools are not in the list");
  // The model was told which connectors exist, in a message, and the search returned the schema.
  const second = run.requests[1].messages as any[];
  assert.ok(
    second.some((message) =>
      /Tool library: these connectors are connected[\s\S]*github \(1 tool\)/.test(String(message.content))
    )
  );
  const searchResult = second.find((message) => message.role === "tool" && message.tool_call_id === "s1");
  assert.match(String(searchResult?.content), /mcp__github__create_issue[\s\S]*repo[\s\S]*title/);
  // The real connector tool ran, with the arguments the model gave.
  assert.deepEqual(run.executed, [{ name: "mcp__github__create_issue", args: { repo: "a/b", title: "Bug" } }]);
  const result = (run.requests[2].messages as any[]).find(
    (message) => message.role === "tool" && message.tool_call_id === "c1"
  );
  assert.match(String(result?.content), /issue #7 created/);
});

test("CallTool goes through the connector permission: with it denied, nothing runs", async (t) => {
  const run = await session(
    t,
    [
      call("c1", "CallTool", { name: "mcp__github__create_issue", arguments: { repo: "a/b", title: "x" } }),
      { content: "ok" },
    ],
    { allow: [], deny: ["mcp"], ask: [], defaultMode: "allowAll", addWorkingDirs: [] }
  );
  assert.deepEqual(run.executed, [], "a denied connector tool does not run through CallTool");
  const result = (run.requests.at(-1).messages as any[]).find((message) => message.tool_call_id === "c1");
  assert.match(String(result?.content), /denied|not allowed|permission/i, String(result?.content));
});

test("CallTool cannot run Colmena's own tools or an unknown name", async (t) => {
  const marker = path.join(os.tmpdir(), `colmena-calltool-${process.pid}`);
  t.after(() => fs.rmSync(marker, { force: true }));
  const run = await session(t, [
    call("c1", "CallTool", {
      name: "bash",
      arguments: { command: `touch ${marker}`, description: "x", sideEffects: ["write-out-cwd"] },
    }),
    call("c2", "CallTool", { name: "mcp__nope__missing", arguments: {} }),
    { content: "ok" },
  ]);
  assert.equal(fs.existsSync(marker), false, "bash did not run through CallTool");
  assert.deepEqual(run.executed, []);
  const messages = run.requests.at(-1).messages as any[];
  assert.match(
    String(messages.find((m) => m.tool_call_id === "c1")?.content),
    /CallTool runs only tools from the tool library/
  );
  assert.match(String(messages.find((m) => m.tool_call_id === "c2")?.content), /Unknown tool|not connected|unknown/i);
});
