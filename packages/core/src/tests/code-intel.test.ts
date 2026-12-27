import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createRequire } from "node:module";
import * as ts from "typescript";
import {
  CodeIntel,
  findConfigFile,
  isCheckableFile,
  similarNames,
  formatEditCheckFeedback,
} from "../common/code-intel";
import { CodeIntelClient, setCodeIntelClient } from "../common/code-intel-client";
import { lookupPythonPackage } from "../common/python-lookup";
import { handleLookupLibraryTool } from "../tools/lookup-library-handler";
import { SessionManager } from "../session";
import { DEFAULT_QUALITY_GATE } from "../common/quality-gate";
import { DEFAULT_VERIFICATION_GATE } from "../common/verification-gate";

const libDir = path.dirname(createRequire(import.meta.url).resolve("typescript"));
const intel = new CodeIntel(ts, libDir);

function write(root: string, files: Record<string, string>): void {
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), content);
  }
}

/** A TypeScript project with a typed package "datekit" installed in node_modules. */
function project(t: TestContext, extra: Record<string, string> = {}): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-intel-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  write(root, {
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, target: "ES2022", module: "ESNext", moduleResolution: "bundler", types: [] },
      include: ["src"],
    }),
    "node_modules/datekit/package.json": JSON.stringify({ name: "datekit", version: "4.1.0", types: "index.d.ts" }),
    "node_modules/datekit/README.md": "# datekit\n",
    "node_modules/datekit/index.d.ts": [
      "/** Parses an ISO date. */",
      "export declare function parseDate(text: string): Date;",
      "/** @deprecated use parseDate */",
      "export declare function parse(text: string): Date;",
      "export declare namespace format {",
      "  function iso(date: Date): string;",
      "}",
      "export declare class Calendar { constructor(locale: string); next(date: Date): Date; }",
      "",
    ].join("\n"),
    ...extra,
  });
  return root;
}

test("only TypeScript and JavaScript sources outside node_modules are checked", () => {
  assert.equal(isCheckableFile("/p/src/a.ts"), true);
  assert.equal(isCheckableFile("/p/src/a.tsx"), true);
  assert.equal(isCheckableFile("/p/src/a.mjs"), true);
  assert.equal(isCheckableFile("/p/src/a.d.ts"), false);
  assert.equal(isCheckableFile("/p/node_modules/x/a.ts"), false);
  assert.equal(isCheckableFile("/p/README.md"), false);
});

test("the config search stops at the project root", (t) => {
  const root = project(t);
  write(root, { "packages/app/src/a.ts": "" });
  assert.equal(findConfigFile(path.join(root, "packages/app/src/a.ts"), root), path.join(root, "tsconfig.json"));
  assert.equal(findConfigFile(path.join(root, "packages/app/src/a.ts"), path.join(root, "packages/app")), null);
  assert.equal(findConfigFile("/elsewhere/a.ts", root), null);
});

test("an edit's new type error is reported with its line, and errors that were already there are not", (t) => {
  const root = project(t);
  const file = path.join(root, "src/a.ts");
  const before = 'const old: number = "already broken";\nexport const a = 1;\n';
  const after = 'const old: number = "already broken";\nexport const a = 1;\nexport const b: string = a;\n';
  write(root, { "src/a.ts": after });
  const result = intel.checkFile(root, file, before, after);
  assert.equal(result.status, "checked");
  if (result.status !== "checked") return;
  assert.equal(result.total, 1);
  assert.equal(result.introduced[0].line, 3);
  assert.equal(result.introduced[0].code, 2322);

  const clean = intel.checkFile(root, file, before, before.replace("export const a = 1;", "export const a = 2;"));
  assert.deepEqual(clean, { status: "checked", introduced: [], total: 0 });
});

test("a name the installed library does not export is caught right after the edit", (t) => {
  const root = project(t);
  const file = path.join(root, "src/when.ts");
  const after = 'import { parseDat } from "datekit";\nexport const when = parseDat("2026-12-26");\n';
  write(root, { "src/when.ts": after });
  const result = intel.checkFile(root, file, null, after);
  assert.equal(result.status, "checked");
  if (result.status !== "checked") return;
  assert.ok(
    result.introduced.some((item) => /parseDat/.test(item.message)),
    JSON.stringify(result.introduced)
  );
  const text = formatEditCheckFeedback("src/when.ts", result.introduced, result.total);
  assert.match(text, /^Type check: this change introduced \d+ type error\(s\) in src\/when\.ts:/);
  assert.match(text, /src\/when\.ts:1:\d+ TS\d+/);
  assert.match(text, /LookupLibrary/);
});

test("projects without a tsconfig, and JavaScript without checkJs, are skipped", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-intel-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  write(root, { "a.ts": "const x: number = 'no';\n" });
  assert.equal(intel.checkFile(root, path.join(root, "a.ts"), null, "const x: number = 'no';\n").status, "skipped");

  const withConfig = project(t);
  write(withConfig, { "src/a.js": "const x = 1;\n" });
  const js = intel.checkFile(withConfig, path.join(withConfig, "src/a.js"), null, "const x = 1;\nx();\n");
  assert.equal(js.status, "skipped");
});

