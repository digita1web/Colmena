import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import os from "node:os";
import { syncBuiltinESMExports } from "node:module";
import * as path from "node:path";
import { SETTING_FIELDS, readSettingValues, validateSettingValue, writeUserSetting } from "../settings-editor";
import { resolveSettingsSources } from "../settings";

function settingsFile(t: TestContext, content?: unknown) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-settings-editor-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "settings.json");
  if (content !== undefined) fs.writeFileSync(file, JSON.stringify(content));
  return file;
}
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));

test("a field is written at its place, keeping everything else in the file", (t) => {
  const file = settingsFile(t, { env: { API_KEY: "sk-x" }, verificationGate: { maxRounds: 3 } });
  assert.deepEqual(writeUserSetting("requireTests", false, file), { changed: true });
  assert.deepEqual(read(file), { env: { API_KEY: "sk-x" }, verificationGate: { maxRounds: 3, requireTests: false } });
  assert.deepEqual(writeUserSetting("requireTests", false, file), { changed: false }, "the same value changes nothing");
  writeUserSetting("autoReviewFiles", "5", file);
  assert.equal(read(file).subagents.autoReview.minFiles, 5, "numbers typed as text are read");
});

test("null, empty text or an empty list remove the field, and the objects left empty go too", (t) => {
  const file = settingsFile(t, { model: "x", subagents: { autoReview: { minFiles: 4 } } });
  writeUserSetting("autoReviewFiles", null, file);
  assert.deepEqual(read(file), { model: "x" });
  writeUserSetting("notify", "/a/script.sh", file);
  writeUserSetting("notify", "   ", file);
  assert.deepEqual(read(file), { model: "x" });
  writeUserSetting("allowWrite", "~/one\n\n ~/two ", file);
  assert.deepEqual(read(file).sandbox.allowWrite, ["~/one", "~/two"]);
  writeUserSetting("allowWrite", [], file);
  assert.equal(read(file).sandbox, undefined);
});

test("values that do not fit are refused before anything is written", (t) => {
  const file = settingsFile(t, {});
  const field = (id: string) => SETTING_FIELDS.find((item) => item.id === id)!;
  assert.throws(() => validateSettingValue(field("qualityGate"), "yes"));
  assert.throws(() => validateSettingValue(field("language"), "fr"));
  assert.throws(() => validateSettingValue(field("autoReviewLines"), 0));
  assert.throws(() => validateSettingValue(field("autoReviewFiles"), 2.5));
  assert.throws(() => validateSettingValue(field("temperature"), 3));
  assert.throws(() => validateSettingValue(field("notify"), "a\\u0000b".replace("\\u0000", "\u0000")));
  assert.throws(() => writeUserSetting("nope", true, file), /Unknown setting/);
  assert.equal(fs.readFileSync(file, "utf8"), "{}");
});

test("each value says where it comes from: the project's file, the user's, or the default", (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-settings-editor-home-"));
  const project = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-settings-editor-project-"));
  t.after(() => {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(project, { recursive: true, force: true });
  });
  // The home folder as Colmena reads it on every system (os.homedir uses USERPROFILE on Windows).
  t.mock.method(os, "homedir", () => home);
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  fs.mkdirSync(path.join(home, ".colmena"), { recursive: true });
  fs.writeFileSync(path.join(home, ".colmena", "settings.json"), JSON.stringify({ qualityGate: { enabled: false } }));
  fs.mkdirSync(path.join(project, ".colmena"), { recursive: true });
  fs.writeFileSync(path.join(project, ".colmena", "settings.json"), JSON.stringify({ subagents: { autoPlan: true } }));
  const resolved = resolveSettingsSources(
    { qualityGate: { enabled: false } },
    { subagents: { autoPlan: true } },
    {
      model: "deepseek-flash",
      baseURL: "https://api.deepseek.com",
    }
  );
  const values = new Map(readSettingValues(resolved, project, "linux").map((item) => [item.id, item]));
  assert.deepEqual(values.get("qualityGate"), { id: "qualityGate", value: false, source: "user", recommended: true });
  assert.deepEqual(values.get("autoPlan"), { id: "autoPlan", value: true, source: "project", recommended: false });
  assert.deepEqual(values.get("autoReviewLines"), {
    id: "autoReviewLines",
    value: 80,
    source: "default",
    recommended: 80,
  });
  assert.equal(values.get("notify")?.recommended, undefined, "nothing to recommend for a script's path");
  assert.equal(values.get("allowWrite")?.recommended, undefined, "an empty list is no recommendation");
  assert.equal(values.get("language")?.source, "default");
  assert.equal(values.has("allowLocalhost"), false, "a macOS-only setting is not shown on Linux");

  // A project value that is not applied (held until the project is trusted) is not the one in effect.
  fs.writeFileSync(path.join(project, ".colmena", "settings.json"), JSON.stringify({ sandbox: { enabled: false } }));
  const held = new Map(
    readSettingValues(
      resolveSettingsSources({}, null, { model: "deepseek-flash", baseURL: "https://api.deepseek.com" }),
      project,
      "linux"
    ).map((item) => [item.id, item])
  );
  assert.equal(held.get("sandbox")?.value, true);
  assert.equal(held.get("sandbox")?.source, "default", "the page said the project's value applies");
});

test("the settings that lower a protection say which values do", () => {
  const risky = (id: string) => SETTING_FIELDS.find((field) => field.id === id)?.risky;
  assert.deepEqual(risky("sandbox"), [false]);
  assert.deepEqual(risky("qualityGate"), [false]);
  assert.deepEqual(risky("verificationGate"), [false]);
  assert.deepEqual(risky("allowLocalhost"), [true]);
  assert.equal(risky("autoPlan"), undefined);
});
