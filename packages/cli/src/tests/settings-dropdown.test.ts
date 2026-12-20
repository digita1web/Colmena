import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { setLanguage } from "@vegamo/deepcode-core";

// These tests check the Spanish interface; each test file runs in its own process.
process.env.COLMENA_LANGUAGE = "es";
setLanguage("es");
import * as fs from "node:fs";
import os from "node:os";
import * as path from "node:path";
import React, { useState } from "react";
import type { ContextSettingsChange, SettingsTarget } from "@vegamo/deepcode-core";
import SettingsDropdown, {
  buildCompactionOptions,
  pruningOptions,
  type SettingsDropdownConfig,
} from "../ui/components/SettingsDropdown";
import { terminal } from "./terminal-helper";

const UP = "\u001b[A";
const DOWN = "\u001b[B";
const RIGHT = "\u001b[C";
const ENTER = "\r";
const ESC = "\u001b";
const ONE_MILLION = 1024 * 1024;

const config: SettingsDropdownConfig = {
  model: "deepseek-flash",
  thinkingEnabled: true,
  reasoningEffort: "high",
  contextWindow: ONE_MILLION,
  autoCompactWindow: Math.floor(256 * 1024 * 0.8),
};

async function open(t: TestContext, overrides: Partial<SettingsDropdownConfig> = {}, hasProjectSettings = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "settings-dropdown-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  if (hasProjectSettings) {
    fs.mkdirSync(path.join(root, ".deepcode"), { recursive: true });
    fs.writeFileSync(path.join(root, ".deepcode", "settings.json"), "{}");
  }
  const saves: { change: ContextSettingsChange; target: SettingsTarget }[] = [];
  const events: string[] = [];
  function Probe() {
    const [isOpen, setOpen] = useState(true);
    return React.createElement(SettingsDropdown, {
      open: isOpen,
      projectRoot: root,
      config: { ...config, ...overrides },
      width: 100,
      onClose: () => {
        events.push("close");
        setOpen(false);
      },
      onOpenModel: () => events.push("open-model"),
      onSave: (change, target) => {
        saves.push({ change, target });
        return "guardado";
      },
    });
  }
  const h = await terminal(t, React.createElement(Probe), 100);
  return { ...h, saves, events };
}

test("compaction options keep the default in order and hide thresholds the window cannot hold", () => {
  assert.deepEqual(
    buildCompactionOptions(ONE_MILLION).map((option) => option.threshold),
    [100_000, 150_000, null, 300_000, 500_000]
  );
  // A 256K window cannot hold 300K or 500K.
  assert.deepEqual(
    buildCompactionOptions(256 * 1024).map((option) => option.threshold),
    [100_000, 150_000, null]
  );
  assert.match(buildCompactionOptions(ONE_MILLION)[2].label, /Predeterminado \(209\.715 tokens\)/);
});

test("the menu shows the model with its price, the compaction threshold and the pruning state", async (t) => {
  const h = await open(t);
  const frame = h.frame();
  assert.match(frame, /Ajustes/);
  assert.match(frame, /Modelo y pensamiento/);
  assert.match(frame, /deepseek-flash, pensamiento high \(US\$ 0,30\/1M\)/);
  assert.match(frame, /Compactación automática/);
  assert.match(frame, /a los 209\.715 tokens/);
  assert.match(frame, /Poda de salidas viejas/);
  assert.match(frame, /activada/);
  assert.doesNotMatch(frame, /Recordar esta elección/, "the scope selector only appears when saving");
});

test("choosing a smaller threshold saves it for all projects by default", async (t) => {
  const h = await open(t);
  await h.send(DOWN);
  await h.send(ENTER);
  assert.match(h.frame(), /Compactación automática/);
  assert.match(h.frame(), /Recordar esta elección/);
  await h.send(UP);
  await h.send(UP); // From the current default (index 2) to 100K.
  await h.send(ENTER);
  assert.deepEqual(h.saves, [{ change: { kind: "compaction", autoCompactWindow: 100_000 }, target: "user" }]);
  assert.deepEqual(h.events, ["close"]);
});

test("the default option restores defaults and the scope can be switched to this project", async (t) => {
  const h = await open(t, { autoCompactWindow: 300_000 });
  await h.send(DOWN);
  await h.send(ENTER);
  await h.send(UP); // From 300K (current) to the default.
  await h.send(RIGHT);
  await h.send(ENTER);
  assert.deepEqual(h.saves, [{ change: { kind: "compaction", autoCompactWindow: null }, target: "project" }]);
});

test("the scope starts on this project when the project already has settings", async (t) => {
  const h = await open(t, {}, true);
  await h.send(DOWN);
  await h.send(DOWN);
  await h.send(ENTER);
  await h.send(DOWN); // Desactivada
  await h.send(ENTER);
  assert.deepEqual(h.saves, [{ change: { kind: "pruning", enabled: false }, target: "project" }]);
});

test("pruning shows its current state and both options", async (t) => {
  const h = await open(t, { toolOutputPruning: false });
  assert.match(h.frame(), /desactivada/);
  await h.send(DOWN);
  await h.send(DOWN);
  await h.send(ENTER);
  for (const option of pruningOptions()) assert.match(h.frame(), new RegExp(option.label.replace(/[()]/g, "\\$&")));
  await h.send(UP); // Activada
  await h.send(ENTER);
  assert.deepEqual(h.saves[0]?.change, { kind: "pruning", enabled: true });
});

test("Esc in a submenu goes back to the menu, and Esc in the menu closes without saving", async (t) => {
  const h = await open(t);
  await h.send(DOWN);
  await h.send(ENTER);
  await h.send(ESC);
  assert.match(h.frame(), /Modelo y pensamiento/);
  assert.deepEqual(h.events, []);
  await h.send(ESC);
  assert.deepEqual(h.events, ["close"]);
  assert.deepEqual(h.saves, []);
});

test("the model entry hands off to the existing model menu", async (t) => {
  const h = await open(t);
  await h.send(ENTER);
  assert.deepEqual(h.events, ["close", "open-model"]);
  assert.deepEqual(h.saves, []);
});
