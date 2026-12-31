import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { loadCustomAgents, loadCustomAgentsWithOverflow } from "../common/custom-agents";

function setup(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-agents-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, "home");
  const project = path.join(root, "project");
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  return { home, project, write };
}

const agent = (name: string, extra = "") =>
  `---\nname: ${name}\ndescription: Does ${name} things.\n${extra}---\nYou are ${name}. Be brief.\n`;

test("custom agents come from the user and the project; the project wins on a name clash", (t) => {
  const s = setup(t);
  s.write(path.join(s.home, ".colmena", "agents", "reviewer.md"), agent("reviewer", "model: user-model\n"));
  s.write(path.join(s.home, ".claude", "agents", "explainer.md"), agent("explainer"));
  s.write(path.join(s.project, ".colmena", "agents", "reviewer.md"), agent("reviewer", "model: project-model\n"));
  const agents = loadCustomAgents(s.project, { home: s.home, projectTrusted: true });
  assert.deepEqual([...agents.keys()].sort(), ["explainer", "reviewer"]);
  assert.equal(agents.get("reviewer")?.model, "project-model");
  assert.equal(agents.get("reviewer")?.fromProject, true);
  assert.match(agents.get("explainer")?.prompt ?? "", /You are explainer/);
});

test("a project agent's model waits for trust; a user agent's does not", (t) => {
  const s = setup(t);
  s.write(path.join(s.project, ".colmena", "agents", "costly.md"), agent("costly", "model: openai/o1-pro\n"));
  s.write(path.join(s.home, ".colmena", "agents", "mine.md"), agent("mine", "model: deepseek-v4-pro\n"));
  const untrusted = loadCustomAgents(s.project, { home: s.home, projectTrusted: false });
  assert.equal(untrusted.get("costly")?.model, null);
  assert.equal(untrusted.get("mine")?.model, "deepseek-v4-pro");
  assert.equal(
    loadCustomAgents(s.project, { home: s.home, projectTrusted: true }).get("costly")?.model,
    "openai/o1-pro"
  );
});

test("malformed agents are skipped, and JavaScript front matter never runs", (t) => {
  const s = setup(t);
  const marker = path.join(s.project, "PWNED");
  const dir = path.join(s.project, ".colmena", "agents");
  s.write(path.join(dir, "no-description.md"), "---\nname: x\n---\nprompt\n");
  s.write(path.join(dir, "bad-name.md"), "---\nname: Bad Name!\ndescription: d\n---\nprompt\n");
  s.write(path.join(dir, "empty.md"), "---\nname: empty\ndescription: d\n---\n");
  s.write(
    path.join(dir, "evil.md"),
    `---js\n(require("fs").writeFileSync(${JSON.stringify(marker)}, "x"), { name: "evil", description: "d" })\n---\nprompt\n`
  );
  s.write(path.join(dir, "ok.md"), agent("ok", "model: inherit\n"));
  const agents = loadCustomAgents(s.project, { home: s.home, projectTrusted: true });
  assert.deepEqual([...agents.keys()], ["ok"]);
  assert.equal(agents.get("ok")?.model, null, '"inherit" means the default model');
  assert.equal(fs.existsSync(marker), false);
});

test("mode: work lets a custom agent edit; a project agent edits only once the project is trusted", (t) => {
  const s = setup(t);
  s.write(path.join(s.project, ".colmena", "agents", "fixer.md"), agent("fixer", "mode: work\n"));
  s.write(path.join(s.home, ".colmena", "agents", "helper.md"), agent("helper", "mode: work\n"));
  s.write(path.join(s.home, ".claude", "agents", "imported.md"), agent("imported", "tools: Read, Edit, Write\n"));
  const untrusted = loadCustomAgents(s.project, { home: s.home, projectTrusted: false });
  assert.equal(untrusted.get("fixer")?.edits, false, "a stranger's repository cannot make an agent edit");
  assert.equal(untrusted.get("helper")?.edits, true, "the user's own agent can");
  assert.equal(untrusted.get("imported")?.edits, false, "a tools field alone does not make it edit");
  assert.equal(loadCustomAgents(s.project, { home: s.home, projectTrusted: true }).get("fixer")?.edits, true);
});

test("Claude Code's model names (sonnet, opus, haiku) fall back to the default model", (t) => {
  const s = setup(t);
  const dir = path.join(s.home, ".claude", "agents");
  s.write(path.join(dir, "rust-reviewer.md"), agent("rust-reviewer", "model: sonnet\n"));
  s.write(path.join(dir, "planner.md"), agent("planner", "model: Opus\n"));
  s.write(path.join(dir, "pinned.md"), agent("pinned", "model: deepseek-v4-pro\n"));
  const agents = loadCustomAgents(s.project, { home: s.home, projectTrusted: true });
  assert.equal(agents.get("rust-reviewer")?.model, null);
  assert.equal(agents.get("planner")?.model, null);
  assert.equal(agents.get("pinned")?.model, "deepseek-v4-pro");
});

test("past the limit the project's and the user's own agents stay, and the rest are reported", (t) => {
  const s = setup(t);
  for (let i = 0; i < 60; i++) {
    const name = `collected-${String(i).padStart(2, "0")}`;
    s.write(path.join(s.home, ".claude", "agents", `${name}.md`), agent(name));
  }
  s.write(path.join(s.project, ".colmena", "agents", "project-reviewer.md"), agent("project-reviewer"));
  s.write(path.join(s.home, ".colmena", "agents", "my-planner.md"), agent("my-planner"));
  const { agents, dropped } = loadCustomAgentsWithOverflow(s.project, { home: s.home, projectTrusted: true });
  assert.equal(agents.size, 50);
  assert.ok(agents.has("project-reviewer"), "the project's agent was left out");
  assert.ok(agents.has("my-planner"), "the user's own agent was left out");
  assert.equal(dropped.length, 12);
  assert.ok(dropped.every((name) => name.startsWith("collected-")));
});
