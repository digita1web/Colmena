import { test } from "node:test";
import assert from "node:assert/strict";
import { findSecrets, mergeFindings } from "../common/secret-scan";
import type { FileChange, QualityFinding } from "../common/quality-gate";

// Built at runtime so this file holds no literal credential for push protection or scanners to flag.
const fake = {
  stripe: "sk_" + "live_" + "51HxQ2bF7kLmN8pQrStUvWx",
  aws: "AKIA" + "IOSFODNN7EXAMPL1",
  github: "ghp_" + "aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789",
  deepseek: "sk-" + "0123456789abcdef0123456789abcdef",
  google: "AIza" + "SyA1234567890abcdefghijklmnopqrstuv",
  privateKey: "-----BEGIN " + "RSA PRIVATE KEY-----",
};

function change(lines: Record<number, string>): FileChange {
  const newText = new Map(Object.entries(lines).map(([line, text]) => [Number(line), text]));
  return { created: false, lines: new Set(newText.keys()), newText };
}

test("credentials on new lines are found, wherever they are written", () => {
  const findings = findSecrets(
    new Map([
      [
        "src/pay.js",
        change({
          3: `    Authorization: "Bearer ${fake.stripe}",`,
          4: `const url = "https://x.example/?key=${fake.google}";`,
          9: `const aws = { id: "${fake.aws}" };`,
        }),
      ],
      ["config.py", change({ 1: `TOKEN = '${fake.github}'`, 2: `client = Client("${fake.deepseek}")` })],
      ["deploy/key.pem", change({ 1: fake.privateKey })],
    ])
  );
  assert.deepEqual(
    findings.map((finding) => `${finding.file}:${finding.line} ${finding.message.split(" written")[0]}`),
    [
      "src/pay.js:3 Stripe live key",
      "src/pay.js:4 Google API key",
      "src/pay.js:9 AWS access key",
      "config.py:1 GitHub token",
      "config.py:2 AI provider API key",
      "deploy/key.pem:1 private key",
    ]
  );
  assert.ok(findings.every((finding) => finding.rule === "security/hardcoded-secret" && finding.severity === "error"));
  assert.ok(
    findings.every((finding) => !finding.message.includes(fake.stripe) && !finding.message.includes(fake.github)),
    "the feedback does not copy the credential"
  );
});

test("references, placeholders and short values are not reported", () => {
  const findings = findSecrets(
    new Map([
      [
        "src/ok.js",
        change({
          1: "const key = process.env.STRIPE_KEY;",
          2: "headers.Authorization = `Bearer ${token}`;",
          3: 'const example = "sk_live_xxx";',
          4: 'const short = "sk-abc123";',
          5: "// set ANTHROPIC_API_KEY before running",
        }),
      ],
    ])
  );
  assert.deepEqual(findings, []);
});

test("a line the checker already reported is not repeated", () => {
  const finding = (rule: string, line: number): QualityFinding => ({
    file: "a.js",
    line,
    rule,
    severity: "error",
    message: "m",
  });
  const merged = mergeFindings(
    [finding("security/hardcoded-secret", 2), finding("lint/x", 3)],
    [finding("security/hardcoded-secret", 2), finding("security/hardcoded-secret", 5)]
  );
  assert.deepEqual(
    merged.map((item) => `${item.rule}:${item.line}`),
    ["security/hardcoded-secret:2", "lint/x:3", "security/hardcoded-secret:5"]
  );
});
