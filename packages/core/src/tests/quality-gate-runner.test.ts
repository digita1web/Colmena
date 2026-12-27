import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { runQualityCheck } from "../common/quality-gate-runner";
import { DEFAULT_SANDBOX, detectSandboxSupport } from "../common/sandbox";

const support = detectSandboxSupport();

/** A stand-in checker: tries to change the project and reports what secrets it could see. */
function fakeChecker(dir: string): string {
  const script = path.join(dir, "fake-checker.sh");
  fs.writeFileSync(
    script,
    [
      "#!/bin/sh",
      'touch "$PWD/written-by-checker" 2>/dev/null',
      'printf \'{"diagnostics":[{"filePath":"a.js","rule":"probe","severity":"info","message":"token=%s"}]}\' "${COLMENA_TEST_CHECKER_TOKEN:-none}"',
      "",
    ].join("\n"),
    { mode: 0o755 }
  );
  return script;
}

test(
  "the quality checker gets no secrets and, in the sandbox, cannot change the project (audit M2)",
  { skip: process.platform === "win32" },
  async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "colmena-checker-"));
    const project = path.join(root, "project");
    fs.mkdirSync(project);
    t.after(() => {
      delete process.env.COLMENA_TEST_CHECKER_TOKEN;
      fs.rmSync(root, { recursive: true, force: true });
    });
    process.env.COLMENA_TEST_CHECKER_TOKEN = "s3cr3t";
    // Inside the project: the sandbox's /tmp is private, so a checker under the host's /tmp is not there.
    fs.mkdirSync(path.join(project, "tools"));
    const checker = fakeChecker(path.join(project, "tools"));

    const plain = await runQualityCheck({ command: checker, projectRoot: project, files: ["a.js"], timeoutMs: 10_000 });
    assert.equal(plain.status, "ok");
    assert.equal(plain.status === "ok" && plain.findings[0]?.message, "token=none");

    if (!support.available) return;
    fs.rmSync(path.join(project, "written-by-checker"), { force: true });
    const sandboxed = await runQualityCheck({
      command: checker,
      projectRoot: project,
      files: ["a.js"],
      timeoutMs: 10_000,
      sandbox: DEFAULT_SANDBOX,
    });
    assert.equal(sandboxed.status, "ok", JSON.stringify(sandboxed));
    assert.equal(fs.existsSync(path.join(project, "written-by-checker")), false);
  }
);
