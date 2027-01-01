import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import os from "node:os";
import * as path from "node:path";
import { syncBuiltinESMExports } from "node:module";
import { spawnSync } from "node:child_process";
import { SessionManager, type SessionManagerOptions } from "../session";
import { DEFAULT_SUBAGENTS } from "../common/subagent";
import { DEFAULT_QUALITY_GATE } from "../common/quality-gate";
import { DEFAULT_VERIFICATION_GATE } from "../common/verification-gate";

/**
 * /undo after a real turn: what the agent changed through a subagent that edits comes back as it was
 * at the chosen message. (Changes made by shell commands are not tracked; docs/session-persistence.md
 * says so.) Only the model's answers are scripted.
 */
type Answer = { content: string; tool_calls?: unknown[] };

const call = (id: string, name: string, args: Record<string, unknown>) => ({
  id,
  type: "function",
  function: { name, arguments: JSON.stringify(args) },
});

function setup(t: TestContext, parentScript: (n: number) => Answer, childScript?: (n: number) => Answer) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "colmena-undo-real-")));
  const home = path.join(root, "home");
  const project = path.join(root, "project");
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(project, { recursive: true });
  t.mock.method(os, "homedir", () => home);
  syncBuiltinESMExports();
  const settings = () => ({
    model: "deepseek-flash",
    history: { persistence: "none" as const, maxBytes: 0 },
    subagents: DEFAULT_SUBAGENTS,
    permissions: { allow: [], deny: [], ask: [], defaultMode: "allowAll" as const, addWorkingDirs: [] },
    qualityGate: { ...DEFAULT_QUALITY_GATE, enabled: false },
    verificationGate: { ...DEFAULT_VERIFICATION_GATE, enabled: false },
    sandbox: { enabled: false, allowWrite: [], allowRead: [] },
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
    t.mock.restoreAll();
    syncBuiltinESMExports();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const internal = quiet(parent, path.join(root, "storage"));
  let childCalls = 0;
  internal.createSubagentManager = (options: SessionManagerOptions) => {
    const child = new SessionManager(options);
    const childInternal = quiet(child, path.join(root, "child-storage"));
    childInternal.requestSessionCompletion = async () => ({
      choices: [{ message: childScript!(++childCalls) }],
    });
    return child;
  };
  let parentCalls = 0;
  internal.requestSessionCompletion = async () => ({ choices: [{ message: parentScript(++parentCalls) }] });
  const file = (name: string) => path.join(project, name);
  const read = (name: string) => (fs.existsSync(file(name)) ? fs.readFileSync(file(name), "utf8") : null);
  return { parent, project, file, read };
}

const hasGit = () => spawnSync("git", ["--version"]).status === 0;

async function undoFirstPrompt(s: ReturnType<typeof setup>, id: string) {
  const first = s.parent.listSessionMessages(id).find((message) => message.role === "user" && message.checkpointHash);
  assert.ok(first, "the prompt has no code checkpoint");
  s.parent.restoreSessionCode(id, first.id);
}

test("undo puts back what a subagent that edits changed", async (t) => {
  if (!hasGit()) return t.skip("git is not available");
  let s!: ReturnType<typeof setup>;
  s = setup(
    t,
    (n) =>
      n === 1
        ? {
            content: "",
            tool_calls: [call("a1", "Agent", { description: "edit", prompt: "Edit a.txt.", mode: "work" })],
          }
        : { content: "done" },
    (n) =>
      n === 1
        ? { content: "", tool_calls: [call("r1", "read", { file_path: s.file("a.txt") })] }
        : n === 2
          ? {
              content: "",
              tool_calls: [
                call("w1", "write", { file_path: s.file("a.txt"), content: "from the subagent\n" }),
                call("w2", "write", { file_path: s.file("new.txt"), content: "new\n" }),
              ],
            }
          : { content: "child done" }
  );
  fs.writeFileSync(s.file("a.txt"), "original\n");
  await s.parent.handleUserPrompt({ text: "let a helper edit" });
  const id = s.parent.getActiveSessionId()!;
  assert.equal(s.read("a.txt"), "from the subagent\n", "the subagent edited");
  await undoFirstPrompt(s, id);
  assert.equal(s.read("a.txt"), "original\n");
  assert.equal(s.read("new.txt"), null);
});
