import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assessCharacteristics,
  DEFAULT_QUALITY_REPORT,
  newTaskEvidence,
  renderQualityReport,
  reportFileName,
  resolveQualityReport,
  unverifiedReasons,
  type TaskEvidence,
} from "../common/quality-report";
import { maskSecrets } from "../common/secret-scan";
import type { QualityFinding } from "../common/quality-gate";

function evidence(overrides: (value: TaskEvidence) => void = () => {}): TaskEvidence {
  const value = newTaskEvidence({
    sessionId: "12345678-aaaa-bbbb-cccc-dddddddddddd",
    projectRoot: "/work/shop",
    request: "Add truncarSlug",
    model: "deepseek-flash",
    startedAt: "2026-12-23T10:00:00.000Z",
  });
  value.files = { "src/slug.js": { created: false }, "test/slug.test.js": { created: true } };
  value.staticReview = { status: "ran", checker: "aislop", rounds: 0, sentBack: [], remaining: [] };
  value.verification = {
    enabled: true,
    required: true,
    rounds: 0,
    checks: [
      { command: "npm run lint", runs: 1, lastOk: true, afterLastEdit: true },
      { command: "npm test", runs: 2, lastOk: true, afterLastEdit: true },
    ],
  };
  value.tests = {
    required: true,
    hasTestCheck: true,
    sourceFiles: ["src/slug.js"],
    testFiles: ["test/slug.test.js"],
    requested: false,
  };
  overrides(value);
  return value;
}

const finding = (rule: string): QualityFinding => ({
  file: "src/a.js",
  line: 2,
  rule,
  severity: "error",
  message: "m",
});
const byName = (value: TaskEvidence) => new Map(assessCharacteristics(value).map((item) => [item.name, item]));

test("reports stay in Colmena's storage unless a folder inside the project is chosen", () => {
  assert.deepEqual(resolveQualityReport(null, null), DEFAULT_QUALITY_REPORT);
  assert.equal(resolveQualityReport({}, { dir: "docs/quality/" }).dir, "docs/quality");
  for (const dir of ["../outside", "/etc", "C:/x", "a/../../b", ""])
    assert.equal(resolveQualityReport({ dir }, null).dir, null, dir);
  assert.equal(resolveQualityReport({ enabled: true }, { enabled: false }).enabled, false);
});

test("work whose checks all passed after the last edit, with nothing left, is verified", () => {
  const value = evidence();
  assert.deepEqual(unverifiedReasons(value), []);
  const results = byName(value);
  assert.equal(results.get("Functional suitability")?.assessment, "met");
  assert.equal(results.get("Security")?.assessment, "met");
  assert.equal(results.get("Maintainability")?.assessment, "met");
  for (const name of [
    "Performance efficiency",
    "Compatibility",
    "Interaction capability",
    "Reliability",
    "Flexibility",
    "Safety",
  ])
    assert.equal(results.get(name)?.assessment, "not-assessed", `${name} is never claimed`);
});

test("a failed or stale check, or problems left, make the work unverified", () => {
  const failed = evidence((value) => {
    value.verification.checks[1] = { command: "npm test", runs: 1, lastOk: false, afterLastEdit: true };
  });
  assert.deepEqual(unverifiedReasons(failed), ["npm test did not pass after the last edit."]);
  assert.equal(byName(failed).get("Functional suitability")?.assessment, "not-met");

  const stale = evidence((value) => {
    value.verification.checks[0] = { command: "npm run lint", runs: 1, lastOk: true, afterLastEdit: false };
  });
  assert.equal(byName(stale).get("Maintainability")?.assessment, "not-met");
  assert.match(byName(stale).get("Maintainability")?.evidence ?? "", /passed, but before the last edit/);

  const insecure = evidence((value) => {
    value.staticReview.remaining = [finding("security/hardcoded-secret")];
  });
  assert.equal(byName(insecure).get("Security")?.assessment, "not-met");
  assert.deepEqual(unverifiedReasons(insecure), ["1 problem(s) from the static review remain."]);
});

