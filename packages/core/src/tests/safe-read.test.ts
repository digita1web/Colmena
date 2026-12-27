import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
import { readFileInside } from "../common/safe-read";

test(
  "readFileInside reads only files that really live inside (review M3)",
  { skip: process.platform === "win32" },
  (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-safe-read-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const project = path.join(root, "project");
    fs.mkdirSync(project);
    fs.writeFileSync(path.join(project, "inside.txt"), "inside");
    fs.writeFileSync(path.join(root, "secret.txt"), "secret");
    fs.symlinkSync(path.join(root, "secret.txt"), path.join(project, "link.txt"));
    fs.symlinkSync(path.join(project, "inside.txt"), path.join(project, "inner-link.txt"));
    assert.equal(readFileInside(path.join(project, "inside.txt"), [project]), "inside");
    assert.equal(readFileInside(path.join(project, "inner-link.txt"), [project]), "inside");
    assert.equal(readFileInside(path.join(project, "link.txt"), [project]), undefined);
    assert.equal(readFileInside(path.join(project, "missing.txt"), [project]), undefined);
    assert.equal(readFileInside(path.join(project, "inside.txt"), [project], 3), undefined, "larger than the limit");
  }
);

test("a FIFO is refused instead of hanging the lookup (re-review 7)", { skip: process.platform === "win32" }, (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-safe-read-fifo-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const fifo = path.join(root, "x.py");
  spawnSync("mkfifo", [fifo]);
  assert.equal(readFileInside(fifo, [root]), undefined);
});

test(
  "a FIFO named AGENTS.md or tsconfig.json does not hang Colmena (round 3)",
  { skip: process.platform === "win32" },
  async (t) => {
    const { readRegularFile } = await import("../common/safe-read");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-fifo-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    for (const name of ["AGENTS.md", "tsconfig.json"]) spawnSync("mkfifo", [path.join(root, name)]);
    assert.throws(() => readRegularFile(path.join(root, "AGENTS.md")), /Not a regular file/);
    const ts = await import("typescript");
    const { CodeIntel } = await import("../common/code-intel");
    fs.writeFileSync(path.join(root, "a.ts"), "export const x = 1;\n");
    const intel = new CodeIntel(ts, path.dirname(require.resolve("typescript/lib/lib.d.ts")));
    const result = intel.checkFile(root, path.join(root, "a.ts"), null, "export const x: string = 1;\n");
    assert.equal(result.status, "skipped");
  }
);
