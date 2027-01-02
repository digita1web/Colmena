import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import os from "node:os";
import * as path from "node:path";
import { syncBuiltinESMExports } from "node:module";
import { SessionManager } from "../session";
import { DEFAULT_QUALITY_GATE } from "../common/quality-gate";
import { DEFAULT_VERIFICATION_GATE } from "../common/verification-gate";

/**
 * Privacy mode through a whole turn: the request the provider receives holds neither the user's
 * values nor the home folder, and the file the model writes with a placeholder holds the real value.
 */
test("with privacy mode on, the provider sees placeholders and the project gets the real values", async (t) => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "colmena-privacy-")));
  const home = path.join(root, "home", "ana-perez");
  const project = path.join(home, "proyecto");
  fs.mkdirSync(project, { recursive: true });
  t.mock.method(os, "homedir", () => home);
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const sent: string[] = [];
  let call = 0;
  const client = {
    chat: {
      completions: {
        create: async (body: Record<string, unknown>) => {
          sent.push(JSON.stringify(body));
          call += 1;
          const token = /<EMAIL_ADDRESS_[0-9a-f]{10}>/.exec(JSON.stringify(body.messages))?.[0] ?? "none";
          const file = `${/\/home\/usuario[^"\s\\]*\/proyecto/.exec(JSON.stringify(body.messages))?.[0] ?? "none"}/contacto.txt`;
          const chunks =
            call === 1
              ? [
                  {
                    choices: [
                      {
                        index: 0,
                        delta: {
                          tool_calls: [
                            {
                              index: 0,
                              id: "w1",
                              type: "function",
                              function: {
                                name: "write",
                                arguments: JSON.stringify({ file_path: file, content: `${token}\n` }),
                              },
                            },
                          ],
                        },
                        finish_reason: "tool_calls",
                      },
                    ],
                  },
                ]
              : [{ choices: [{ index: 0, delta: { content: `Guardé ${token}.` }, finish_reason: "stop" }] }];
          return (async function* () {
            for (const chunk of chunks) yield chunk;
          })();
        },
      },
    },
    models: { list: async () => [] },
  };
  const messages: string[] = [];
  const manager = new SessionManager({
    projectRoot: project,
    createOpenAIClient: () => ({ client: client as any, model: "deepseek-flash", thinkingEnabled: false }),
    getResolvedSettings: () => ({
      model: "deepseek-flash",
      history: { persistence: "none" as const, maxBytes: 0 },
      permissions: { allow: [], deny: [], ask: [], defaultMode: "allowAll" as const, addWorkingDirs: [] },
      qualityGate: { ...DEFAULT_QUALITY_GATE, enabled: false },
      verificationGate: { ...DEFAULT_VERIFICATION_GATE, enabled: false },
      sandbox: { enabled: false, allowWrite: [], allowRead: [] },
      privacy: { enabled: true, terms: ["Pérez Ingeniería"] },
    }),
    renderMarkdown: (text) => text,
    onAssistantMessage: (message) => messages.push(String(message.content)),
  });
  t.after(() => manager.dispose());
  const internal = manager as any;
  internal.maybeGenerateSessionTitle = () => {};
  manager.listSkills = async () => [];

  await manager.handleUserPrompt({ text: "Guarda el correo ana@cliente.co de Pérez Ingeniería en contacto.txt" });

  assert.ok(sent.length >= 2, "the model was asked");
  for (const body of sent) {
    assert.equal(body.includes("ana@cliente.co"), false, "the email reached the provider");
    assert.equal(body.includes("Pérez Ingeniería"), false, "a listed term reached the provider");
    assert.equal(body.includes(home), false, "the home folder reached the provider");
    assert.equal(body.includes("ana-perez"), false, "the user's folder name reached the provider");
  }
  assert.equal(fs.readFileSync(path.join(project, "contacto.txt"), "utf8"), "ana@cliente.co\n");
  assert.ok(
    messages.some((text) => text.includes("Guardé ana@cliente.co.")),
    "the reply shown was not restored"
  );
  const stored = JSON.stringify(manager.listSessionMessages(manager.getActiveSessionId()!));
  assert.ok(stored.includes("ana@cliente.co"), "the local history keeps the real values");
  assert.equal(fs.existsSync(path.join(home, ".colmena", "privacy-key")), true);
});