test("without the checker only the credential check ran, so security is partial", () => {
  const value = evidence((item) => {
    item.staticReview.status = "unavailable";
  });
  assert.equal(byName(value).get("Security")?.assessment, "partial");
  assert.equal(byName(value).get("Maintainability")?.assessment, "met", "lint still passed");
  const disabled = evidence((item) => {
    item.staticReview.status = "disabled";
  });
  assert.equal(byName(disabled).get("Security")?.assessment, "not-assessed");
});

test("a project without checks cannot be verified, but a documentation-only change needs none", () => {
  const none = evidence((value) => {
    value.verification.checks = [];
  });
  assert.deepEqual(unverifiedReasons(none), ["The project has no checks Colmena can require."]);
  assert.equal(byName(none).get("Functional suitability")?.assessment, "not-assessed");
  const docs = evidence((value) => {
    value.verification = { enabled: true, required: false, rounds: 0, checks: [] };
  });
  assert.deepEqual(unverifiedReasons(docs), []);
});

test("the Markdown report has the verdict, evidence table, ISO table and disclaimer", () => {
  const text = renderQualityReport(
    evidence((value) => {
      value.finishedAt = "2026-12-23T10:05:00.000Z";
      value.staticReview.rounds = 1;
      value.staticReview.sentBack = [finding("security/hardcoded-secret")];
    })
  );
  assert.match(text, /^# Quality report\n/);
  assert.match(text, /## Verdict: verified/);
  assert.match(text, /- test\/slug\.test\.js \(new\)/);
  assert.match(text, /\| `npm test` \| 2 \| passed after the last edit \|/);
  assert.match(
    text,
    /aislop reviewed the changed lines in 1 round\(s\): 1 problem\(s\) sent back to the agent, 0 left\./
  );
  assert.match(text, /## ISO\/IEC 25010:2023/);
  assert.match(text, /\| Security \| Met \| .*1 security problem\(s\) were sent back to the agent\./);
  assert.match(text, /\| Safety \| Not assessed \| Colmena does not measure this\. \|/);
  assert.match(text, /It is not a certification/);
  assert.equal(reportFileName(evidence()), "2026-12-23T10-00-00-000Z-12345678");
});

test("credentials in the request are masked before it is saved", () => {
  const key = "sk_" + "live_" + "51HxQ2bF7kLmN8pQrStUvWx";
  const masked = maskSecrets(`use the key ${key} in the header`);
  assert.doesNotMatch(masked, new RegExp(key));
  assert.match(masked, /use the key sk_live_… in the header/);
});

test("the agent's final answer is quoted, and each evidence sentence ends with a period", () => {
  const value = evidence((item) => {
    item.answer = "Done.\nnpm test fails only in slugify, which was failing before.";
  });
  const text = renderQualityReport(value);
  assert.match(
    text,
    /## Agent's final answer\n\n> Done\.\n> npm test fails only in slugify, which was failing before\./
  );
  assert.match(
    byName(value).get("Functional suitability")?.evidence ?? "",
    /^npm test: passed after the last edit\. 1 test file\(s\) added or changed\.$/
  );
});

test("an automatic debugging subagent is recorded, whether or not it found the cause", () => {
  const diagnosed = renderQualityReport(
    evidence((item) => {
      item.debug = { automatic: true, model: "deepseek-v4-pro", diagnosed: true };
    })
  );
  assert.match(
    diagnosed,
    /## Debugging\n\nA project check kept failing, so Colmena asked a debugging subagent on deepseek-v4-pro/
  );
  const failed = renderQualityReport(
    evidence((item) => {
      item.debug = { automatic: true, model: "deepseek-v4-pro", diagnosed: false };
    })
  );
  assert.match(failed, /the debugging subagent on deepseek-v4-pro gave no diagnosis/);
  assert.doesNotMatch(renderQualityReport(evidence(() => {})), /## Debugging/);
});
