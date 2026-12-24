import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { SessionManager } from "../session";

const WORKING_METHOD = ["research-first", "running-spikes", "pushback", "writing-tests", "simplifying-a-codebase"];
const bundledRoot = fileURLToPath(new URL("../../templates/skills/bundled", import.meta.url));
const originalHome = process.env.HOME;
const directories: string[] = [];

afterEach(() => {
  if (originalHome === undefined) delete process.env.HOME;
  else process.env.HOME = originalHome;
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

test("the working-method skills are bundled and listed with their descriptions", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-bundled-"));
  directories.push(root);
  process.env.HOME = root;
  const manager = new SessionManager({
    projectRoot: root,
    createOpenAIClient: () => ({ client: null, model: "m", thinkingEnabled: false }),
    getResolvedSettings: () => ({ model: "m" }),
    renderMarkdown: (text) => text,
    onAssistantMessage: () => undefined,
  });
  const skills = await manager.listSkills();
  for (const name of WORKING_METHOD) {
    const skill = skills.find((item) => item.name === name);
    assert.ok(skill, `${name} is listed`);
    assert.equal(skill.path, `bundled:${name}/SKILL.md`);
    assert.ok(skill.description.length > 40, `${name} has a usable description`);
  }
});

test("each working-method skill keeps the author's MIT license and the Colmena notes", () => {
  for (const name of WORKING_METHOD) {
    const license = fs.readFileSync(path.join(bundledRoot, name, "LICENSE"), "utf8");
    assert.match(license, /MIT License/);
    assert.match(license, /Matt Schoen/);
    const skill = fs.readFileSync(path.join(bundledRoot, name, "SKILL.md"), "utf8");
    assert.match(skill, /^---\nname: /, `${name} starts with front matter`);
    assert.match(skill, /## Colmena notes/);
    assert.match(skill, /skills-working-method/);
  }
});

const SUPERPOWERS = ["verification-before-completion", "systematic-debugging", "requesting-code-review"];

test("the superpowers skills are bundled with their MIT license, Colmena notes and listed resources", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-bundled-"));
  directories.push(root);
  process.env.HOME = root;
  const manager = new SessionManager({
    projectRoot: root,
    createOpenAIClient: () => ({ client: null, model: "m", thinkingEnabled: false }),
    getResolvedSettings: () => ({ model: "m" }),
    renderMarkdown: (text) => text,
    onAssistantMessage: () => undefined,
  });
  const skills = await manager.listSkills();
  for (const name of SUPERPOWERS) {
    const license = fs.readFileSync(path.join(bundledRoot, name, "LICENSE"), "utf8");
    assert.match(license, /MIT License/);
    assert.match(license, /Jesse Vincent/);
    const skill = fs.readFileSync(path.join(bundledRoot, name, "SKILL.md"), "utf8");
    assert.match(skill, new RegExp(`^---\\nname: ${name}\\n`));
    assert.match(skill, /## Colmena notes/);
    assert.match(skill, /obra\/superpowers/);
    assert.equal(skills.find((item) => item.name === name)?.path, `bundled:${name}/SKILL.md`);
  }
  // Files the debugging skill points to "in this directory" ship with it.
  for (const file of ["root-cause-tracing.md", "defense-in-depth.md", "condition-based-waiting.md"])
    assert.ok(fs.existsSync(path.join(bundledRoot, "systematic-debugging", file)), file);
});

test("links from a skill to its reference files resolve", () => {
  for (const name of WORKING_METHOD) {
    const skill = fs.readFileSync(path.join(bundledRoot, name, "SKILL.md"), "utf8");
    for (const [, target] of skill.matchAll(/\]\((references\/[^)#]+)\)/g)) {
      assert.ok(fs.existsSync(path.join(bundledRoot, name, target)), `${name} links to missing ${target}`);
    }
  }
});
