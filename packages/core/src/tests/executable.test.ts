import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { resolveExecutable } from "../common/executable";

function makeProgram(dir: string, name: string): string {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, "#!/bin/sh\n", { mode: 0o755 });
  return file;
}

test("a program is found on PATH, never in the project or through relative PATH entries", () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "colmena-exe-")));
  try {
    const project = path.join(root, "project");
    const planted = makeProgram(path.join(project, "node_modules", ".bin"), "tool");
    makeProgram(project, "tool");
    const real = makeProgram(path.join(root, "bin"), "tool");
    const env = {
      PATH: [".", "node_modules/.bin", path.join(project, "node_modules", ".bin"), path.join(root, "bin")].join(
        path.delimiter
      ),
    };
    assert.equal(resolveExecutable("tool", project, env), real);
    assert.notEqual(resolveExecutable("tool", project, env), planted);

    const none = { PATH: [".", path.join(project, "node_modules", ".bin")].join(path.delimiter) };
    assert.match(resolveExecutable("tool", project, none), /colmena-not-found-tool$/);
    assert.equal(resolveExecutable("/usr/bin/env", project, env), "/usr/bin/env", "a path is used as written");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("with the home folder as the project, toolchains inside home are still found", () => {
  const home = os.homedir();
  const toolDir = fs.realpathSync(fs.mkdtempSync(path.join(home, ".colmena-exe-test-")));
  try {
    const program = makeProgram(toolDir, "hometool");
    assert.equal(resolveExecutable("hometool", home, { PATH: toolDir }), program);
  } finally {
    fs.rmSync(toolDir, { recursive: true, force: true });
  }
});
