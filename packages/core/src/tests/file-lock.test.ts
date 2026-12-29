import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileLockKey, fileLocksInUse, withKeyedLock } from "../common/file-lock";
import { handleEditTool } from "../tools/edit-handler";
import { handleReadTool } from "../tools/read-handler";
import type { ToolExecutionContext } from "../tools/executor";

const tick = () => new Promise((resolve) => setImmediate(resolve));

test("calls with the same key wait their turn, in order; other keys run freely; nothing is left behind", async () => {
  const order: string[] = [];
  let releaseFirst!: () => void;
  const first = withKeyedLock("a", async () => {
    order.push("a1 start");
    await new Promise<void>((resolve) => (releaseFirst = resolve));
    order.push("a1 end");
  });
  const second = withKeyedLock("a", async () => {
    order.push("a2");
  });
  const other = withKeyedLock("b", async () => {
    order.push("b");
  });
  await other;
  await tick();
  assert.deepEqual(order, ["a1 start", "b"], "the second call on a waits; b does not");
  releaseFirst();
  await Promise.all([first, second]);
  assert.deepEqual(order, ["a1 start", "b", "a1 end", "a2"]);
  assert.equal(fileLocksInUse(), 0);
});

test("a call that throws releases the lock for the next one", async () => {
  await assert.rejects(
    withKeyedLock("c", async () => {
      throw new Error("boom");
    })
  );
  assert.equal(await withKeyedLock("c", async () => "next"), "next");
  assert.equal(fileLocksInUse(), 0);
});

test("a link and its target share one key; a new file is keyed by its folder's real path", (t) => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "colmena-file-lock-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "target.txt"), "x");
  if (process.platform !== "win32") {
    fs.symlinkSync(path.join(dir, "target.txt"), path.join(dir, "link.txt"));
    assert.equal(fileLockKey(path.join(dir, "link.txt")), fileLockKey(path.join(dir, "target.txt")));
  }
  assert.equal(fileLockKey(path.join(dir, "new.txt")), path.join(dir, "new.txt"));
});

function context(sessionId: string, projectRoot: string, overrides: Partial<ToolExecutionContext> = {}) {
  return {
    sessionId,
    projectRoot,
    toolCall: { id: "call", type: "function", function: { name: "edit", arguments: "{}" } },
    ...overrides,
  } as ToolExecutionContext;
}

test("two agents editing the same file: an edit that waits on the model cannot overwrite the other's change", async (t) => {
  const workspace = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "colmena-file-lock-edit-")));
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  const file = path.join(workspace, "query.py");
  fs.writeFileSync(file, "params['city_json'] = f'\"{city}\"'\nother = 1\n");

  // The agent and a subagent each read the file in their own session.
  const read = async (sessionId: string) => {
    const result = await handleReadTool({ file_path: file }, context(sessionId, workspace));
    return (result.metadata?.snippet as { id: string }).id;
  };
  const agentSnippet = await read("agent");
  const workerSnippet = await read("worker");

  // The agent's edit needs the model to fix an escaping mistake; the model answers when we say so.
  let answer!: () => void;
  const modelAnswered = new Promise<void>((resolve) => (answer = resolve));
  const agentEdit = handleEditTool(
    {
      snippet_id: agentSnippet,
      old_string: "params['city_json'] = f'\\\\\"{city}\\\\\"'",
      new_string: "params['city_json'] = city",
    },
    context("agent", workspace, {
      createOpenAIClient: () => ({
        client: {
          chat: {
            completions: {
              create: async () => {
                await modelAnswered;
                return {
                  choices: [
                    {
                      message: {
                        content:
                          "<response><corrected_old_string><![CDATA[params['city_json'] = f'\"{city}\"']]></corrected_old_string>" +
                          "<corrected_new_string><![CDATA[params['city_json'] = city]]></corrected_new_string></response>",
                      },
                    },
                  ],
                };
              },
            },
          },
        } as any,
        model: "test-model",
        thinkingEnabled: false,
      }),
    })
  );
  await tick();

  // Meanwhile the subagent edits another line of the same file.
  const workerEdit = handleEditTool(
    { snippet_id: workerSnippet, old_string: "other = 1", new_string: "other = 2" },
    context("worker", workspace)
  );
  await tick();
  answer();
  const [agentResult, workerResult] = await Promise.all([agentEdit, workerEdit]);

  assert.equal(agentResult.ok, true, agentResult.error);
  assert.equal(workerResult.ok, false, "the subagent waited, and its read is now stale");
  assert.match(workerResult.error ?? "", /modified since read/);
  assert.equal(fs.readFileSync(file, "utf8"), "params['city_json'] = city\nother = 1\n", "no change was lost");
});
