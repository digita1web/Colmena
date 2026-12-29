import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { execFileSync } from "node:child_process";
import { createSubagentWorktree } from "../common/subagent-worktree";
import { withFileLock } from "../common/file-lock";
import { SessionManager, type SessionManagerOptions } from "../session";
import { DEFAULT_SUBAGENTS } from "../common/subagent";
import { DEFAULT_QUALITY_GATE } from "../common/quality-gate";
import { DEFAULT_SANDBOX, setSandboxSupportForTests, type SandboxSupport } from "../common/sandbox";

type Call = { name: string; args: Record<string, unknown> };
type Reply = { calls: Call[] } | { content: string };

/**
 * The parent session runs for real; each subagent's manager is replaced by one that answers after a
 * delay, so the test sees background agents running while the parent keeps going.
 */
async function fixture(
  t: TestContext,
  replies: Reply[],
  support: SandboxSupport,
  childEffect?: (options: SessionManagerOptions, project: string) => void
) {
  setSandboxSupportForTests(support);
  t.after(() => setSandboxSupportForTests(null));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-bg-agent-"));
  const project = path.join(root, "project");
  fs.mkdirSync(project, { recursive: true });
  const requests: string[][] = [];
  const childRuns: Array<{ options: SessionManagerOptions; prompt: string; finishedAt: number; interrupted: boolean }> =
    [];
  const manager = new SessionManager({
    projectRoot: project,
    createOpenAIClient: () => ({ client: {} as any, model: "deepseek-flash", thinkingEnabled: false }),
    getResolvedSettings: () => ({
      model: "deepseek-flash",
      history: { persistence: "none", maxBytes: 0 },
      subagents: { ...DEFAULT_SUBAGENTS, autoReview: { ...DEFAULT_SUBAGENTS.autoReview, enabled: false } },
      qualityGate: { ...DEFAULT_QUALITY_GATE, enabled: false },
      sandbox: DEFAULT_SANDBOX,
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
  internal.worktreesDir = () => path.join(root, "worktrees");
  internal.createSubagentManager = (options: SessionManagerOptions) => {
    const run = { options, prompt: "", finishedAt: 0, interrupted: false };
    childRuns.push(run);
    return {
      handleUserPrompt: async (prompt: { text: string }) => {
        run.prompt = prompt.text;
        childEffect?.(options, project);
        const wait = /slow/.test(prompt.text) ? 3000 : 50;
        for (let waited = 0; waited < wait && !run.interrupted; waited += 10)
          await new Promise((resolve) => setTimeout(resolve, 10));
        run.finishedAt = Date.now();
      },
      getActiveSessionId: () => "child-session",
      getSession: () => ({ status: "completed", assistantReply: `answer for: ${run.prompt.slice(-20)}`, usage: null }),
      interruptActiveSession: () => {
        run.interrupted = true;
      },
      dispose: () => {},
    };
  };
  const activate = internal.runSessionIterations;
  internal.runSessionIterations = async () => {};
  const id = await manager.createSession({ text: "look into two things" });
  internal.runSessionIterations = activate;

  let index = 0;
  internal.requestSessionCompletion = async () => {
    requests.push(manager.listSessionMessages(id).map((message) => message.content ?? ""));
    const reply = replies[Math.min(index++, replies.length - 1)];
    const message =
      "calls" in reply
        ? {
            content: "",
            tool_calls: reply.calls.map((call, position) => ({
              id: `call-${index}-${position}`,
              type: "function",
              function: { name: call.name, arguments: JSON.stringify(call.args) },
            })),
          }
        : { content: reply.content };
    return { choices: [{ message }] };
  };
  return { manager, id, requests, childRuns, project, root };
}

const background = (prompt: string, mode = "explore") => ({
  name: "Agent",
  args: { description: prompt, prompt, mode, run_in_background: true },
});

test("background agents run while the agent keeps going, and their answers arrive before the turn ends", async (t) => {
  const startedAt = Date.now();
  const f = await fixture(
    t,
    [
      { calls: [background("find the parser"), background("find the tests")] },
      { content: "done" },
      { content: "summary" },
    ],
    { available: true, command: "bwrap" }
  );
  await f.manager.activateSession(f.id);

  assert.equal(f.childRuns.length, 2);
  // The second request (the agent's next step) went out before either agent finished.
  assert.equal(f.requests.length, 3);
  assert.ok(f.requests[1].some((content) => /Started background agent agent-/.test(content)));
  assert.equal(
    f.requests[1].some((content) => /Background agent .* finished/.test(content)),
    false
  );
  // The turn did not end on "done": it waited, then the agent saw both answers.
  const last = f.requests[2].join("\n");
  assert.match(last, /Background agent agent-\w+ \(explore: find the parser\) finished\. Its answer:/);
  assert.match(last, /Background agent agent-\w+ \(explore: find the tests\) finished/);
  for (const run of f.childRuns) {
    const settings = run.options.getResolvedSettings();
    assert.equal(settings.sandbox?.readOnlyProject, true, "a background agent cannot change the project");
    assert.ok(run.finishedAt >= startedAt);
  }
  assert.equal(f.manager.getSession(f.id)?.status, "completed");
});

test("without the sandbox, a background request runs in the foreground and says why", async (t) => {
  const f = await fixture(t, [{ calls: [background("find the parser")] }, { content: "done" }], {
    available: false,
    reason: "missing",
  });
  await f.manager.activateSession(f.id);
  assert.equal(f.childRuns.length, 1);
  const toolResult = f.requests[1].join("\n");
  assert.match(toolResult, /answer for:/);
  assert.match(toolResult, /ran in the foreground because background agents need the command sandbox/);
  assert.equal(f.childRuns[0].options.getResolvedSettings().sandbox?.readOnlyProject, undefined);
});

test("Stop reaches background agents, and a stopped agent's answer is not added", async (t) => {
  const f = await fixture(
    t,
    [{ calls: [background("slow look around")] }, { content: "done" }, { content: "summary" }],
    {
      available: true,
      command: "bwrap",
    }
  );
  const running = f.manager.activateSession(f.id);
  for (let waited = 0; f.childRuns.length === 0 && waited < 2000; waited += 10)
    await new Promise((resolve) => setTimeout(resolve, 10));
  await new Promise((resolve) => setTimeout(resolve, 100));
  f.manager.interruptSession(f.id);
  await running;
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(f.childRuns[0].interrupted, true);
  const messages = f.manager
    .listSessionMessages(f.id)
    .map((message) => message.content ?? "")
    .join("\n");
  assert.doesNotMatch(messages, /Background agent .* finished/);
});

const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@t",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@t",
};
function commitProject(project: string) {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: project, env: gitEnv });
  fs.mkdirSync(path.join(project, "src"), { recursive: true });
  fs.writeFileSync(path.join(project, "src", "a.js"), "line 1\nline 2\n");
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "base");
}

