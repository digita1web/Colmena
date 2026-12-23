import { test } from "node:test";
import assert from "node:assert/strict";
import type { spawnSync } from "node:child_process";
import { inspectQualityGate } from "../doctor";

type Run = typeof spawnSync;

function fakeRun(result: Partial<ReturnType<Run>>, calls: unknown[][] = []): Run {
  return ((...args: unknown[]) => {
    calls.push(args);
    return { pid: 1, output: [], stdout: "", stderr: "", status: 0, signal: null, ...result };
  }) as unknown as Run;
}

const enabled = { qualityGate: { enabled: true, command: "aislop" } };

test("a disabled gate is reported as skipped without running anything", () => {
  const calls: unknown[][] = [];
  const [check] = inspectQualityGate({ qualityGate: { enabled: false, command: "aislop" } }, fakeRun({}, calls));
  assert.equal(check.status, "SKIP");
  assert.equal(calls.length, 0);
});

test("a missing checker is a warning that says how to install it", () => {
  const error = Object.assign(new Error("spawn aislop ENOENT"), { code: "ENOENT" });
  const [check] = inspectQualityGate(enabled, fakeRun({ error, status: null }));
  assert.equal(check.status, "WARN");
  assert.match(check.detail, /npm install -g aislop/);
});

test("a checker that fails to report its version is a warning", () => {
  const [check] = inspectQualityGate(enabled, fakeRun({ status: 2, stdout: "" }));
  assert.equal(check.status, "WARN");
});

test("an installed checker passes, and is asked with telemetry off and no shell", () => {
  const calls: unknown[][] = [];
  const [check] = inspectQualityGate(enabled, fakeRun({ status: 0, stdout: "0.24.0\n" }, calls));
  assert.equal(check.status, "PASS");
  assert.match(check.detail, /aislop 0\.24\.0 reviews the lines the agent changes/);
  const [command, args, options] = calls[0] as [string, string[], { shell: boolean; env: Record<string, string> }];
  assert.equal(command, "aislop");
  assert.deepEqual(args, ["--version"]);
  assert.equal(options.shell, false);
  assert.equal(options.env.AISLOP_NO_TELEMETRY, "1");
  assert.equal(options.env.DO_NOT_TRACK, "1");
});

test("without resolved settings the defaults are checked", () => {
  const calls: unknown[][] = [];
  inspectQualityGate(null, fakeRun({ status: 0, stdout: "1.0.0" }, calls));
  assert.equal(calls[0]?.[0], "aislop");
});
