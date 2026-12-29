import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SessionManager, type SessionManagerOptions, type SessionMessage } from "../session";
import { DEFAULT_SUBAGENTS } from "../common/subagent";
import { DEFAULT_QUALITY_GATE } from "../common/quality-gate";
import { DEFAULT_VERIFICATION_GATE } from "../common/verification-gate";

type Message = { content: string; tool_calls?: unknown[] };

/**
 * The parent session and its "work" subagent both run for real; only the model's answers are scripted.
 * Writing in the project needs the user's permission (write-in-cwd asks).
 */
async function bridge(
  t: TestContext,
  childAnswers: (file: string) => Message[],
  options: { askScopes?: Array<"write-in-cwd"> } = { askScopes: ["write-in-cwd"] }
) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-agent-bridge-"));
  const project = path.join(root, "project");
  fs.mkdirSync(project, { recursive: true });
  const file = path.join(project, "added.ts");
  const settings = () => ({
    model: "deepseek-flash",
    history: { persistence: "none" as const, maxBytes: 0 },
    subagents: DEFAULT_SUBAGENTS,
    permissions: {
      allow: [],
      deny: [],
      ask: options.askScopes ?? [],
      defaultMode: "allowAll" as const,
      addWorkingDirs: [],
    },
    qualityGate: { ...DEFAULT_QUALITY_GATE, enabled: false },
    verificationGate: { ...DEFAULT_VERIFICATION_GATE, enabled: false },
  });
  const quiet = (manager: SessionManager, storage: string) => {
    const internal = manager as any;
    internal.getProjectStorage = () => ({
      projectCode: "test",
      projectDir: storage,
      sessionsIndexPath: path.join(storage, "sessions-index.json"),
    });
    internal.maybeGenerateSessionTitle = () => {};
    manager.listSkills = async () => [];
    return internal;
  };
  const parent = new SessionManager({
    projectRoot: project,
    createOpenAIClient: () => ({ client: {} as any, model: "deepseek-flash", thinkingEnabled: false }),
    getResolvedSettings: settings,
    renderMarkdown: (text) => text,
    onAssistantMessage: () => {},
  });
  t.after(() => {
    parent.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const internal = quiet(parent, path.join(root, "storage"));
  const children: Array<{ disposed: boolean }> = [];
  const childScript = childAnswers(file);
  internal.createSubagentManager = (options: SessionManagerOptions) => {
    const child = new SessionManager(options);
    const childInternal = quiet(child, path.join(root, "child-storage"));
    let call = 0;
    childInternal.requestSessionCompletion = async () => ({
      choices: [{ message: childScript[Math.min(call++, childScript.length - 1)] }],
    });
    const record = { disposed: false };
    children.push(record);
    const dispose = child.dispose.bind(child);
    child.dispose = () => {
      record.disposed = true;
      dispose();
    };
    return child;
  };
  const activate = internal.runSessionIterations;
  internal.runSessionIterations = async () => {};
  const id = await parent.createSession({ text: "add a file" });
  internal.runSessionIterations = activate;
  let parentCall = 0;
  internal.requestSessionCompletion = async () => {
    parentCall += 1;
    const message: Message =
      parentCall === 1
        ? {
            content: "",
            tool_calls: [
              {
                id: "agent-call",
                type: "function",
                function: {
                  name: "Agent",
                  arguments: JSON.stringify({ description: "add the file", prompt: "Add added.ts.", mode: "work" }),
                },
              },
            ],
          }
        : { content: "done" };
    return { choices: [{ message }] };
  };
  const toolMessage = () =>
    parent.listSessionMessages(id).find((message: SessionMessage) => message.role === "tool")?.content ?? "";
  return { parent, internal, id, file, children, toolMessage };
}

const writeThenAnswer = (file: string): Message[] => [
  {
    content: "",
    tool_calls: [
      {
        id: "write-call",
        type: "function",
        function: { name: "write", arguments: JSON.stringify({ file_path: file, content: "export {};\n" }) },
      },
    ],
  },
  { content: "Done: wrote added.ts, or reported that it was refused." },
];

test("a work subagent's permission request reaches the user through the parent's turn, and approving resumes it", async (t) => {
  const b = await bridge(t, writeThenAnswer);
  await b.parent.activateSession(b.id);

  const waiting = b.parent.getSession(b.id);
  assert.equal(waiting?.status, "ask_permission");
  assert.equal(waiting?.askPermissions?.length, 1);
  const [request] = waiting!.askPermissions!;
  assert.equal(request.toolCallId, "agent-call", "answered as the parent's pending Agent call");
  assert.equal(request.name, "write");
  assert.deepEqual(request.scopes, ["write-in-cwd"]);
  assert.match(request.description ?? "", /add the file/, "the subagent is named");
  assert.equal(fs.existsSync(b.file), false, "nothing was written before the answer");
  assert.equal(b.children[0]?.disposed, false, "the subagent waits, alive");

  await b.parent.replySession(b.id, { permissions: [{ toolCallId: "agent-call", permission: "allow" }] });

  assert.equal(fs.readFileSync(b.file, "utf8").replace(/\r\n/g, "\n"), "export {};\n");
  assert.match(b.toolMessage(), /count as yours/);
  assert.equal(b.parent.getSession(b.id)?.status, "completed");
  assert.equal(b.children.length, 1, "the same subagent went on; none was started again");
  assert.equal(b.children[0]?.disposed, true);
});

test("denying refuses only that action: the subagent goes on and answers", async (t) => {
  const b = await bridge(t, writeThenAnswer);
  await b.parent.activateSession(b.id);
  await b.parent.replySession(b.id, { permissions: [{ toolCallId: "agent-call", permission: "deny" }] });

  assert.equal(fs.existsSync(b.file), false);
  assert.match(b.toolMessage(), /Done: wrote added.ts, or reported that it was refused/);
  assert.equal(b.parent.getSession(b.id)?.status, "completed");
  assert.equal(b.children[0]?.disposed, true);
});

test("stopping the session while the request waits stops the paused subagent", async (t) => {
  const b = await bridge(t, writeThenAnswer);
  await b.parent.activateSession(b.id);
  assert.equal(b.internal.pausedWorkers.size, 1);
  b.parent.interruptSession(b.id);
  assert.equal(b.internal.pausedWorkers.size, 0);
  assert.equal(b.children[0]?.disposed, true);
});

test("an answer for a subagent that no longer exists (Colmena restarted) is reported, not run again", async (t) => {
  const b = await bridge(t, writeThenAnswer);
  await b.parent.activateSession(b.id);
  // As after a restart: the paused subagent lived only in memory.
  b.internal.pausedWorkers.clear();
  await b.parent.replySession(b.id, { permissions: [{ toolCallId: "agent-call", permission: "allow" }] });

  assert.equal(fs.existsSync(b.file), false);
  assert.match(b.toolMessage(), /stopped while it waited for the user's permission/);
  assert.equal(b.children.length, 1, "no new subagent was started");
});

test("in Ask mode a work subagent asks before writing, even when the settings allow everything", async (t) => {
  const b = await bridge(t, writeThenAnswer, { askScopes: [] });
  b.parent.setAskBeforeChanges(true);
  await b.parent.activateSession(b.id);
  const waiting = b.parent.getSession(b.id);
  assert.equal(waiting?.status, "ask_permission", "the subagent inherits the agent's Ask mode");
  assert.ok(waiting?.askPermissions?.[0]?.scopes.includes("write-in-cwd"));
  assert.equal(fs.existsSync(b.file), false);
});

test("without Ask mode and with everything allowed, the same subagent writes without asking", async (t) => {
  const b = await bridge(t, writeThenAnswer, { askScopes: [] });
  await b.parent.activateSession(b.id);
  assert.equal(b.parent.getSession(b.id)?.status, "completed");
  assert.ok(fs.existsSync(b.file));
});

test("plan mode changes no files: a work subagent is refused there", async (t) => {
  const b = await bridge(t, writeThenAnswer, { askScopes: [] });
  b.internal.updateSessionEntry(b.id, (entry: Record<string, unknown>) => ({ ...entry, planMode: true }));
  await b.parent.activateSession(b.id).catch(() => {});
  assert.equal(b.children.length, 0, "no subagent was started");
  assert.match(b.toolMessage(), /Plan mode changes no files/);
  assert.equal(fs.existsSync(b.file), false);
});