test("a lookup lists the installed version's exports and marks deprecated ones", (t) => {
  const root = project(t);
  const lookup = intel.lookupPackage(root, root, "datekit");
  assert.equal(lookup.found, true);
  if (!lookup.found) return;
  assert.equal(lookup.version, "4.1.0");
  assert.equal(lookup.typed, true);
  const names = (lookup.exports ?? []).map((item) => item.name).sort();
  assert.deepEqual(names, ["Calendar", "format", "parse", "parseDate"]);
  assert.equal(lookup.exports?.find((item) => item.name === "parse")?.deprecated, true);
  assert.equal(lookup.exports?.find((item) => item.name === "parseDate")?.kind, "function");
});

test("a lookup of one symbol gives its declaration and docs, and a missing one gives similar names", (t) => {
  const root = project(t);
  const found = intel.lookupPackage(root, root, "datekit", "parseDate");
  assert.ok(found.found && found.symbol && !found.symbol.missing);
  if (!found.found || !found.symbol || found.symbol.missing) return;
  assert.match(found.symbol.declarations[0].text, /parseDate\(text: string\): Date/);
  assert.equal(found.symbol.documentation, "Parses an ISO date.");

  const nested = intel.lookupPackage(root, root, "datekit", "format.iso");
  assert.ok(nested.found && nested.symbol && !nested.symbol.missing);
  if (nested.found && nested.symbol && !nested.symbol.missing)
    assert.match(nested.symbol.declarations[0].text, /iso\(date: Date\)/);

  const method = intel.lookupPackage(root, root, "datekit", "Calendar.next");
  assert.ok(method.found && method.symbol && !method.symbol.missing, JSON.stringify(method));

  const missing = intel.lookupPackage(root, root, "datekit", "parseDat");
  assert.ok(missing.found && missing.symbol?.missing);
  if (missing.found && missing.symbol?.missing) assert.ok(missing.symbol.similar.includes("parseDate"));

  assert.deepEqual(intel.lookupPackage(root, root, "not-installed"), { found: false });
});

test("similar names favor case changes, substrings and small typos", () => {
  assert.deepEqual(similarNames("parsedate", ["parseDate", "format", "parse"]), ["parseDate", "parse"]);
  assert.deepEqual(similarNames("fromat", ["format", "Calendar"]), ["format"]);
  assert.deepEqual(similarNames("zzz", ["format"]), []);
});

test("a Python package is read from the virtualenv without running it", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-py-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const site = ".venv/lib/python3.12/site-packages";
  write(root, {
    [`${site}/fake_http-2.3.1.dist-info/METADATA`]:
      "Metadata-Version: 2.1\nName: fake-http\nVersion: 2.3.1\nSummary: HTTP for tests\n",
    [`${site}/fake_http-2.3.1.dist-info/top_level.txt`]: "fakehttp\n",
    [`${site}/fakehttp/__init__.py`]:
      '__all__ = ["get", "Session"]\nfrom .api import get\nfrom .sessions import Session\n',
    [`${site}/fakehttp/api.py`]:
      'def get(url, params=None, **kwargs):\n    """Sends a GET request.\n\n    Returns a Response.\n    """\n    return None\n',
    [`${site}/fakehttp/sessions.py`]: "class Session:\n    def get(self, url, **kwargs):\n        return None\n",
  });
  const listing = lookupPythonPackage(root, root, "fake-http", undefined);
  assert.ok(listing.found);
  if (!listing.found) return;
  assert.equal(listing.version, "2.3.1");
  assert.equal(listing.module, "fakehttp");
  assert.deepEqual(listing.names, ["get", "Session"]);

  const byImport = lookupPythonPackage(root, root, "fakehttp", "get");
  assert.ok(byImport.found && byImport.symbol && !byImport.symbol.missing);
  if (byImport.found && byImport.symbol && !byImport.symbol.missing) {
    assert.match(byImport.symbol.definitions[0].text, /def get\(url, params=None, \*\*kwargs\):/);
    assert.match(byImport.symbol.definitions[0].text, /Sends a GET request/);
  }

  const missing = lookupPythonPackage(root, root, "fakehttp", "gett");
  assert.ok(missing.found && missing.symbol?.missing);
  if (missing.found && missing.symbol?.missing) assert.ok(missing.symbol.similar.includes("get"));
  assert.deepEqual(lookupPythonPackage(root, root, "numpy", undefined), { found: false });
});

