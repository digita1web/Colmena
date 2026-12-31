import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { WorkspaceGuard, isGuardableRoot } from "../common/workspace-guard";

function workspace(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-guard-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const project = path.join(root, "project");
  const write = (file: string, content: string) => {
    fs.mkdirSync(path.dirname(path.join(project, file)), { recursive: true });
    fs.writeFileSync(path.join(project, file), content);
  };
  const read = (file: string) => fs.readFileSync(path.join(project, file), "utf8");
  const exists = (file: string) => fs.existsSync(path.join(project, file));
  write("src/a.ts", "export const a = 1;\n");
  write("src/b.ts", "export const b = 2;\n");
  write(".gitignore", "secret.env\n");
  write("secret.env", "TOKEN=1\n");
  write("node_modules/pkg/index.js", "module.exports = 1;\n");
  const guard = new WorkspaceGuard(project, path.join(root, "storage"));
  return { project, write, read, exists, guard };
}

test("changes made after the snapshot are listed and put back", async (t) => {
  const w = workspace(t);
  const before = await w.guard.snapshot();
  assert.ok(before, "Git is available in CI and here");

  w.write("src/a.ts", "export const a = 999;\n");
  fs.rmSync(path.join(w.project, "src/b.ts"));
  w.write("src/new.ts", "export const n = 0;\n");

  const after = (await w.guard.snapshot())!;
  const changes = await w.guard.changes(before!, after);
  assert.deepEqual(
    [...changes].sort((x, y) => x.path.localeCompare(y.path)),
    [
      { path: "src/a.ts", change: "modified" },
      { path: "src/b.ts", change: "deleted" },
      { path: "src/new.ts", change: "added" },
    ]
  );

  await w.guard.restore(before!, changes);
  assert.equal(w.read("src/a.ts"), "export const a = 1;\n");
  assert.equal(w.read("src/b.ts"), "export const b = 2;\n");
  assert.equal(w.exists("src/new.ts"), false);
  assert.equal(await w.guard.snapshot(), before, "the project is exactly as before");
});

test("ignored files and generated folders are neither watched nor touched", async (t) => {
  const w = workspace(t);
  const before = (await w.guard.snapshot())!;
  w.write("secret.env", "TOKEN=2\n");
  w.write("node_modules/pkg/index.js", "module.exports = 2;\n");
  w.write("coverage/lcov.info", "data\n");
  assert.deepEqual(await w.guard.changes(before, (await w.guard.snapshot())!), []);
  assert.equal(w.read("secret.env"), "TOKEN=2\n");
});

test("the project's own Git repository is left alone", async (t) => {
  const w = workspace(t);
  assert.equal(fs.existsSync(path.join(w.project, ".git")), false, "the guard keeps its repository elsewhere");
  await w.guard.snapshot();
  assert.equal(fs.existsSync(path.join(w.project, ".git")), false);
});

test("the home folder and the folders that contain it are not photographed", () => {
  const home = path.join(path.sep, "home", "someone");
  assert.equal(isGuardableRoot(home, home), false);
  assert.equal(isGuardableRoot(path.dirname(home), home), false);
  assert.equal(isGuardableRoot(path.parse(home).root, home), false);
  assert.equal(isGuardableRoot(path.join(home, "dev", "app"), home), true);
  assert.equal(isGuardableRoot(path.join(path.sep, "srv", "app"), home), true);
});
