import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SessionManager, type SessionManagerOptions } from "../session";
import { DEFAULT_SUBAGENTS } from "../common/subagent";
import { DEFAULT_QUALITY_GATE } from "../common/quality-gate";
import { DEFAULT_VERIFICATION_GATE } from "../common/verification-gate";

/**
 * Stopping the parent while a foreground subagent is still thinking must stop the subagent too, and
 * the parent's turn must end: nothing keeps running after the user pressed stop.
 */
test("Stopping the parent stops a foreground subagent that is still thinking", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-agent-interrupt-"));
  const project = path.join(root, "project");
  fs.mkdirSync(project, { recursive: true });
  const settings = () => ({
    model: "deepseek-flash",
    history: { persistence: "none" as const, maxBytes: 0 },
    subagents: DEFAULT_SUBAGENTS,
    permissions: { allow: [], deny: [], ask: [], defaultMode: "allowAll" as const, addWorkingDirs: [] },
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

  let childStarted!: () => void;
  const started = new Promise<void>((resolve) => (childStarted = resolve));
  let childAborted = false;
  let childCalls = 0;
  internal.createSubagentManager = (options: SessionManagerOptions) => {
    const child = new SessionManager(options);
    const childInternal = quiet(child, path.join(root, "child-storage"));
    childInternal.requestSessionCompletion = (_id: string, signal: AbortSignal) => {
      childCalls += 1;
      childStarted();
      return new Promise((_resolve, reject) => {
        signal.addEventListener(
          "abort",
          () => {
            childAborted = true;
            const error = new Error("aborted");
            error.name = "AbortError";
            reject(error);
          },
          { once: true }
        );
      });
    };
    return child;
  };

  const activate = internal.runSessionIterations;
  internal.runSessionIterations = async () => {};
  const id = await parent.createSession({ text: "explore the code" });
  internal.runSessionIterations = activate;
  let parentCalls = 0;
  internal.requestSessionCompletion = async () => {
    parentCalls += 1;
    return {
      choices: [
        {
          message: {
            content: "",
            tool_calls: [
              {
                id: "agent-call",
                type: "function",
                function: {
                  name: "Agent",
                  arguments: JSON.stringify({ description: "explore", prompt: "Explore the code.", mode: "explore" }),
                },
              },
            ],
          },
        },
      ],
    };
  };

  const run = parent.activateSession(id);
  await started;
  parent.interruptSession(id);
  const finished = await Promise.race([
    run.then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 3000)),
  ]);

  assert.equal(childAborted, true, "the subagent's model request was not aborted");
  assert.equal(finished, true, "the parent's turn kept running after stop");
  assert.equal(parent.isSessionRunning(id), false);
  assert.equal(parentCalls, 1, "the parent asked the model again after stop");
  assert.equal(childCalls, 1);
});
