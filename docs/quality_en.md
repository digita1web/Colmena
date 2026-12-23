# Code quality in Colmena

Colmena reviews the agent's work before calling it done: three gates that act at the end of each turn, and a report kept as evidence. Everything is on by default; each piece can be turned off.

None of this certifies code. It gathers evidence and makes the agent check its own work; certifications (ISO 9001, ISO 27001, SOC 2) are granted to an organization by an external auditor, not by a tool.

## 1. Quality and security gate (`qualityGate`)

At the end of the turn, [aislop](https://github.com/scanaislop/aislop) reviews **only the lines the agent changed** and sends the problems back for fixing (2 rounds at most). Its telemetry is always off.

- **Security** problems come first: secrets in source, `eval`, SQL injection, XSS.
- Colmena also matches real credential formats (Stripe, AWS, GitHub, GitLab, Slack, Google, OpenAI/DeepSeek/Anthropic, private keys, bearer tokens) on new lines, **even without aislop installed**, and never repeats the credential in its feedback.
- `package.json` is snapshotted at each request, so a known-vulnerable dependency the agent adds, even with `npm install`, must be upgraded. Only dependencies the agent added count.
- Problems left after the last round are reported to the user, with a separate warning for security ones.

Known limits: nothing outside the changed lines, no detection of shell injection such as `execSync("ls " + input)`, and the dependency audit covers npm only.

```json
{ "qualityGate": { "enabled": true, "maxRounds": 2, "timeoutMs": 60000 } }
```

`command` (the aislop executable) is read from user settings only, never from a project.

## 2. Verification gate (`verificationGate`)

After the agent edits code, its turn cannot end until the project's own checks have passed **after its last edit**.

- Checks are detected: `typecheck`, `lint` and `test` scripts in `package.json` (npm, pnpm, yarn or bun), pytest, ruff, `cargo test` and `go test`.
- **Colmena never runs them itself**: it watches the agent's commands and their exit status, so bash permissions still apply. A run whose status could be hidden (`npm test | tail`, `npm test || true`, `; echo`) does not count.
- When checks were not run or failed, the agent is sent back; after 2 rounds the user is told the work is **unverified**.
- Failures that were already there and are outside the request must not be fixed: the agent shows its change adds no new failure and says so.
- **Tests first** (`requireTests`): when code changed without any test file, the agent is asked **once** for a test that fails without the change and passes with it, or for a one-sentence reason it needs none; the user is told when no test came.
- Editing only documentation needs no checks.

```json
{ "verificationGate": { "enabled": true, "maxRounds": 2, "requireTests": true } }
```

`"commands": ["make check"]` replaces detection, from user settings only. `colmena --doctor` lists the checks for the current folder.

## 3. Quality report (`qualityReport`)

After each task that changed files, Colmena saves a Markdown and a JSON report: the request, changed files and the agent's final answer; each project check with its command, runs and last result; what the review sent back and what was left; whether tests came with the change; a verified/unverified verdict with reasons; and an **ISO/IEC 25010:2023** table where only measured characteristics (functional suitability, security, maintainability) can be met and the rest are **Not assessed**.

Reports go to `~/.colmena/projects/<project>/reports/`, or to a folder inside the project with `{ "qualityReport": { "dir": "docs/quality" } }`. Credentials in the request or answer are masked. With `colmena -x`, the report path and unverified-work warnings go to stderr; the exit code is unchanged.

## Measuring the effect

`bench/` holds tasks with hidden tests to compare Colmena with these pieces on and off: `node bench/validate.mjs`, `node bench/run.mjs --reps 3 --work /tmp/colmena-bench`, `node bench/summary.mjs`.
