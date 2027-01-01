import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SessionManager } from "../session";

/**
 * A session file whose last line was cut short (Colmena killed, or the power went, halfway through a
 * write): the messages after it must still be kept, not glued to the broken line and lost with it.
 */
test("a message written after a line cut short is kept", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-torn-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const storage = path.join(root, "storage");
  const manager = new SessionManager({
    projectRoot: root,
    createOpenAIClient: () => ({ client: {} as any, model: "m", thinkingEnabled: false }),
    getResolvedSettings: () => ({ model: "m" }) as any,
    renderMarkdown: (text) => text,
    onAssistantMessage: () => {},
  });
  t.after(() => manager.dispose());
  const internal = manager as any;
  internal.getProjectStorage = () => ({
    projectCode: "test",
    projectDir: storage,
    sessionsIndexPath: path.join(storage, "sessions-index.json"),
  });
  const message = (id: string, content: string) => ({
    id,
    sessionId: "s1",
    role: "user",
    content,
    contentParams: null,
    messageParams: null,
    compacted: false,
    visible: true,
    createTime: new Date().toISOString(),
    updateTime: new Date().toISOString(),
  });
  internal.appendSessionMessage("s1", message("m1", "first"));
  const file = internal.getSessionMessagesPath("s1");
  fs.appendFileSync(file, '{"id":"m2","sessionId":"s1","role":"user","content":"cut sh');
  internal.appendSessionMessage("s1", message("m3", "after the crash"));
  const contents = manager.listSessionMessages("s1").map((m) => m.content);
  assert.deepEqual(contents, ["first", "after the crash"]);
});