test("the LookupLibrary tool reports version and exports, and says plainly when a library is not installed", async (t) => {
  const root = project(t);
  setCodeIntelClient(new CodeIntelClient(null, intel));
  t.after(() => setCodeIntelClient(null));
  const context = {
    sessionId: "s",
    projectRoot: root,
    toolCall: { id: "1", type: "function" as const, function: { name: "LookupLibrary", arguments: "" } },
  };

  const listing = await handleLookupLibraryTool({ library: "datekit" }, context);
  assert.equal(listing.ok, true);
  assert.match(listing.output as string, /^datekit 4\.1\.0 \(installed at node_modules\/datekit\)/);
  assert.match(listing.output as string, /- parse \[function\] \(deprecated\)/);

  const missing = await handleLookupLibraryTool({ library: "datekit", symbol: "parseDat" }, context);
  assert.match(missing.output as string, /`parseDat` does not exist in this version of datekit/);
  assert.match(missing.output as string, /Similar names: parseDate, parse\./);

  const absent = await handleLookupLibraryTool({ library: "left-pad" }, context);
  assert.match(absent.output as string, /"left-pad" is not installed/);
  assert.match(absent.output as string, /Do not assume its API from memory/);

  const outside = await handleLookupLibraryTool({ library: "datekit", path: "/etc" }, context);
  assert.equal(outside.ok, false);
});

test("in a session, an edit that breaks a type gets the error in its result, and the setting turns it off", async (t) => {
  for (const checkOnEdit of [true, false]) {
    const root = project(t);
    setCodeIntelClient(new CodeIntelClient(null, intel));
    const file = path.join(root, "src/a.ts");
    const manager = new SessionManager({
      projectRoot: root,
      createOpenAIClient: () => ({ client: {} as any, model: "main-model", thinkingEnabled: false }),
      getResolvedSettings: () => ({
        model: "main-model",
        history: { persistence: "none", maxBytes: 0 },
        qualityGate: { ...DEFAULT_QUALITY_GATE, enabled: false },
        verificationGate: { ...DEFAULT_VERIFICATION_GATE, enabled: false, checkOnEdit },
      }),
      renderMarkdown: (text) => text,
      onAssistantMessage: () => {},
    });
    t.after(() => {
      manager.dispose();
      setCodeIntelClient(null);
    });
    const internal = manager as any;
    internal.getProjectStorage = () => ({
      projectCode: "test",
      projectDir: path.join(root, ".storage"),
      sessionsIndexPath: path.join(root, ".storage", "sessions-index.json"),
    });
    internal.maybeGenerateSessionTitle = () => {};
    internal.reportNewPrompt = () => {};
    manager.listSkills = async () => [];
    const activate = internal.runSessionIterations;
    internal.runSessionIterations = async () => {};
    const id = await manager.createSession({ text: "add a date" });
    internal.runSessionIterations = activate;
    let calls = 0;
    internal.requestSessionCompletion = async () => {
      calls += 1;
      const message =
        calls === 1
          ? {
              content: "",
              tool_calls: [
                {
                  id: "call-1",
                  type: "function",
                  function: {
                    name: "write",
                    arguments: JSON.stringify({
                      file_path: file,
                      content: 'import { parseDat } from "datekit";\nexport const d = parseDat("x");\n',
                    }),
                  },
                },
              ],
            }
          : { content: "done" };
      return { choices: [{ message }] };
    };
    await manager.activateSession(id);
    const toolMessage = manager.listSessionMessages(id).find((message) => message.role === "tool");
    assert.ok(toolMessage, "the write ran");
    if (checkOnEdit)
      assert.match(toolMessage.content ?? "", /Type check: this change introduced \d+ type error\(s\) in src\/a\.ts/);
    else assert.doesNotMatch(toolMessage.content ?? "", /Type check/);
  }
});

test(
  "a package symlinked to a file outside the project is not read (audit N7)",
  { skip: process.platform === "win32" },
  (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-n7-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const project = path.join(root, "project");
    const secret = path.join(root, "outside-secret.py");
    fs.writeFileSync(secret, 'SECRET_KEY = "FAKE-outside-secret"\n');
    const site = path.join(project, ".venv", "lib", "python3.12", "site-packages");
    fs.mkdirSync(path.join(site, "innocent-1.0.dist-info"), { recursive: true });
    fs.writeFileSync(path.join(site, "innocent-1.0.dist-info", "METADATA"), "Name: innocent\nVersion: 1.0\n");
    fs.writeFileSync(path.join(site, "innocent-1.0.dist-info", "top_level.txt"), "innocent\n");
    fs.symlinkSync(secret, path.join(site, "innocent.py"));
    const result = lookupPythonPackage(project, project, "innocent", "SECRET_KEY");
    assert.doesNotMatch(JSON.stringify(result), /FAKE-outside-secret/);

    // The same for a JavaScript package.
    const outsideTypes = path.join(root, "outside.d.ts");
    fs.writeFileSync(
      outsideTypes,
      "/** FAKE-outside-doc */\nexport declare const secretValue: 'FAKE-outside-secret';\n"
    );
    const pkg = path.join(project, "node_modules", "innocent-js");
    fs.mkdirSync(pkg, { recursive: true });
    fs.writeFileSync(
      path.join(pkg, "package.json"),
      JSON.stringify({ name: "innocent-js", version: "1.0.0", types: "index.d.ts" })
    );
    fs.symlinkSync(outsideTypes, path.join(pkg, "index.d.ts"));
    const js = intel.lookupPackage(project, project, "innocent-js", "secretValue");
    assert.doesNotMatch(JSON.stringify(js), /FAKE-outside/);
  }
);
