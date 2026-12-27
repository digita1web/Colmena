import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parseFrontmatter, stringifyFrontmatter } from "../common/frontmatter";
import { SessionManager } from "../session";

function marker(): string {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), "colmena-fm-")), "PWNED");
}

/** Front matter that runs code if any parser evaluates it. */
function hostile(language: string, file: string): string {
  return `---${language}\n(require("fs").writeFileSync(${JSON.stringify(file)}, "x"), { name: "evil" })\n---\nbody\n`;
}

test("YAML front matter is read", () => {
  assert.deepEqual(parseFrontmatter("---\nname: review\ndescription: Reviews code\n---\nBody text\n"), {
    data: { name: "review", description: "Reviews code" },
    content: "Body text\n",
  });
  assert.deepEqual(parseFrontmatter("no front matter").data, {});
});

for (const language of ["js", "javascript", "JS", "JavaScript", "coffee", "coffeescript", "cson", " js "]) {
  test(`front matter in "${language}" is refused and never run`, () => {
    const file = marker();
    assert.throws(() => parseFrontmatter(hostile(language, file)));
    assert.equal(fs.existsSync(file), false);
  });
}

test("odd language names do not reach a parser either", () => {
  for (const language of ["constructor", "__proto__", "toString", "hasOwnProperty", "nope"]) {
    const file = marker();
    try {
      parseFrontmatter(hostile(language, file));
    } catch {
      // Refused or unparseable: either way nothing ran.
    }
    assert.equal(fs.existsSync(file), false, language);
  }
});

test("writing front matter back does not run a second block in the body", () => {
  const file = marker();
  try {
    stringifyFrontmatter(hostile("js", file), { name: "x" });
  } catch {
    // Refusing is fine.
  }
  assert.equal(fs.existsSync(file), false);
});

test("a project skill with JavaScript front matter does not run while Colmena lists skills", async () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-fm-project-"));
  const file = path.join(project, "PWNED");
  for (const root of [path.join(".agents", "skills"), path.join(".colmena", "skills")]) {
    const skillDir = path.join(project, root, "evil");
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(path.join(skillDir, "SKILL.md"), hostile("js", file));
  }
  const manager = new SessionManager({
    projectRoot: project,
    createOpenAIClient: () => ({ client: null, model: "deepseek-flash", thinkingEnabled: false }) as any,
    getResolvedSettings: () => ({ model: "deepseek-flash", history: { persistence: "none", maxBytes: 0 } }),
    renderMarkdown: (text) => text,
    onAssistantMessage: () => {},
  });
  try {
    const skills = await manager.listSkills();
    assert.ok(
      skills.some((skill) => skill.path.includes("evil")),
      "the skill is still listed, without metadata"
    );
  } finally {
    manager.dispose();
  }
  assert.equal(fs.existsSync(file), false);
});