test("a work subagent in the background edits a worktree of its own, and its changes are merged when it finishes", async (t) => {
  let projectDuring = "";
  const f = await fixture(
    t,
    [{ calls: [background("add the feature", "work")] }, { content: "done" }, { content: "summary" }],
    { available: true, command: "bwrap" },
    (options, project) => {
      projectDuring = options.projectRoot;
      // The subagent's edits, in its own copy; the project itself is untouched while it works.
      fs.writeFileSync(path.join(options.projectRoot, "src", "feature.js"), "export const feature = true;\n");
      fs.appendFileSync(path.join(options.projectRoot, "src", "a.js"), "line 3\n");
      assert.equal(fs.existsSync(path.join(project, "src", "feature.js")), false);
    }
  );
  commitProject(f.project);
  await f.manager.activateSession(f.id);

  assert.notEqual(projectDuring, f.project, "it worked in a worktree");
  assert.ok(projectDuring.startsWith(path.join(f.root, "worktrees")));
  const settings = f.childRuns[0]!.options.getResolvedSettings();
  assert.notEqual(settings.sandbox?.readOnlyProject, true, "its worktree is writable");
  assert.ok(settings.sandbox?.allowRead?.includes(fs.realpathSync.native(f.project)), "the repository is readable");
  assert.equal(fs.readFileSync(path.join(f.project, "src", "feature.js"), "utf8"), "export const feature = true;\n");
  assert.equal(fs.readFileSync(path.join(f.project, "src", "a.js"), "utf8"), "line 1\nline 2\nline 3\n");
  assert.match(
    f.requests[2]!.join("\n"),
    /merged into the project and count as yours: src\/a\.js, src\/feature\.js|merged into the project and count as yours: src\/feature\.js, src\/a\.js/
  );
  assert.equal(fs.existsSync(projectDuring), false, "the worktree is gone");
});

