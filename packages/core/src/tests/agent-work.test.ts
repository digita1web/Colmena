import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SessionManager, type SessionMessage } from "../session";
import { DEFAULT_QUALITY_GATE } from "../common/quality-gate";
import { DEFAULT_VERIFICATION_GATE } from "../common/verification-gate";

/** A subagent's own manager, run for real with scripted model answers. */
async function subagent(
  t: TestContext,
  options: { canEdit: boolean; defaultMode: "allowAll" | "askAll"; seen?: string[] }
) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-agent-work-"));
  const project = path.join(root, "project");
  fs.mkdirSync(project, { recursive: true });
  const manager = new SessionManager({
    projectRoot: project,
    createOpenAIClient: () => ({ client: {} as any, model: "deepseek-flash", thinkingEnabled: false }),
    getResolvedSettings: () => ({
      model: "deepseek-flash",
      history: { persistence: "none", maxBytes: 0 },
      permissions: { allow: [], deny: [], ask: [], defaultMode: options.defaultMode, addWorkingDirs: [] },
      qualityGate: { ...DEFAULT_QUALITY_GATE, enabled: false },
      verificationGate: { ...DEFAULT_VERIFICATION_GATE, enabled: false },
    }),
    renderMarkdown: (text) => text,
    onAssistantMessage: () => {},
    nonInteractive: true,
    isSubagent: true,
    subagentCanEdit: options.canEdit,
    onSubagentEdit: {
      beforeFileMutation: (filePath) => options.seen?.push(`before ${path.basename(filePath)}`),
      afterFileMutation: (filePath) => options.seen?.push(`after ${path.basename(filePath)}`),
      shellEdits: () => options.seen?.push("shell"),
    },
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
  const activate = internal.runSessionIterations;
  internal.runSessionIterations = async () => {};
  const id = await manager.createSession({ text: "Add src/added.ts." });
  internal.runSessionIterations = activate;
  return { manager, internal, id, project };
}

test("in a work subagent, what would need the user's permission is refused with a clear message, and it goes on", async (t) => {
  const s = await subagent(t, { canEdit: true, defaultMode: "askAll" });
  const file = path.join(s.project, "src", "added.ts");
  let call = 0;
  s.internal.requestSessionCompletion = async () => {
    call += 1;
    const message =
      call === 1
        ? {
            content: "",
            tool_calls: [
              {
                id: "call-1",
                type: "function",
                function: { name: "write", arguments: JSON.stringify({ file_path: file, content: "x\n" }) },
              },
            ],
          }
        : { content: "Could not write src/added.ts: it needs the user's permission." };
    return { choices: [{ message }] };
  };
  await s.manager.activateSession(s.id);

  const entry = s.manager.getSession(s.id);
  assert.equal(entry?.status, "completed", "the subagent did not stop to wait for an answer nobody can give");
  assert.equal(fs.existsSync(file), false, "nothing was written without permission");
  const tool = s.manager.listSessionMessages(s.id).find((message: SessionMessage) => message.role === "tool");
  assert.match(tool?.content ?? "", /needs the user's permission \(write-in-cwd\), and a subagent cannot ask for it/);
});

test("a work subagent's shell commands are not limited to reading; a read-only subagent's are", async (t) => {
  const command = {
    id: "c",
    type: "function",
    function: { name: "bash", arguments: JSON.stringify({ command: "echo x > out.txt" }) },
  };
  const worker = await subagent(t, { canEdit: true, defaultMode: "allowAll" });
  assert.equal(worker.internal.blockWritingCommand(command), null);
  const reader = await subagent(t, { canEdit: false, defaultMode: "allowAll" });
  assert.match(JSON.stringify(reader.internal.blockWritingCommand(command)), /read-only/);
});

test("a work subagent's file edits reach the parent session's bookkeeping, before and after each write", async (t) => {
  const seen: string[] = [];
  const s = await subagent(t, { canEdit: true, defaultMode: "allowAll", seen });
  const file = path.join(s.project, "added.ts");
  let call = 0;
  s.internal.requestSessionCompletion = async () => {
    call += 1;
    const message =
      call === 1
        ? {
            content: "",
            tool_calls: [
              {
                id: "call-1",
                type: "function",
                function: { name: "write", arguments: JSON.stringify({ file_path: file, content: "export {};\n" }) },
              },
            ],
          }
        : { content: "Changed added.ts." };
    return { choices: [{ message }] };
  };
  await s.manager.activateSession(s.id);
  assert.equal(fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n"), "export {};\n");
  assert.deepEqual(seen, ["before added.ts", "after added.ts"]);
});

test("a read-only subagent whose permissions ask gets a refusal and finishes, instead of stopping to wait", async (t) => {
  const s = await subagent(t, { canEdit: false, defaultMode: "askAll" });
  let call = 0;
  s.internal.requestSessionCompletion = async () => {
    call += 1;
    const message =
      call === 1
        ? {
            content: "",
            tool_calls: [
              {
                id: "call-1",
                type: "function",
                function: {
                  name: "bash",
                  arguments: JSON.stringify({
                    command: "git log -1",
                    description: "history",
                    sideEffects: ["query-git-log"],
                  }),
                },
              },
            ],
          }
        : { content: "APPROVE. Could not read the history: it needs the user's permission." };
    return { choices: [{ message }] };
  };
  await s.manager.activateSession(s.id);
  assert.equal(s.manager.getSession(s.id)?.status, "completed", "a reviewer keeps going and answers");
  const tool = s.manager.listSessionMessages(s.id).find((message: SessionMessage) => message.role === "tool");
  assert.match(tool?.content ?? "", /needs the user's permission/);
});
