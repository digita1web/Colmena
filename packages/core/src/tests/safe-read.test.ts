import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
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
