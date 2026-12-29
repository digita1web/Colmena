import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SessionManager, type SessionManagerOptions, type SessionMessage } from "../session";
import { DEFAULT_SUBAGENTS, type ResolvedSubagents } from "../common/subagent";
import { DEFAULT_QUALITY_GATE } from "../common/quality-gate";
import { detectVerificationChecks, newVerificationCycle, recordCommand, recordEdit } from "../common/verification-gate";

type Reply =
  | { agent: { mode: "review" | "explore" | "plan" | "debug" | "work"; prompt: string; run_in_background?: boolean } }
  | { write: { file: string; content: string } }
  | { content: string };
/** sideEffect runs inside the subagent, as a command that slipped past its permissions would. */
type ChildScript = {
  status?: string;
  reply?: string;
  failReason?: string;
  sideEffect?: (project: string, options: SessionManagerOptions) => void;
  /** Runs while the subagent works but outside any of its commands, as the user editing would. */
  beforeCommand?: (project: string) => void;
};

/**
 * The parent session runs for real; the subagent's manager is replaced so the test sees exactly what
 * the parent hands it and scripts what it answers.
 */
async function fixture(
  t: TestContext,
  replies: Reply[],
  child: ChildScript = {},
  subagents?: Partial<ResolvedSubagents>
) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-agent-"));
  const project = path.join(root, "project");
  fs.mkdirSync(project, { recursive: true });
  const requests: string[][] = [];
  const childRuns: Array<{ options: SessionManagerOptions; prompt: string; disposed: boolean }> = [];
  const manager = new SessionManager({
    projectRoot: project,
    createOpenAIClient: () => ({ client: {} as any, model: "deepseek-flash", thinkingEnabled: false }),
    getResolvedSettings: () => ({
      model: "deepseek-flash",
      history: { persistence: "none", maxBytes: 0 },
      subagents: { ...DEFAULT_SUBAGENTS, ...subagents },
      // aislop is not needed here; changed lines are still counted for the automatic review.
      qualityGate: { ...DEFAULT_QUALITY_GATE, enabled: false },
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
  internal.createSubagentManager = (options: SessionManagerOptions) => {
    const run = { options, prompt: "", disposed: false };
    childRuns.push(run);
    const usage = { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100 };
    return {
      handleUserPrompt: async (prompt: { text: string }) => {
        child.beforeCommand?.(project);
        // As one of the subagent's commands: the parent guards each command on its own.
        const command = async () => child.sideEffect?.(project, options);
        if (options.guardCommand) await options.guardCommand(command);
        else await command();
        run.prompt = prompt.text;
      },
      getActiveSessionId: () => "child-session",
      getSession: () => ({
        status: child.status ?? "completed",
        assistantReply: child.reply ?? "APPROVE\nNo findings. Ran npm test: 4/4 pass.",
        failReason: child.failReason ?? null,
        usage,
        usagePerModel: { "deepseek-v4-pro": { ...usage, total_reqs: 3 } },
      }),
      interruptActiveSession: () => {},
      dispose: () => {
        run.disposed = true;
      },
    };
  };
  const activate = internal.runSessionIterations;
  internal.runSessionIterations = async () => {};
  const id = await manager.createSession({ text: "add a feature" });
  internal.runSessionIterations = activate;

  let index = 0;
  internal.requestSessionCompletion = async () => {
    requests.push(manager.listSessionMessages(id).map((message) => message.content ?? ""));
    const reply = replies[Math.min(index++, replies.length - 1)];
    const write = (file: string, content: string) => ({
      content: "",
      tool_calls: [
        {
          id: `call-${index}`,
          type: "function",
          function: { name: "write", arguments: JSON.stringify({ file_path: path.join(project, file), content }) },
        },
      ],
    });
    const message =
      "write" in reply
        ? write(reply.write.file, reply.write.content)
        : "agent" in reply
          ? {
              content: "",
              tool_calls: [
                {
                  id: `call-${index}`,
                  type: "function",
                  function: {
                    name: "Agent",
                    arguments: JSON.stringify({ description: "review the change", ...reply.agent }),
                  },
                },
              ],
            }
          : { content: reply.content };
    return { choices: [{ message }] };
  };
  const toolMessages = () =>
    manager.listSessionMessages(id).filter((message: SessionMessage) => message.role === "tool");
  const reviewFeedback = () =>
    manager.listSessionMessages(id).filter((message: SessionMessage) => message.meta?.isReviewFeedback);
  const shown: SessionMessage[] = [];
  internal.onAssistantMessage = (message: SessionMessage) => shown.push(message);
  return { manager, id, project, requests, childRuns, toolMessages, internal, reviewFeedback, shown };
}

test("a review runs in a read-only subagent on deepseek-v4-pro and its answer comes back", async (t) => {
  const f = await fixture(t, [
    { agent: { mode: "review", prompt: "The user asked for X. Check src/x.ts." } },
    { content: "done, the reviewer approved" },
  ]);
  await f.manager.activateSession(f.id);

  assert.equal(f.childRuns.length, 1);
  const [run] = f.childRuns;
  assert.equal(run.options.createOpenAIClient().model, "deepseek-v4-pro");
  const settings = run.options.getResolvedSettings();
  assert.equal(settings.model, "deepseek-v4-pro");
  assert.ok(settings.permissions?.deny.includes("write-in-cwd"), "the subagent cannot write");
  assert.ok(settings.permissions?.deny.includes("mutate-git-log"));
  assert.equal(settings.qualityGate?.enabled, false);
  assert.equal(settings.verificationGate?.enabled, false);
  assert.equal(settings.qualityReport?.enabled, false);
  assert.equal(run.options.isSubagent, true, "the subagent gets no Agent tool");
  assert.equal(run.options.nonInteractive, true);
  assert.equal(run.options.maxIterations, 40, "a subagent has a small budget of requests");
  assert.ok(run.options.storageDir?.endsWith(path.join("storage", "subagents")), "kept out of the session list");
  assert.match(run.prompt, /independent code review/);
  assert.match(run.prompt, /# Task\n\nThe user asked for X\. Check src\/x\.ts\./);
  assert.equal(run.disposed, true);

  const [tool] = f.toolMessages();
  assert.match(tool.content ?? "", /APPROVE/);
  assert.ok(
    f.requests[1].some((content) => content.includes("APPROVE")),
    "the parent model receives the review"
  );

  const usagePerModel = f.manager.getSession(f.id)?.usagePerModel as Record<string, { total_tokens: number }>;
  assert.equal(usagePerModel["deepseek-v4-pro"].total_tokens, 1100, "the subagent's tokens count in the session");
});

test("exploring uses the main model, and a failed subagent is reported as a tool error", async (t) => {
  const f = await fixture(t, [{ agent: { mode: "explore", prompt: "Where is X defined?" } }, { content: "done" }], {
    status: "failed",
    reply: "",
    failReason: "API error",
  });
  await f.manager.activateSession(f.id);
  assert.equal(f.childRuns[0].options.createOpenAIClient().model, "deepseek-flash");
  assert.match(f.childRuns[0].prompt, /explore the code/);
  assert.match(f.toolMessages()[0].content ?? "", /The explore subagent API error/);
});

test("with subagents disabled the tool is not offered and a call is refused", async (t) => {
  const f = await fixture(
    t,
    [{ agent: { mode: "review", prompt: "Review." } }, { content: "done" }],
    {},
    { enabled: false }
  );
  assert.equal(f.internal.getPromptToolOptions().subagentsEnabled, false);
  await f.manager.activateSession(f.id);
  assert.equal(f.childRuns.length, 0);
  assert.match(f.toolMessages()[0].content ?? "", /Subagents are disabled/);
});

test("a subagent's own manager does not offer the Agent tool", () => {
  const child = new SessionManager({
    projectRoot: os.tmpdir(),
    createOpenAIClient: () => ({ client: null, model: "m", thinkingEnabled: false }),
    getResolvedSettings: () => ({ model: "m" }),
    renderMarkdown: (text) => text,
    onAssistantMessage: () => {},
    isSubagent: true,
  });
  try {
    assert.equal((child as any).getPromptToolOptions().subagentsEnabled, false);
  } finally {
    child.dispose();
  }
});

const big =
  "export const v0 = 0;\nexport const v1 = 1;\nexport const v2 = 2;\nexport const v3 = 3;\nexport const v4 = 4;\nexport const v5 = 5;\nexport const v6 = 6;\nexport const v7 = 7;\nexport const v8 = 8;\nexport const v9 = 9;\nexport const v10 = 10;\nexport const v11 = 11;\nexport const v12 = 12;\nexport const v13 = 13;\nexport const v14 = 14;\nexport const v15 = 15;\nexport const v16 = 16;\nexport const v17 = 17;\nexport const v18 = 18;\nexport const v19 = 19;\nexport const v20 = 20;\nexport const v21 = 21;\nexport const v22 = 22;\nexport const v23 = 23;\nexport const v24 = 24;\nexport const v25 = 25;\nexport const v26 = 26;\nexport const v27 = 27;\nexport const v28 = 28;\nexport const v29 = 29;\n";

test("a large change is reviewed automatically and the findings go back to the agent", async (t) => {
  const f = await fixture(
    t,
    [
      { write: { file: "src/a.ts", content: big } },
      { write: { file: "src/b.ts", content: big } },
      { write: { file: "src/c.ts", content: big } },
      { content: "done" },
      { content: "fixed the finding" },
    ],
    { reply: "CHANGES REQUESTED\n- src/b.ts:3 - major - wrong value - use 4" }
  );
  await f.manager.activateSession(f.id);

  assert.equal(f.childRuns.length, 1, "one automatic review");
  assert.match(f.childRuns[0].prompt, /The user asked for:\n\nadd a feature/);
  assert.match(f.childRuns[0].prompt, /- src\/a\.ts \(30 changed lines\)/);
  const [feedback] = f.reviewFeedback();
  assert.match(feedback?.content ?? "", /src\/b\.ts:3 - major - wrong value/);
  assert.equal(feedback?.visible, false);
  assert.ok(f.requests[4].includes(feedback?.content ?? ""), "the agent receives the review");
  assert.equal(f.requests.length, 5, "the review is not repeated after the fix");
  assert.deepEqual(f.internal.taskEvidence.get(f.id) ?? null, null, "the task finished");
});

test("an approval needs no extra turn, and small changes are not reviewed", async (t) => {
  const approved = await fixture(
    t,
    [
      { write: { file: "src/a.ts", content: big } },
      { write: { file: "src/b.ts", content: big } },
      { write: { file: "src/c.ts", content: big } },
      { content: "done" },
    ],
    { reply: "APPROVE\nNo findings." }
  );
  await approved.manager.activateSession(approved.id);
  assert.equal(approved.childRuns.length, 1);
  assert.equal(approved.requests.length, 4, "no extra completion after an approval");
  assert.deepEqual(approved.reviewFeedback(), []);

  const small = await fixture(t, [
    { write: { file: "src/a.ts", content: "export const a = 1;\n" } },
    { content: "done" },
  ]);
  await small.manager.activateSession(small.id);
  assert.equal(small.childRuns.length, 0);
});

test("no automatic review when the agent already had the change reviewed, or when it is turned off", async (t) => {
  const reviewed = await fixture(t, [
    { write: { file: "src/a.ts", content: big } },
    { write: { file: "src/b.ts", content: big } },
    { write: { file: "src/c.ts", content: big } },
    { agent: { mode: "review", prompt: "Review the three files." } },
    { content: "done" },
  ]);
  await reviewed.manager.activateSession(reviewed.id);
  assert.equal(reviewed.childRuns.length, 1, "only the review the agent asked for");

  const off = await fixture(
    t,
    [
      { write: { file: "src/a.ts", content: big } },
      { write: { file: "src/b.ts", content: big } },
      { write: { file: "src/c.ts", content: big } },
      { content: "done" },
    ],
    {},
    { autoReview: { enabled: false, minFiles: 3, minLines: 80 } }
  );
  await off.manager.activateSession(off.id);
  assert.equal(off.childRuns.length, 0);
});

test("whatever a read-only subagent changes in the project is undone and reported", async (t) => {
  const f = await fixture(t, [{ agent: { mode: "review", prompt: "Review." } }, { content: "done" }], {
    sideEffect: (project) => {
      fs.writeFileSync(path.join(project, "kept.ts"), "changed by the subagent\n");
      fs.writeFileSync(path.join(project, "planted.ts"), "new file\n");
    },
  });
  fs.writeFileSync(path.join(f.project, "kept.ts"), "original\n");
  await f.manager.activateSession(f.id);

  assert.equal(fs.readFileSync(path.join(f.project, "kept.ts"), "utf8"), "original\n");
  assert.equal(fs.existsSync(path.join(f.project, "planted.ts")), false);
  assert.match(f.toolMessages()[0].content ?? "", /changed 2 file\(s\).*the changes were undone/);
  const warning = f.shown.find((message) => message.meta?.isGateWarning);
  assert.match(warning?.content ?? "", /Colmena undid the changes/);
});

test("inside a subagent, a shell command that is not read-only is refused before it runs", () => {
  const call = (command: string) => ({
    id: "c",
    type: "function" as const,
    function: { name: "bash", arguments: JSON.stringify({ command, sideEffects: [] }) },
  });
  const make = (isSubagent: boolean) =>
    new SessionManager({
      projectRoot: os.tmpdir(),
      createOpenAIClient: () => ({ client: null, model: "m", thinkingEnabled: false }),
      getResolvedSettings: () => ({ model: "m" }),
      renderMarkdown: (text) => text,
      onAssistantMessage: () => {},
      isSubagent,
    });
  const child = make(true);
  const parent = make(false);
  try {
    const refused = (child as any).blockWritingCommand(call("rm -rf src"));
    assert.equal(refused?.result.ok, false);
    assert.match(refused?.result.error ?? "", /This subagent is read-only/);
    assert.equal((child as any).blockWritingCommand(call("git diff && npm test")), null);
    assert.equal((parent as any).blockWritingCommand(call("rm -rf src")), null, "the main agent is not restricted");
  } finally {
    child.dispose();
    parent.dispose();
  }
});

test("a check that still fails after the gate sent the agent back goes to a debugging subagent once", async (t) => {
  const f = await fixture(t, [{ content: "done" }], {
    reply: "Root cause: src/a.ts:2 subtracts instead of adding.\nFix: use +.",
  });
  fs.writeFileSync(path.join(f.project, "package.json"), JSON.stringify({ scripts: { test: "node --test" } }));
  const checks = detectVerificationChecks(f.project, null);
  const cycle = newVerificationCycle();
  // The request for a new test was already made; this test is about the rounds that follow.
  cycle.testsRequested = true;
  recordEdit(cycle, "src/a.ts");
  recordCommand(cycle, checks, "npm test", false);
  f.internal.verificationCycles.set(f.id, cycle);
  const feedback = () =>
    f.manager.listSessionMessages(f.id).filter((message: SessionMessage) => message.meta?.isVerificationFeedback);

  // First round: the agent gets the failure alone.
  assert.equal(await f.internal.runVerificationGate(f.id), true);
  assert.equal(f.childRuns.length, 0, "no diagnosis on the first round");
  assert.doesNotMatch(feedback()[0]?.content ?? "", /debugging subagent/);

  // The agent tried again and the check still fails: Colmena asks for the cause.
  recordEdit(cycle, "src/a.ts");
  recordCommand(cycle, checks, "npm test", false);
  assert.equal(await f.internal.runVerificationGate(f.id), true);
  assert.equal(f.childRuns.length, 1, "one debugging subagent");
  const run = f.childRuns[0];
  assert.match(run.prompt, /find the root cause/);
  assert.match(run.prompt, /- `npm test`/);
  assert.equal(run.options.createOpenAIClient().model, "deepseek-v4-pro");
  assert.equal(run.options.isSubagent, true);
  const second = feedback()[1]?.content ?? "";
  assert.match(second, /Verification \(round 2 of 2\)/);
  assert.match(second, /debugging subagent on deepseek-v4-pro/);
  assert.match(second, /src\/a\.ts:2 subtracts instead of adding/);

  // Out of rounds: the gate gives up without another diagnosis.
  recordEdit(cycle, "src/a.ts");
  recordCommand(cycle, checks, "npm test", false);
  assert.equal(await f.internal.runVerificationGate(f.id), false);
  assert.equal(f.childRuns.length, 1);
});

test("no automatic debugging when it is turned off or the check was only not run", async (t) => {
  const prepare = async (subagents?: Partial<ResolvedSubagents>) => {
    const f = await fixture(t, [{ content: "done" }], {}, subagents);
    fs.writeFileSync(path.join(f.project, "package.json"), JSON.stringify({ scripts: { test: "node --test" } }));
    const cycle = newVerificationCycle();
    recordEdit(cycle, "src/a.ts");
    cycle.testsRequested = true;
    cycle.rounds = 1;
    f.internal.verificationCycles.set(f.id, cycle);
    return { f, cycle, checks: detectVerificationChecks(f.project, null) };
  };
  const off = await prepare({ autoDebug: false });
  recordCommand(off.cycle, off.checks, "npm test", false);
  assert.equal(await off.f.internal.runVerificationGate(off.f.id), true);
  assert.equal(off.f.childRuns.length, 0, "turned off");

  const notRun = await prepare();
  assert.equal(await notRun.f.internal.runVerificationGate(notRun.f.id), true);
  assert.equal(notRun.f.childRuns.length, 0, "the check was never run after the edit");
});

test("a check that fails three times in a row inside a turn gets a diagnosis before the next request", async (t) => {
  const f = await fixture(t, [{ content: "done" }], { reply: "Root cause: src/a.ts:5 reads the wrong field." });
  fs.writeFileSync(path.join(f.project, "package.json"), JSON.stringify({ scripts: { test: "node --test" } }));
  const checks = detectVerificationChecks(f.project, null);
  const cycle = newVerificationCycle();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    recordEdit(cycle, "src/a.ts");
    recordCommand(cycle, checks, "npm test", false);
  }
  f.internal.verificationCycles.set(f.id, cycle);

  await f.internal.debugStuckCheck(f.id);
  assert.equal(f.childRuns.length, 1);
  assert.equal(f.childRuns[0].options.createOpenAIClient().model, "deepseek-v4-pro");
  const [message] = f.manager
    .listSessionMessages(f.id)
    .filter((item: SessionMessage) => item.meta?.isVerificationFeedback);
  assert.match(message?.content ?? "", /`npm test` failed 3 times in a row, each time after a new edit/);
  assert.match(message?.content ?? "", /src\/a\.ts:5 reads the wrong field/);

  // Once per cycle: neither another stuck run nor the end-of-turn gate asks again.
  recordEdit(cycle, "src/a.ts");
  recordCommand(cycle, checks, "npm test", false);
  await f.internal.debugStuckCheck(f.id);
  cycle.testsRequested = true;
  cycle.rounds = 1;
  await f.internal.runVerificationGate(f.id);
  assert.equal(f.childRuns.length, 1);
});

test("an edit the user makes while a subagent works is never undone (audit A3)", async (t) => {
  const f = await fixture(t, [{ agent: { mode: "review", prompt: "Review." } }, { content: "done" }], {
    beforeCommand: (project) => fs.writeFileSync(path.join(project, "user.ts"), "the user's edit\n"),
    sideEffect: (project) => fs.writeFileSync(path.join(project, "kept.ts"), "changed by the subagent\n"),
  });
  fs.writeFileSync(path.join(f.project, "kept.ts"), "original\n");
  fs.writeFileSync(path.join(f.project, "user.ts"), "before\n");
  await f.manager.activateSession(f.id);
  assert.equal(fs.readFileSync(path.join(f.project, "user.ts"), "utf8"), "the user's edit\n");
  assert.equal(fs.readFileSync(path.join(f.project, "kept.ts"), "utf8"), "original\n");
});

test("a custom agent runs read-only with its author's prompt and model", async (t) => {
  const f = await fixture(t, [
    { agent: { agent: "security", prompt: "Check src/login.ts." } as never },
    { content: "done" },
  ]);
  fs.mkdirSync(path.join(f.project, ".colmena", "agents"), { recursive: true });
  fs.writeFileSync(
    path.join(f.project, ".colmena", "agents", "security.md"),
    "---\nname: security\ndescription: Looks for security problems.\nmodel: deepseek-v4-pro\n---\nHunt for injection and leaked secrets.\n"
  );
  await f.manager.activateSession(f.id);
  const [run] = f.childRuns;
  assert.ok(run, "the custom agent ran");
  assert.match(run!.prompt, /You are the "security" agent/);
  assert.match(run!.prompt, /Hunt for injection and leaked secrets/);
  assert.match(run!.prompt, /You are read-only/);
  assert.match(run!.prompt, /# Task\n\nCheck src\/login\.ts\./);
  assert.equal(run!.options.isSubagent, true);
  // An untrusted project's agent does not choose the model.
  assert.equal(run!.options.createOpenAIClient().model, "deepseek-flash");
});

test("asking for a custom agent that does not exist is a tool error", async (t) => {
  const f = await fixture(t, [{ agent: { agent: "ghost", prompt: "x" } as never }, { content: "done" }]);
  await f.manager.activateSession(f.id);
  assert.equal(f.childRuns.length, 0);
  assert.match(f.toolMessages()[0]?.content ?? "", /no custom agent named \\"ghost\\"/);
});

test("a work subagent edits the project with the user's permissions, and its edits count as the agent's", async (t) => {
  const parent: { f?: any } = {};
  let seenDuring: { evidence: boolean; verification: boolean } | undefined;
  const f = await fixture(
    t,
    [{ agent: { mode: "work", prompt: "Add src/added.ts with an add function. Run npm test." } }, { content: "done" }],
    {
      reply: "Changed src/added.ts. Ran npm test: 3/3 pass.",
      // As the subagent's write tool does: the parent's bookkeeping runs around the write.
      sideEffect: (project, options) => {
        const file = path.join(project, "src", "added.ts");
        options.onSubagentEdit?.beforeFileMutation(file);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, "export const add = (a: number, b: number) => a + b;\n");
        options.onSubagentEdit?.afterFileMutation(file);
        const sessionId = parent.f.manager.getActiveSessionId();
        seenDuring = {
          evidence: Boolean(parent.f.internal.taskEvidence.get(sessionId)?.files["src/added.ts"]),
          verification: Boolean(parent.f.internal.verificationCycles.get(sessionId)),
        };
      },
    }
  );
  parent.f = f;
  // A project with checks, so the verification gate has something to require.
  fs.writeFileSync(path.join(f.project, "package.json"), JSON.stringify({ scripts: { test: "node --test" } }));
  await f.manager.activateSession(f.id);

  const [run] = f.childRuns;
  assert.equal(run.options.subagentCanEdit, true);
  assert.equal(run.options.guardCommand, undefined, "nothing it changes is undone");
  assert.equal(run.options.nonInteractive, true, "it cannot ask the user anything");
  assert.equal(run.options.createOpenAIClient().model, "deepseek-flash", "it stays on the main model");
  const settings = run.options.getResolvedSettings();
  assert.ok(!settings.permissions?.deny.includes("write-in-cwd"), "the user's permissions, not read-only ones");
  assert.equal(settings.verificationGate?.enabled, false, "the parent's gate checks its edits");
  assert.match(run.prompt, /bounded code change/);

  assert.ok(fs.existsSync(path.join(f.project, "src", "added.ts")), "the edit stays");
  assert.deepEqual(seenDuring, { evidence: true, verification: true }, "recorded in the parent session");
  assert.ok(
    f.manager.listSessionMessages(f.id).some((message: SessionMessage) => message.meta?.isVerificationFeedback),
    "the parent's verification gate asks for the checks after the subagent's edit"
  );
  assert.match(f.toolMessages()[0].content ?? "", /count as yours/);
});

test("a work subagent asked for in the background runs in the foreground for now", async (t) => {
  const f = await fixture(t, [
    { agent: { mode: "work", prompt: "Change src/a.ts.", run_in_background: true } },
    { content: "done" },
  ]);
  await f.manager.activateSession(f.id);
  assert.equal(f.childRuns.length, 1);
  assert.match(f.toolMessages()[0].content ?? "", /runs in the foreground for now/);
});