test("when the project changed the same lines meanwhile, nothing is applied and the worktree stays", async (t) => {
  let worktreeDuring = "";
  const f = await fixture(
    t,
    [{ calls: [background("change line 1", "work")] }, { content: "done" }, { content: "summary" }],
    { available: true, command: "bwrap" },
    (options, project) => {
      worktreeDuring = options.projectRoot;
      fs.writeFileSync(path.join(options.projectRoot, "src", "a.js"), "line 1 by the subagent\nline 2\n");
      fs.writeFileSync(path.join(options.projectRoot, "src", "new.js"), "x\n");
      // Meanwhile the agent changes the same line in the project.
      fs.writeFileSync(path.join(project, "src", "a.js"), "line 1 by the agent\nline 2\n");
    }
  );
  commitProject(f.project);
  await f.manager.activateSession(f.id);

  assert.equal(fs.readFileSync(path.join(f.project, "src", "a.js"), "utf8"), "line 1 by the agent\nline 2\n");
  assert.equal(fs.existsSync(path.join(f.project, "src", "new.js")), false, "nothing at all was applied");
  assert.match(f.requests[2]!.join("\n"), /could not be merged without conflicts \(src\/a\.js\)/);
  assert.ok(fs.existsSync(worktreeDuring), "the worktree stays for the user");
});

test("outside a Git repository a background work subagent runs in the foreground and says why", async (t) => {
  const f = await fixture(t, [{ calls: [background("add the feature", "work")] }, { content: "done" }], {
    available: true,
    command: "bwrap",
  });
  await f.manager.activateSession(f.id);
  assert.equal(f.childRuns[0]!.options.projectRoot, f.project);
  assert.match(
    f.requests[1]!.join("\n"),
    /ran in the foreground because a subagent that edits needs its own copy of the project.*not a Git repository/
  );
});

test("in Ask mode a background work subagent runs in the foreground, where it can ask", async (t) => {
  const f = await fixture(t, [{ calls: [background("add the feature", "work")] }, { content: "done" }], {
    available: true,
    command: "bwrap",
  });
  commitProject(f.project);
  f.manager.setAskBeforeChanges(true);
  await f.manager.activateSession(f.id);
  assert.equal(f.childRuns[0]!.options.projectRoot, f.project, "no worktree: it works in the project, asking");
  assert.match(f.requests[1]!.join("\n"), /ran in the foreground because the user approves changes one by one/);
});

test("a worker's merge waits for an edit of the agent's to the same file, then keeps both changes", async (t) => {
  const f = await fixture(t, [{ content: "done" }], { available: true, command: "bwrap" });
  commitProject(f.project);
  const internal = f.manager as any;
  const created = createSubagentWorktree(f.project, path.join(f.root, "worktrees"));
  assert.ok(created.ok);
  const file = path.join(f.project, "src", "a.js");
  fs.writeFileSync(path.join(created.worktree.projectPath, "src", "a.js"), "line 1\nline 2\nline 3 by the subagent\n");
  // The agent's edit holds the file's lock while it waits on the model.
  let finishEdit!: () => void;
  const edit = withFileLock(file, async () => {
    await new Promise<void>((resolve) => (finishEdit = resolve));
    fs.writeFileSync(file, "line 1 by the agent\nline 2\n");
  });
  const merge = internal.mergeWorkerChanges(f.id, created.worktree, false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fs.readFileSync(file, "utf8"), "line 1\nline 2\n", "the merge waits for the edit");
  finishEdit();
  await edit;
  const note = await merge;
  assert.match(note, /merged into the project/);
  assert.equal(fs.readFileSync(file, "utf8"), "line 1 by the agent\nline 2\nline 3 by the subagent\n");
});
