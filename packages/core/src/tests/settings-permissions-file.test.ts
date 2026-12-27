import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { writeSettingsFile } from "../settings";

test(
  "saving a key into an existing settings file makes it private (audit N10)",
  { skip: process.platform === "win32" },
  (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-settings-mode-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, "settings.json");
    fs.writeFileSync(file, "{}\n", { mode: 0o644 });
    fs.chmodSync(file, 0o644);
    writeSettingsFile(file, { env: { API_KEY: "sk-or-fake" } });
    assert.equal((fs.statSync(file).mode & 0o777).toString(8), "600");
  }
);
