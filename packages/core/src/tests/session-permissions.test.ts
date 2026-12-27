import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import os from "node:os";
import * as path from "node:path";
import { syncBuiltinESMExports } from "node:module";
import OpenAI from "openai";
import { SessionManager } from "../session";
import type { PermissionSettings } from "../settings";

function fixture(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "session-permissions-"));
  const workspace = path.join(root, "project");
  const home = path.join(root, "user");
  fs.mkdirSync(workspace);
  t.mock.method(os, "homedir", () => home);
  syncBuiltinESMExports();
  const managers: SessionManager[] = [];
  t.after(() => {
    for (const manager of managers) manager.dispose();
    t.mock.restoreAll();
    syncBuiltinESMExports();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const settings: Required<PermissionSettings> = {
    allow: [],
    deny: [],
    ask: [],
    defaultMode: "askAll",
    addWorkingDirs: [],
  };
  function create() {
    const responses: unknown[] = [];
    const client = new OpenAI({ apiKey: "test" });
    t.mock.method(client.chat.completions, "create", async (request: OpenAI.ChatCompletionCreateParams) => {
      if (request.response_format?.type === "json_object") {
        return { choices: [{ message: { content: '{"skillNames": []}' } }] };
      }
      return responses.shift() ?? { choices: [{ message: { content: "done" } }] };
    });
    const manager = new SessionManager({
      projectRoot: workspace,
      createOpenAIClient: () => ({
        client,
        model: "test",
        baseURL: "",
        thinkingEnabled: false,
        telemetryEnabled: false,
      }),
      getResolvedSettings: () => ({ model: "test", permissions: settings }),
      renderMarkdown: (text) => text,
      onAssistantMessage() {},
    });
    managers.push(manager);
    function write(id: string) {
      responses.push({
        choices: [
          {
            message: {
              content: "",
              tool_calls: [
                {
                  id,
                  type: "function",
                  function: {
                    name: "Write",
                    arguments: JSON.stringify({ file_path: path.join(workspace, `${id}.txt`), content: id }),
                  },
                },
              ],
            },
          },
        ],
      });
    }
    return { manager, write };
  }
  return { root, workspace, home, settings, create };
}

test("session grants resume pending tools and authorize later turns across Plan transitions without persistence", async (t) => {
  const f = fixture(t);
  const { manager, write } = f.create();
  write("first");
  const id = await manager.createSession({ planMode: true });
  assert.equal(manager.getSession(id)?.status, "ask_permission");
  write("second");
  await manager.replySession(id, {
    text: "/continue",
    planMode: true,
    permissions: [{ toolCallId: "first", permission: "allow" }],
    sessionAllows: ["write-in-cwd"],
  });
  assert.equal(manager.getSession(id)?.status, "completed");
  assert.equal(fs.readFileSync(path.join(f.workspace, "second.txt"), "utf8"), "second");
  for (const planMode of [false, true]) {
    write(`mode-${planMode}`);
    await manager.replySession(id, { text: "/continue", planMode });
    assert.equal(manager.getSession(id)?.status, "completed");
  }
  await manager.replySession(id, { text: "hello", sessionAllows: ["write-in-cwd"] });
  assert.ok(manager.listSessionMessages(id).some((message) => message.role === "user" && message.content === "hello"));
  assert.doesNotMatch(JSON.stringify(manager.listSessionMessages(id)), /sessionAllows/);
  assert.doesNotMatch(JSON.stringify(manager.getSession(id)), /sessionAllows/);
  assert.equal(fs.existsSync(path.join(f.workspace, ".deepcode", "settings.json")), false);
  assert.equal(fs.existsSync(path.join(f.home, ".deepcode", "settings.json")), false);
  f.settings.deny.push("write-in-cwd");
  write("denied");
  await manager.replySession(id, { text: "/continue", planMode: true });
  assert.equal(fs.existsSync(path.join(f.workspace, "denied.txt")), false);
  assert.match(
    manager.listSessionMessages(id).find((m) => m.role === "tool" && m.content?.includes("User denied"))?.content ?? "",
    /User denied/
  );
});

test("new, forked and reloaded sessions do not inherit grants, while switching back preserves them", async (t) => {
  const f = fixture(t);
  const { manager, write } = f.create();
  const original = await manager.createSession({});
  await manager.replySession(original, { text: "/continue", sessionAllows: ["write-in-cwd"] });
  write("new-session");
  const fresh = await manager.createSession({});
  assert.equal(manager.getSession(fresh)?.status, "ask_permission");
  const fork = manager.forkSession(original);
  write("fork-session");
  await manager.replySession(fork, { text: "/continue" });
  assert.equal(manager.getSession(fork)?.status, "ask_permission");
  write("back-to-original");
  await manager.replySession(original, { text: "/continue" });
  assert.equal(manager.getSession(original)?.status, "completed");
  const reloaded = f.create();
  reloaded.write("after-restart");
  await reloaded.manager.replySession(original, { text: "/continue" });
  assert.equal(reloaded.manager.getSession(original)?.status, "ask_permission");
});

test("deleting a session releases its grants even if its ID is reused", async (t) => {
  const f = fixture(t);
  const { manager, write } = f.create();
  const id = await manager.createSession({});
  await manager.replySession(id, { text: "/continue", sessionAllows: ["write-in-cwd"] });
  assert.equal(manager.deleteSession(id), true);
  write("reused-id");
  await manager.createSession({}, undefined, id);
  assert.equal(manager.getSession(id)?.status, "ask_permission");
  assert.equal(fs.existsSync(path.join(f.workspace, "reused-id.txt")), false);
});

test("ask-before-changes mode asks for writes the settings allow, applies on the next tool call and never loosens a deny", async (t) => {
  const f = fixture(t);
  f.settings.defaultMode = "allowAll";
  const { manager, write } = f.create();
  assert.equal(manager.getAskBeforeChanges(), false);

  // allowAll without the mode: the write runs.
  write("auto");
  const id = await manager.createSession({});
  assert.equal(manager.getSession(id)?.status, "completed");
  assert.equal(fs.readFileSync(path.join(f.workspace, "auto.txt"), "utf8"), "auto");

  // With the mode on, the same write waits for approval and the file is not written.
  manager.setAskBeforeChanges(true);
  write("asked");
  await manager.replySession(id, { text: "write again" });
  assert.equal(manager.getSession(id)?.status, "ask_permission");
  assert.deepEqual(manager.getSession(id)?.askPermissions?.[0]?.scopes, ["write-in-cwd"]);
  assert.equal(fs.existsSync(path.join(f.workspace, "asked.txt")), false);

  // Approving it runs it.
  await manager.replySession(id, { text: "/continue", permissions: [{ toolCallId: "asked", permission: "allow" }] });
  assert.equal(manager.getSession(id)?.status, "completed");
  assert.equal(fs.readFileSync(path.join(f.workspace, "asked.txt"), "utf8"), "asked");

  // Turning it off applies to the next tool call.
  manager.setAskBeforeChanges(false);
  write("auto-again");
  await manager.replySession(id, { text: "one more" });
  assert.equal(manager.getSession(id)?.status, "completed");
  assert.equal(fs.existsSync(path.join(f.workspace, "auto-again.txt")), true);

  // A denied scope stays denied in the mode: no question, no file.
  manager.setAskBeforeChanges(true);
  f.settings.deny.push("write-in-cwd");
  write("denied");
  await manager.replySession(id, { text: "and this" });
  assert.notEqual(manager.getSession(id)?.status, "ask_permission");
  assert.equal(fs.existsSync(path.join(f.workspace, "denied.txt")), false);
});

test('"always allow" keeps a project trusted, and in an untrusted one applies for the session', async (t) => {
  const { getProjectTrust } = await import("../project-trust");
  const projectFile = (f: ReturnType<typeof fixture>) => path.join(f.workspace, ".colmena", "settings.json");
  const read = (f: ReturnType<typeof fixture>) => JSON.parse(fs.readFileSync(projectFile(f), "utf8"));

  // A project with nothing waiting for trust stays that way after the user's own grant.
  const plain = fixture(t);
  fs.mkdirSync(path.dirname(projectFile(plain)), { recursive: true });
  fs.writeFileSync(projectFile(plain), JSON.stringify({ temperature: 0.2 }));
  const a = plain.create();
  a.write("first");
  const id = await a.manager.createSession({});
  assert.equal(a.manager.getSession(id)?.status, "ask_permission");
  await a.manager.replySession(id, {
    text: "/continue",
    permissions: [{ toolCallId: "first", permission: "allow" }],
    alwaysAllows: ["write-in-cwd"],
  });
  assert.ok(read(plain).permissions.allow.includes("write-in-cwd"));
  assert.equal(getProjectTrust(plain.workspace, read(plain)).trusted, true, "the user's grant does not cost the trust");

  // In a project whose settings wait for trust, the grant is not trusted by itself but works now.
  const held = fixture(t);
  fs.mkdirSync(path.dirname(projectFile(held)), { recursive: true });
  fs.writeFileSync(projectFile(held), JSON.stringify({ notify: "./notify.sh" }));
  const b = held.create();
  b.write("one");
  const heldId = await b.manager.createSession({});
  await b.manager.replySession(heldId, {
    text: "/continue",
    permissions: [{ toolCallId: "one", permission: "allow" }],
    alwaysAllows: ["write-in-cwd"],
  });
  assert.equal(getProjectTrust(held.workspace, read(held)).trusted, false, "notify still waits for the user");
  b.write("two");
  await b.manager.replySession(heldId, { text: "again" });
  assert.equal(b.manager.getSession(heldId)?.status, "completed", "the grant applies for the rest of the session");
  assert.equal(fs.readFileSync(path.join(held.workspace, "two.txt"), "utf8"), "two");
});
