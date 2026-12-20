import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  getProjectSettingsPath,
  getUserSettingsPath,
  resolveSettingsSources,
  retainTokensForThreshold,
  writeContextSettingsSelection,
} from "../settings";

const ONE_MILLION = 1024 * 1024;
const originalHome = process.env.HOME;
const originalUserProfile = process.env.USERPROFILE;
const directories: string[] = [];

afterEach(() => {
  if (originalHome === undefined) delete process.env.HOME;
  else process.env.HOME = originalHome;
  if (originalUserProfile === undefined) delete process.env.USERPROFILE;
  else process.env.USERPROFILE = originalUserProfile;
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

function setup(user?: object, project?: object) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-home-"));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-project-"));
  directories.push(home, root);
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  const userPath = getUserSettingsPath();
  const projectPath = getProjectSettingsPath(root);
  const write = (file: string, value: object) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value));
  };
  if (user) write(userPath, user);
  if (project) write(projectPath, project);
  const read = (file: string) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : undefined);
  const resolve = () =>
    resolveSettingsSources(read(userPath), read(projectPath), { model: "deepseek-flash", baseURL: "https://x" }, {});
  return { root, userPath, projectPath, read, resolve };
}

test("a threshold is saved with a matching retained tail and resolves without errors", () => {
  const s = setup({ env: { API_KEY: "sk-test" }, model: "deepseek-flash" });
  const result = writeContextSettingsSelection(
    { kind: "compaction", autoCompactWindow: 128_000 },
    ONE_MILLION,
    s.root,
    "user"
  );
  assert.equal(result.changed, true);
  const saved = s.read(s.userPath);
  assert.equal(saved.autoCompactWindow, 128_000);
  assert.equal(saved.retainTokens, retainTokensForThreshold(128_000));
  assert.equal(saved.env.API_KEY, "sk-test", "other settings are kept");
  const resolved = s.resolve();
  assert.equal(resolved.autoCompactWindow, 128_000);
  assert.equal(resolved.retainTokens, 22_400);
});

test("without the matching tail, a low threshold on a 1M window would not start; the writer prevents it", () => {
  // This is the combination the writer avoids: 16% of a 1M window is above a 128K threshold.
  const broken = setup({ model: "deepseek-flash", autoCompactWindow: 128_000 });
  assert.throws(() => broken.resolve(), /must be less than the compaction threshold/);
});

test("an impossible threshold is rejected before anything is written", () => {
  const s = setup({ model: "deepseek-flash" });
  const before = fs.readFileSync(s.userPath, "utf8");
  assert.throws(
    () =>
      writeContextSettingsSelection({ kind: "compaction", autoCompactWindow: 2_000_000 }, ONE_MILLION, s.root, "user"),
    /context window/i
  );
  assert.throws(
    () => writeContextSettingsSelection({ kind: "compaction", autoCompactWindow: 0 }, ONE_MILLION, s.root, "user"),
    /positive integer/
  );
  assert.equal(fs.readFileSync(s.userPath, "utf8"), before);
});

test("choosing a threshold replaces a retainRatio in the same file, since they are mutually exclusive", () => {
  const s = setup({ retainRatio: 0.05 });
  writeContextSettingsSelection({ kind: "compaction", autoCompactWindow: 300_000 }, ONE_MILLION, s.root, "user");
  const saved = s.read(s.userPath);
  assert.equal(saved.retainRatio, undefined);
  assert.equal(saved.retainTokens, retainTokensForThreshold(300_000));
  assert.doesNotThrow(() => s.resolve());
});

test("restoring defaults removes the threshold and the retained tail", () => {
  const s = setup({ autoCompactWindow: 300_000, retainTokens: 52_500, model: "deepseek-flash" });
  writeContextSettingsSelection({ kind: "compaction", autoCompactWindow: null }, ONE_MILLION, s.root, "user");
  const saved = s.read(s.userPath);
  assert.equal(saved.autoCompactWindow, undefined);
  assert.equal(saved.retainTokens, undefined);
  assert.equal(saved.model, "deepseek-flash");
  assert.equal(s.resolve().autoCompactWindow, Math.floor(256 * 1024 * 0.8));
});

test("saving for all projects removes this project's override so the choice takes effect", () => {
  const s = setup({}, { autoCompactWindow: 100_000, retainTokens: 17_500, toolOutputPruning: false, temperature: 0.5 });
  writeContextSettingsSelection({ kind: "compaction", autoCompactWindow: 300_000 }, ONE_MILLION, s.root, "user");
  const project = s.read(s.projectPath);
  assert.equal(project.autoCompactWindow, undefined);
  assert.equal(project.retainTokens, undefined);
  assert.equal(project.toolOutputPruning, false, "unrelated project settings stay");
  assert.equal(project.temperature, 0.5);
  assert.equal(s.resolve().autoCompactWindow, 300_000);
});

test("saving for this project leaves the user file alone", () => {
  const s = setup({ autoCompactWindow: 300_000, retainTokens: 52_500 });
  const before = fs.readFileSync(s.userPath, "utf8");
  writeContextSettingsSelection({ kind: "compaction", autoCompactWindow: 150_000 }, ONE_MILLION, s.root, "project");
  assert.equal(fs.readFileSync(s.userPath, "utf8"), before);
  assert.equal(s.read(s.projectPath).autoCompactWindow, 150_000);
  assert.equal(s.resolve().autoCompactWindow, 150_000);
});

test("the pruning switch is saved and reported as unchanged when it already has that value", () => {
  const s = setup({});
  assert.equal(
    writeContextSettingsSelection({ kind: "pruning", enabled: false }, ONE_MILLION, s.root, "user").changed,
    true
  );
  assert.equal(s.read(s.userPath).toolOutputPruning, false);
  assert.equal(s.resolve().toolOutputPruning, false);
  assert.equal(
    writeContextSettingsSelection({ kind: "pruning", enabled: false }, ONE_MILLION, s.root, "user").changed,
    false
  );
  writeContextSettingsSelection({ kind: "pruning", enabled: true }, ONE_MILLION, s.root, "user");
  assert.equal(s.resolve().toolOutputPruning, true);
});
