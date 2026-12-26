import { test } from "node:test";
import assert from "node:assert/strict";
import { inspectSandbox } from "../doctor";

test("the doctor says whether commands run in the sandbox, and why not", () => {
  const on = { sandbox: { enabled: true, allowWrite: [] } };
  assert.equal(inspectSandbox(on, { available: true, command: "bwrap" })[0].status, "PASS");
  const missing = inspectSandbox(on, { available: false, reason: "missing" })[0];
  assert.equal(missing.status, "WARN");
  assert.match(missing.detail ?? "", /apt install bubblewrap/);
  assert.equal(inspectSandbox(on, { available: false, reason: "blocked" })[0].status, "WARN");
  assert.equal(inspectSandbox(on, { available: false, reason: "platform" })[0].status, "SKIP");
  const off = inspectSandbox({ sandbox: { enabled: false, allowWrite: [] } }, { available: true, command: "bwrap" })[0];
  assert.equal(off.status, "SKIP");
  assert.match(off.detail ?? "", /sandbox\.enabled/);
});
