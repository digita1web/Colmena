/**
 * Finds credentials written into the lines the agent changed. aislop's own rule only catches a
 * secret assigned to a suspiciously named variable; a token pasted into a header or URL slips past
 * it, so Colmena also matches the formats that real credentials have.
 *
 * Only formats specific enough to have almost no false positives are listed: a short or made-up
 * value is not reported.
 */
import type { FileChange, QualityFinding } from "./quality-gate";

const SECRET_FORMATS: ReadonlyArray<{ name: string; pattern: RegExp }> = [
  { name: "private key", pattern: /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/ },
  { name: "Stripe live key", pattern: /\b[rs]k_live_[0-9A-Za-z]{16,}/ },
  { name: "AWS access key", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { name: "GitHub token", pattern: /\b(?:gh[pousr]_[0-9A-Za-z]{36,}|github_pat_[0-9A-Za-z_]{40,})/ },
  { name: "GitLab token", pattern: /\bglpat-[0-9A-Za-z_-]{20,}/ },
  { name: "Slack token", pattern: /\bxox[abprs]-[0-9A-Za-z-]{10,}/ },
  { name: "Google API key", pattern: /\bAIza[0-9A-Za-z_-]{35}/ },
  { name: "AI provider API key", pattern: /\bsk-(?:proj-|ant-)?[0-9A-Za-z_-]{32,}/ },
  // A template such as `Bearer ${token}` contains "$" and "{", which the token class excludes.
  { name: "bearer token", pattern: /\bBearer\s+[0-9A-Za-z._~+/-]{24,}={0,2}/ },
];

/** The first characters only: the feedback must not copy the credential again. */
function mask(value: string): string {
  return `${value.slice(0, 8)}…`;
}

/** Credentials on the new lines of each changed file. */
export function findSecrets(changes: ReadonlyMap<string, FileChange>): QualityFinding[] {
  const findings: QualityFinding[] = [];
  for (const [file, change] of changes) {
    for (const [line, text] of change.newText ?? []) {
      for (const { name, pattern } of SECRET_FORMATS) {
        const match = pattern.exec(text);
        if (!match) continue;
        findings.push({
          file,
          line,
          rule: "security/hardcoded-secret",
          severity: "error",
          message: `${name} written in the file (${mask(match[0])})`,
          help: "read it from an environment variable or an ignored config file, and tell the user to rotate it",
        });
        break;
      }
    }
  }
  return findings;
}

/** Adds Colmena's findings to the checker's, without repeating a line the checker already reported. */
export function mergeFindings(checker: readonly QualityFinding[], own: readonly QualityFinding[]): QualityFinding[] {
  const key = (finding: QualityFinding) => `${finding.file}:${finding.line}:${finding.rule}`;
  const seen = new Set(checker.map(key));
  return [...checker, ...own.filter((finding) => !seen.has(key(finding)))];
}

/** Text with every recognized credential cut down to its first characters, for anything Colmena saves. */
export function maskSecrets(text: string): string {
  let masked = text;
  for (const { pattern } of SECRET_FORMATS) {
    masked = masked.replace(new RegExp(pattern.source, "g"), (value) => mask(value));
  }
  return masked;
}
