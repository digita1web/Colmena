import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { setLanguage } from "colmena-core";

// These tests check the Spanish interface; each test file runs in its own process.
process.env.COLMENA_LANGUAGE = "es";
setLanguage("es");
import * as fs from "node:fs";
import os from "node:os";
import * as path from "node:path";
import { syncBuiltinESMExports } from "node:module";
import React, { useState } from "react";
import PrivacyDropdown from "../ui/components/PrivacyDropdown";
import { terminal } from "./terminal-helper";

const DOWN = "\u001b[B";
const ENTER = "\r";

async function open(t: TestContext) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "privacy-dropdown-"));
  const project = path.join(home, "project");
  fs.mkdirSync(project, { recursive: true });
  t.mock.method(os, "homedir", () => home);
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    fs.rmSync(home, { recursive: true, force: true });
  });
  const messages: string[] = [];
  function Probe() {
    const [isOpen, setOpen] = useState(true);
    return React.createElement(PrivacyDropdown, {
      open: isOpen,
      projectRoot: project,
      width: 100,
      onClose: () => setOpen(false),
      onStatusMessage: (message) => message && messages.push(message),
    });
  }
  const h = await terminal(t, React.createElement(Probe), 100);
  const settings = () => JSON.parse(fs.readFileSync(path.join(home, ".colmena", "settings.json"), "utf8"));
  return { ...h, messages, settings };
}

test("/privacidad turns privacy mode on from the menu and says so", async (t) => {
  const h = await open(t);
  assert.match(h.frame(), /Modo privado/);
  assert.match(h.frame(), /Esconder mi IP con Tor/);
  await h.send(ENTER);
  assert.equal(h.settings().privacy.enabled, true);
  assert.ok(h.messages.some((message) => message.includes("Modo privado encendido")));
});

test("without Tor, choosing it tells how to install it instead of setting a proxy that cannot work", async (t) => {
  const h = await open(t);
  // The port check runs when the menu opens; give it a moment.
  await new Promise((resolve) => setTimeout(resolve, 1200));
  await h.send(DOWN);
  await h.send(ENTER);
  const settingsFile = path.join(os.homedir(), ".colmena", "settings.json");
  const proxy = fs.existsSync(settingsFile)
    ? JSON.parse(fs.readFileSync(settingsFile, "utf8")).privacy?.proxy
    : undefined;
  const torRunning = /Tor está corriendo/.test(h.frame()) || Boolean(proxy);
  if (torRunning) {
    assert.match(String(proxy), /^socks5:\/\/127\.0\.0\.1:(9050|9150)$/);
  } else {
    assert.equal(proxy, undefined);
    assert.ok(h.messages.some((message) => /Instala Tor|Navegador Tor/.test(message)));
  }
});
