import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { SessionManager } from "../session";

function manager(t: import("node:test").TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-storage-"));
  const storage = path.join(root, "storage");
  const m = new SessionManager({
    projectRoot: root,
    createOpenAIClient: () => ({ client: null, model: "deepseek-flash", thinkingEnabled: false }) as any,
    getResolvedSettings: () => ({ model: "deepseek-flash", history: { persistence: "none", maxBytes: 0 } }),
    renderMarkdown: (text) => text,
    onAssistantMessage: () => {},
  });
  const internal = m as any;
  internal.getProjectStorage = () => ({
    projectCode: "test",
    projectDir: storage,
    sessionsIndexPath: path.join(storage, "sessions-index.json"),
  });
  t.after(() => {
    m.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { internal, storage };
}

test("a damaged session index is kept aside instead of being overwritten (audit M7)", (t) => {
  const { internal, storage } = manager(t);
  fs.mkdirSync(storage, { recursive: true });
  const indexPath = path.join(storage, "sessions-index.json");
  fs.writeFileSync(indexPath, '{"version":1,"entries":[{"id":"abc"');
  const index = internal.loadSessionsIndex();
  assert.deepEqual(index.entries, []);
  const kept = fs.readdirSync(storage).filter((name) => name.startsWith("sessions-index.json.damaged-"));
  assert.equal(kept.length, 1);
  assert.equal(fs.readFileSync(path.join(storage, kept[0]!), "utf8"), '{"version":1,"entries":[{"id":"abc"');
});

test("conversations and the index are private to the user (audit M8)", { skip: process.platform === "win32" }, (t) => {
  const { internal, storage } = manager(t);
  const previous = process.umask(0o002);
  t.after(() => process.umask(previous));
  internal.saveSessionsIndex({ version: 1, entries: [], originalPath: "/p" });
  internal.appendSessionMessage("s1", { id: "m", sessionId: "s1", role: "user", content: "secret" });
  const mode = (file: string) => (fs.statSync(file).mode & 0o777).toString(8);
  assert.equal(mode(storage), "700");
  assert.equal(mode(path.join(storage, "sessions-index.json")), "600");
  assert.equal(mode(path.join(storage, "s1.jsonl")), "600");
});
