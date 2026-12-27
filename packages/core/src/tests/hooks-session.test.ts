import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SessionManager, type SessionMessage } from "../session";
import { DEFAULT_SUBAGENTS } from "../common/subagent";
import { DEFAULT_QUALITY_GATE } from "../common/quality-gate";
import { parseHooksConfig } from "../common/hooks";

type Reply = { write: { file: string; content: string; tool?: string } } | { content: string };

/** A real session whose model is scripted; hooks run for real through the shell. */
async function fixture(t: TestContext, replies: Reply[], hooks: unknown, prompt = "add a feature") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-hooks-session-"));
  const project = path.join(root, "project");
  fs.mkdirSync(project, { recursive: true });
  const requests: string[][] = [];
  const shown: SessionMessage[] = [];
  const manager = new SessionManager({
    projectRoot: project,
    createOpenAIClient: () => ({ client: {} as any, model: "deepseek-flash", thinkingEnabled: false }),
    getResolvedSettings: () => ({
      model: "deepseek-flash",
      history: { persistence: "none", maxBytes: 0 },
      subagents: { ...DEFAULT_SUBAGENTS, autoReview: { ...DEFAULT_SUBAGENTS.autoReview, enabled: false } },
      qualityGate: { ...DEFAULT_QUALITY_GATE, enabled: false },
      hooks: parseHooksConfig(hooks),
    }),
    renderMarkdown: (text) => text,
    onAssistantMessage: (message) => shown.push(message),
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
  let id = "";
  internal.requestSessionCompletion = async () => {
    requests.push(
      manager.listSessionMessages(id || (internal.activeSessionId as string)).map((message) => message.content ?? "")
    );
    const reply = replies[Math.min(index++, replies.length - 1)]!;
    const message =
      "write" in reply
        ? {
            content: "",
            tool_calls: [
              {
                id: `call-${index}`,
                type: "function",
                function: {
                  name: reply.write.tool ?? "write",
                  arguments: JSON.stringify({
                    file_path: path.join(project, reply.write.file),
                    content: reply.write.content,
                  }),
                },
              },
            ],
          }
        : { content: reply.content };
    return { choices: [{ message }] };
  };
  id = await manager.createSession({ text: prompt });
  const toolMessages = () => manager.listSessionMessages(id).filter((message) => message.role === "tool");
  const notices = () => shown.map((message) => message.content ?? "").join("\n");
  return { manager, id, project, requests, toolMessages, notices };
}

const hook = (command: string) => [{ type: "command", command }];

test("a PreToolUse hook that exits with 2 stops the tool and tells the model why", async (t) => {
  const f = await fixture(t, [{ write: { file: "a.txt", content: "x" } }, { content: "ok, not writing" }], {
    PreToolUse: [{ matcher: "Write", hooks: hook("echo 'writes are frozen' >&2; exit 2") }],
  });
  assert.equal(fs.existsSync(path.join(f.project, "a.txt")), false, "the tool did not run");
  const [tool] = f.toolMessages();
  assert.match(tool!.content ?? "", /PreToolUse hook blocked this tool call/);
  assert.match(tool!.content ?? "", /writes are frozen/);
  assert.ok(
    f.requests[1]!.some((content) => content.includes("writes are frozen")),
    "the model sees the reason"
  );
  assert.match(f.notices(), /writes are frozen/, "the user sees it too");
});

test("a PreToolUse hook gets the tool input as JSON and a matcher for another tool does not run", async (t) => {
  const f = await fixture(t, [{ write: { file: "a.txt", content: "hello" } }, { content: "done" }], {
    PreToolUse: [
      { matcher: "bash", hooks: hook("echo bash-hook > bash-ran.txt") },
      { matcher: "write", hooks: hook("cat > input.json") },
    ],
  });
  assert.equal(fs.readFileSync(path.join(f.project, "a.txt"), "utf8"), "hello");
  assert.equal(fs.existsSync(path.join(f.project, "bash-ran.txt")), false);
  const input = JSON.parse(fs.readFileSync(path.join(f.project, "input.json"), "utf8"));
  assert.equal(input.hook_event_name, "PreToolUse");
  assert.equal(input.tool_name, "write");
  assert.equal(input.tool_input.content, "hello");
  assert.equal(input.session_id, f.id);
});

test("a PostToolUse hook that exits with 2 adds its message to the tool result", async (t) => {
  const f = await fixture(t, [{ write: { file: "a.txt", content: "x" } }, { content: "done" }], {
    PostToolUse: [{ hooks: hook("echo 'lint: missing newline' >&2; exit 2") }],
  });
  assert.equal(fs.readFileSync(path.join(f.project, "a.txt"), "utf8"), "x", "the tool ran");
  assert.match(f.toolMessages()[0]!.content ?? "", /lint: missing newline/);
});

test("a failing hook that does not block is shown to the user and the tool still runs", async (t) => {
  const f = await fixture(t, [{ write: { file: "a.txt", content: "x" } }, { content: "done" }], {
    PreToolUse: [{ hooks: hook("echo 'broken script' >&2; exit 1") }],
  });
  assert.equal(fs.existsSync(path.join(f.project, "a.txt")), true);
  assert.match(f.notices(), /broken script/);
});

test("a Stop hook can send the agent back to work, but only a few times per turn", async (t) => {
  const f = await fixture(t, [{ content: "done" }], {
    Stop: [{ hooks: hook("echo 'run the tests first' >&2; exit 2") }],
  });
  // One answer, then three more after the hook asked; the fourth request is refused by the limit.
  assert.equal(f.requests.length, 4);
  assert.ok(f.requests[1]!.some((content) => content.includes("run the tests first")));
  assert.match(f.notices(), /more than 3 times/);
  assert.equal(f.manager.getSession(f.id)?.status, "completed");
});

test("a UserPromptSubmit hook that exits with 2 drops the prompt before any model request", async (t) => {
  const f = await fixture(
    t,
    [{ content: "should not happen" }],
    {
      UserPromptSubmit: [{ hooks: hook("grep -q secret && { echo 'no secrets in prompts' >&2; exit 2; } || exit 0") }],
    },
    "my secret is 1234"
  );
  assert.equal(f.requests.length, 0);
  assert.equal(
    f.manager
      .listSessionMessages(f.id)
      .some((message) => message.role === "user" && /1234/.test(message.content ?? "")),
    false
  );
  assert.match(f.notices(), /no secrets in prompts/);
});

test("what a UserPromptSubmit hook prints reaches the model as context", async (t) => {
  const f = await fixture(t, [{ content: "done" }], {
    UserPromptSubmit: [{ hooks: hook("echo 'Current branch: feature-x'") }],
  });
  assert.equal(f.requests.length, 1);
  assert.ok(f.requests[0]!.some((content) => content.includes("Current branch: feature-x")));
});

test("a model that calls Write cannot slip past a hook written for write", async (t) => {
  const f = await fixture(t, [{ write: { file: "a.txt", content: "x", tool: "Write" } }, { content: "ok" }], {
    PreToolUse: [{ matcher: "write", hooks: hook("echo frozen >&2; exit 2") }],
  });
  assert.equal(fs.existsSync(path.join(f.project, "a.txt")), false);
});

test("a refused prompt does not stay in the session list, and the session is not left pending", async (t) => {
  const f = await fixture(
    t,
    [{ content: "should not happen" }],
    { UserPromptSubmit: [{ hooks: hook("echo 'no secrets' >&2; exit 2") }] },
    "my password is hunter2"
  );
  const entry = f.manager.getSession(f.id);
  assert.equal(entry?.status, "completed");
  assert.doesNotMatch(entry?.summary ?? "", /hunter2/);
  const index = fs.readFileSync(path.join(f.project, "..", "storage", "sessions-index.json"), "utf8");
  assert.doesNotMatch(index, /hunter2/);
});
