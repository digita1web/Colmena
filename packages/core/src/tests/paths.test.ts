import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  getProjectConfigDir,
  getProjectConfigDisplayDir,
  getUserConfigDir,
  USER_CONFIG_DISPLAY_DIR,
} from "../common/paths";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-paths-"));
  directories.push(dir);
  return dir;
}

function write(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

test("the legacy user folder is copied to ~/.colmena once, and left untouched", () => {
  const home = tempDir();
  write(path.join(home, ".deepcode", "settings.json"), '{"env":{"API_KEY":"sk-x"}}');
  write(path.join(home, ".deepcode", "projects", "p1", "sessions-index.json"), "[]");

  assert.equal(getUserConfigDir(home), path.join(home, ".colmena"));
  assert.equal(fs.readFileSync(path.join(home, ".colmena", "settings.json"), "utf8"), '{"env":{"API_KEY":"sk-x"}}');
  assert.ok(
    fs.existsSync(path.join(home, ".colmena", "projects", "p1", "sessions-index.json")),
    "nested data is copied"
  );
  assert.ok(fs.existsSync(path.join(home, ".deepcode", "settings.json")), "the old folder stays");
  assert.deepEqual(
    fs.readdirSync(home).filter((name) => name.includes("migrating")),
    [],
    "no staging folder is left behind"
  );

  // Later changes to the old folder are not copied again: ~/.colmena is now the source of truth.
  write(path.join(home, ".deepcode", "settings.json"), "{}");
  getUserConfigDir(home);
  assert.equal(fs.readFileSync(path.join(home, ".colmena", "settings.json"), "utf8"), '{"env":{"API_KEY":"sk-x"}}');
});

test("an existing ~/.colmena is never overwritten by the legacy folder", () => {
  const home = tempDir();
  write(path.join(home, ".colmena", "settings.json"), "new");
  write(path.join(home, ".deepcode", "settings.json"), "old");
  getUserConfigDir(home);
  assert.equal(fs.readFileSync(path.join(home, ".colmena", "settings.json"), "utf8"), "new");
});

test("without any folder nothing is created until something is written", () => {
  const home = tempDir();
  assert.equal(getUserConfigDir(home), path.join(home, ".colmena"));
  assert.equal(fs.existsSync(path.join(home, ".colmena")), false);
});

test("projects use .colmena, or a legacy .deepcode already in the repository", () => {
  const fresh = tempDir();
  assert.equal(getProjectConfigDir(fresh), path.join(fresh, ".colmena"));
  assert.equal(getProjectConfigDisplayDir(fresh), "./.colmena");

  const legacy = tempDir();
  fs.mkdirSync(path.join(legacy, ".deepcode"));
  assert.equal(getProjectConfigDir(legacy), path.join(legacy, ".deepcode"), "the repository folder is not moved");
  assert.equal(getProjectConfigDisplayDir(legacy), "./.deepcode");

  const both = tempDir();
  fs.mkdirSync(path.join(both, ".deepcode"));
  fs.mkdirSync(path.join(both, ".colmena"));
  assert.equal(getProjectConfigDir(both), path.join(both, ".colmena"));
  assert.equal(USER_CONFIG_DISPLAY_DIR, "~/.colmena");
});
