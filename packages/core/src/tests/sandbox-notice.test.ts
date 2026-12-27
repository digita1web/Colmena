import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SessionManager, type SessionMessage } from "../session";
import { DEFAULT_SUBAGENTS } from "../common/subagent";
import { DEFAULT_QUALITY_GATE } from "../common/quality-gate";
import { DEFAULT_SANDBOX, setSandboxSupportForTests } from "../common/sandbox";

test("on a system without a sandbox the user is told once that commands run unprotected (audit N6)", async (t) => {
  setSandboxSupportForTests({ available: false, reason: "platform" });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-notice-"));
  const shown: SessionMessage[] = [];
  const manager = new SessionManager({
    projectRoot: root,
    createOpenAIClient: () => ({ client: {} as any, model: "deepseek-flash", thinkingEnabled: false }),
    getResolvedSettings: () => ({
      model: "deepseek-flash",
      history: { persistence: "none", maxBytes: 0 },
      subagents: { ...DEFAULT_SUBAGENTS, enabled: false },
      qualityGate: { ...DEFAULT_QUALITY_GATE, enabled: false },
      sandbox: DEFAULT_SANDBOX,
    }),
    renderMarkdown: (text) => text,
    onAssistantMessage: (message) => shown.push(message),
  });
  t.after(() => {
    setSandboxSupportForTests(null);
    manager.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const internal = manager as any;
  internal.getProjectStorage = () => ({
    projectCode: "test",
    projectDir: path.join(root, ".storage"),
    sessionsIndexPath: path.join(root, ".storage", "sessions-index.json"),
  });
  internal.maybeGenerateSessionTitle = () => {};
  manager.listSkills = async () => [];
  let index = 0;
  internal.requestSessionCompletion = async () => {
    index += 1;
    if (index <= 2) {
      const args = JSON.stringify({ command: "echo hi", description: "x", sideEffects: [] });
      return {
        choices: [
          {
            message: {
              content: "",
              tool_calls: [{ id: `c${index}`, type: "function", function: { name: "bash", arguments: args } }],
            },
          },
        ],
      };
    }
    return { choices: [{ message: { content: "done" } }] };
  };
  await manager.createSession({ text: "run something" });
  const notices = shown.filter((message) => /only on Linux/.test(message.content ?? ""));
  assert.equal(notices.length, 1);
});
