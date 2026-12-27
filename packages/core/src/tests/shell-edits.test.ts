import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SessionManager } from "../session";
import { DEFAULT_SUBAGENTS } from "../common/subagent";
import { DEFAULT_QUALITY_GATE } from "../common/quality-gate";
import { DEFAULT_VERIFICATION_GATE } from "../common/verification-gate";
import { filesModifiedSince } from "../common/changed-files";

test("filesModifiedSince finds what changed after a moment and skips dependencies and build output", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-changed-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file: string) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), "x");
  };
  write("src/old.ts");
  await new Promise((resolve) => setTimeout(resolve, 50));
  const since = Date.now();
  for (const file of ["src/new.ts", "node_modules/x/index.js", "dist/out.js"]) write(file);
  assert.deepEqual(filesModifiedSince(root, since).sort(), ["src/new.ts"]);
});

/** A real session whose model edits through bash and then says it is done. */
async function fixture(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-shell-edits-"));
  const project = path.join(root, "project");
  fs.mkdirSync(path.join(project, "src"), { recursive: true });
  fs.writeFileSync(path.join(project, "package.json"), JSON.stringify({ scripts: { test: "exit 1" } }));
  fs.writeFileSync(path.join(project, "src", "a.js"), "module.exports = 1;\n");
  const old = new Date(Date.now() - 60_000);
  for (const file of ["package.json", "src/a.js"]) fs.utimesSync(path.join(project, file), old, old);
  const requests: string[][] = [];
  const manager = new SessionManager({
    projectRoot: project,
    createOpenAIClient: () => ({ client: {} as any, model: "deepseek-flash", thinkingEnabled: false }),
    getResolvedSettings: () => ({
      model: "deepseek-flash",
      history: { persistence: "none", maxBytes: 0 },
      subagents: { ...DEFAULT_SUBAGENTS, enabled: false },
      qualityGate: { ...DEFAULT_QUALITY_GATE, enabled: false },
      verificationGate: { ...DEFAULT_VERIFICATION_GATE, requireTests: false },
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
  let id = "";
  internal.requestSessionCompletion = async () => {
    requests.push(manager.listSessionMessages(id || (internal.activeSessionId as string)).map((m) => m.content ?? ""));
    index += 1;
    if (index === 1) {
      return {
        choices: [
          {
            message: {
              content: "",
              tool_calls: [
                {
                  id: "call-1",
                  type: "function",
                  function: {
                    name: "bash",
                    arguments: JSON.stringify({
                      command: "echo 'module.exports = 2;' > src/a.js",
                      description: "edit",
                      sideEffects: ["write-in-cwd"],
                    }),
                  },
                },
              ],
            },
          },
        ],
      };
    }
    return { choices: [{ message: { content: "done" } }] };
  };
  id = await manager.createSession({ text: "change a.js" });
  return { requests };
}

test("an edit made through bash brings the verification gate in, as the edit tool does (audit A4)", async (t) => {
  const f = await fixture(t);
  assert.ok(f.requests.length >= 3, `requests: ${f.requests.length}`);
  assert.ok(
    f.requests.at(-1)!.some((content) => /npm test/.test(content)),
    "the model is told to run the project's checks"
  );
});

test(
  "an edit whose modification time was set back is still found (review L1)",
  { skip: process.platform === "win32" },
  (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-changed-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const since = Date.now() - 1000;
    fs.writeFileSync(path.join(root, "a.ts"), "x");
    const old = new Date("2020-01-01");
    fs.utimesSync(path.join(root, "a.ts"), old, old);
    assert.deepEqual(filesModifiedSince(root, since), ["a.ts"]);
  }
);
