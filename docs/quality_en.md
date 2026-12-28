# Code quality in Colmena

An AI agent tends to say "done" too early: it skips the tests, leaves a key in the code or fixes something nobody asked for. Colmena works against that with four pieces that act at the end of each turn, plus a report kept as evidence. All of them are on by default and each can be turned off.

None of this certifies code. Certifications such as ISO 9001, ISO 27001 or SOC 2 are granted to an organization by an external auditor. Colmena makes the agent check its own work and records what was checked.

## Quality and security review (`qualityGate`)

At the end of the turn, [aislop](https://github.com/scanaislop/aislop) reviews only the lines the agent changed and sends the problems back, for two rounds at most, with its telemetry off. Security problems come first: secrets in source, `eval`, SQL injection, XSS. Because aislop only flags a secret assigned to a suspiciously named variable, Colmena also matches real credential formats (Stripe, AWS, GitHub, GitLab, Slack, Google, OpenAI, DeepSeek, Anthropic, private keys, bearer tokens) on new lines. That check works without aislop and never repeats the credential.

`package.json` is snapshotted at each request, so a known-vulnerable dependency the agent adds, even with `npm install`, must be upgraded; ones the project already had are left alone. A finding that conflicts with something the user explicitly asked for, such as a URL or a value, is set aside and explained, except for security: when a safe way gives the same result, the agent uses it and says why. Whatever remains after the last round is reported to the user. Colmena also looks for shell injection, which aislop covers only in part: in our tests it flagged `exec` with a template but not `execSync("ls " + folder)` or anything in Python. Its own check flags a shell command built from variable text in JavaScript and TypeScript (`exec`, `execSync`, `sh -c`, `shell: true`), Python (`os.system`, `os.popen`, `subprocess` with `shell=True`), Go (`sh -c`), PHP and Ruby, and asks for the program and its arguments to be passed separately. It reads one line at a time, so a command split across lines is missed. The review does not see problems outside the changed lines, and audits npm dependencies only.

```json
{ "qualityGate": { "enabled": true, "maxRounds": 2, "timeoutMs": 60000 } }
```

The aislop executable (`command`) can only be set in user settings, so that cloning a repository cannot make Colmena run an arbitrary program.

## Verification (`verificationGate`)

After the agent edits code, its turn cannot end until the project's own checks have passed after its last edit. They are detected from the `typecheck`, `lint` and `test` scripts in `package.json` (npm, pnpm, yarn or bun), pytest, ruff, `cargo test` and `go test`; `colmena --doctor` lists them for the current folder.

Colmena never runs the checks itself. It watches the agent's commands and their exit status, so bash permissions apply as usual. A run whose status could be hidden, like `npm test | tail` or `npm test || true`, does not count; `npm test 2>&1` and `timeout 120 npm test` do. When the checks were not run or failed, the agent is sent back, and after two rounds the user is told the work is unverified.

A check that fails because of something already broken and unrelated to the request should not be fixed: the agent shows its change adds no new failure and says so. We added this after a real run where DeepSeek implemented an unrequested function to make `npm test` pass. When code changed without any test file, the agent is asked once for a test that fails without the change and passes with it, or for a reason none is needed (`requireTests`). Documentation-only edits need no checks.

```json
{ "verificationGate": { "enabled": true, "maxRounds": 2, "requireTests": true } }
```

`"commands": ["make check"]` replaces detection, from user settings only.

## Keeping the agent from making things up

A model remembers libraries as they were when it was trained, and sometimes not even that: it calls a function that does not exist, or that was renamed in your version. Colmena gives it two aids against this.

The first is a check right after each edit (`checkOnEdit`). When the agent edits a TypeScript file, or a JavaScript file in a project with `checkJs`, Colmena type-checks it and returns the errors the edit introduced in the same step, with line and message, so a mistyped `parseDat` gets fixed before the agent builds on it. Errors that were already in the file do not count. It needs a `tsconfig.json` or `jsconfig.json`, since without one the compiler settings are unknown.

The second is a tool, `LookupLibrary`, that tells the agent what an installed library really provides: the exact version, its exports, and the declaration and docs of a function or class. It reads packages from `node_modules` and Python packages from a project virtualenv (`.venv`, `venv` or `env`). A name that does not exist is reported with similar ones; a library that is not installed comes with a request not to write code against an API the model only remembers.

Neither runs anything from the project or uses the network. Colmena ships its own TypeScript compiler, which only reads files, and runs it in a separate thread so the terminal and VS Code stay responsive. If the first check in a large project takes longer than 15 seconds, that edit goes without it and later ones are fast. To turn the edit check off:

```json
{ "verificationGate": { "checkOnEdit": false } }
```

## When DeepSeek gets it wrong

DeepSeek V4 has known failures in long sessions, reported in other agents (see `docs/investigacion/deepseek-agente.md`). Colmena handles them for you:

- **Loops.** It sometimes repeats the same tool without making progress, or the same text. Colmena detects it as Gemini CLI does: the same call, or a cycle of up to five calls, repeated five times, or the same text many times in a row. The first time it asks the model to change its approach; the second time it stops the task and tells you.
- **Calls written as text.** It sometimes writes a tool call in its internal format (DSML) instead of making it. Colmena reads it back and runs it with the usual permissions, sandbox and hooks. An incomplete one runs nothing, and the model is asked to make it again.
- **Malformed calls.** A call without a name or id is not sent back to DeepSeek, which would reject every later request. The model hears it was ignored, and if it keeps doing it three times in a task, the task stops.

## Independent reviewer and a model for each task (`subagents`)

The agent can start a subagent, a fresh session with a clean context. Having not seen the conversation, it does not carry over the reasoning that convinced the first agent everything was fine. In `review` mode it reads `git diff` and the code involved, runs the project's checks and answers with a verdict (APPROVE or CHANGES REQUESTED) and one finding per line, on `deepseek-v4-pro` with DeepSeek. In `plan` mode it reads the code a task touches and answers, before anything is written, with the steps, how to verify each one and the edge cases a hurried implementation would miss; the agent asks for one before a large task or one whose approach is not obvious. In `debug` mode it runs the failing check, follows the error back to the line that causes it and proposes the smallest fix. Reviewing, planning and debugging are where a mistake costs the most, so on DeepSeek all three run on `deepseek-v4-pro` while the rest of the work stays on the main model, which can be `deepseek-flash`. In `explore` mode it searches and reads code to answer a question, on the main model. To keep reviews cheaper, the reviewer gets the `git diff` of the changed files up front, with new files in full, up to about 20,000 characters; a larger change is reviewed from the files. Each subagent may make at most 40 model requests. We measured it on December 24 (`bench/results/2026-12-24-t13/ANALISIS.md`): when the request spells out the edge cases, DeepSeek gets them right alone and a review only adds cost; when it leaves out something a person would expect, the agent sometimes slips, and a reviewer on flash once approved that bug. Hence the reviewer runs on `deepseek-v4-pro` and the automatic review is limited to large changes.

Subagents are read-only, and that does not rest on what the model declares. Their edit tools are blocked, and in the shell they may only run commands Colmena reads as inspection (`git status`, `diff`, `log`, `show`, `ls`, `cat`, `grep`, `find`, `sed -n`) or as the project's checks (`npm test`, `npm run <script>`, pytest, `cargo test`, `go test`, `tsc`, `eslint`); anything else, redirection to a file or `$(...)` is refused before it runs. In case something slips through, such as a test script that writes files, Colmena snapshots the project before the subagent starts and undoes whatever changed when it finishes, with a warning. The snapshot lives in a separate Git repository in Colmena's storage, respects the project's `.gitignore` and skips generated folders such as `node_modules`, `dist` and `coverage`. Subagents cannot start subagents of their own. Their tokens count in `/consumo` and their sessions are kept in `~/.colmena/projects/<project>/subagents/`, out of the session list.

The agent can also start subagents in the background, as in Claude Code: it asks for a review of the part that is finished and goes on with the rest, or sends two explorations at once. Each runs while the agent keeps working, its answer arrives as a message, and the turn does not end until all of them have answered. Up to four run at once, shown in the activity list. Since they run while the agent edits, a project snapshot cannot undo what they change, so they run in the command sandbox with the whole project read-only; without a sandbox the subagent runs as before, in the foreground. For the same reason a background subagent cannot run checks that write files in the project; those stay in the foreground.

For a large change Colmena starts the review itself, once per task and only after the checks pass. By default that means three code files or 80 changed lines; documentation does not count. If the reviewer asks for changes, the agent gets the findings, fixes the real ones and explains the rest. No automatic review runs when the agent already had the change reviewed after its last edit. Small changes are reviewed only when the agent asks, because a review costs several times the task: in a real run it found two bugs the agent had missed and the task cost about eight times more.

Debugging can start by itself too, in two cases: when a check fails three times in a row within one turn, each time after an attempted fix, and when the verification gate already sent the agent back once and the check still fails. Either way Colmena asks a `debug` subagent for the cause and hands the diagnosis to the agent before its next step. A stuck model tends to try variations of the same wrong idea; a fresh look on a stronger model breaks that loop. It happens once per task, only when the check actually failed (not when the agent did not run it), and the quality report records it. Turn it off with `"autoDebug": false`. In the December 25 run (`bench/results/2026-12-25-debug/ANALISIS.md`) flash solved both debugging tasks alone and the net never fired; until it fires, it costs nothing.

Colmena can also start a large task with a plan, though it ships turned off. Flash does not ask for a plan on its own, not even on hard tasks, so with `"autoPlan": true` Colmena asks for it: a short request to the main model decides whether the new request needs one (a feature across several files, a module, a refactor or several requirements at once, not a question or a one-line fix). If it does, a `plan` subagent on `deepseek-v4-pro` reads the code and writes the approach, the steps with how to check each one, and the edge cases. The agent gets the plan before its first step, keeps it as a task list with `UpdatePlan`, and before it finishes Colmena asks it to complete the unchecked steps. We left it off because in the December 26 run (`bench/results/2026-12-26-plan/ANALISIS.md`) flash solved the hard tasks just as well with and without a plan, and with a plan each task cost 60% more. It helps if flash gets large tasks wrong in your project. It does not run in plan mode, where the agent writes the plan itself, and the quality report records it.

```json
{
  "subagents": {
    "enabled": true,
    "reviewModel": "deepseek-v4-pro",
    "exploreModel": "deepseek-flash",
    "planModel": "deepseek-v4-pro",
    "debugModel": "deepseek-v4-pro",
    "autoReview": { "enabled": true, "minFiles": 3, "minLines": 80 },
    "autoDebug": true,
    "autoPlan": false
  }
}
```

Subagents that edit and run in parallel are not there yet.

## Custom subagents

Besides Colmena's four subagents (review, plan, debug and explore), you can define your own, each with its instructions and, if you like, its model. It is a Markdown file with a header, in the format Claude Code uses:

```markdown
---
name: security-reviewer
description: Reviews a change for injection, keys written in the code and unsafe defaults.
model: deepseek-v4-pro
---
You review code for security problems. Start from git diff, read what changed and what
it touches, and answer with one line per finding: file:line, severity and fix.
```

Save it in `.colmena/agents/` inside the project, or in `~/.colmena/agents/` to have it everywhere. Colmena also reads `.claude/agents/` and `~/.claude/agents/`, so agents you already wrote for Claude Code work as they are. When a project agent and one of yours share a name, the project's wins.

The main agent sees each one's name and description and uses it when the description fits the task; you can also ask for it by name. It runs like the other subagents: without seeing the conversation, read-only (even if the file has a `tools` field), in the foreground or the background. `model` is optional; without it, or with `inherit`, the explore model is used. A project agent's model applies only once you trust the project, like the model in its settings, so a cloned repository cannot pick an expensive model on your account.

## Quality report (`qualityReport`)

After each task that changed files, Colmena saves a Markdown report and a JSON copy for tools. It covers the request, the changed files, each project check with its command, runs and last result, what the review sent back and what was left, whether tests came with the change, the independent review and its verdict, and the agent's final answer. A verified or unverified verdict with its reasons sits at the top, and an ISO/IEC 25010:2023 table marks what Colmena does not measure as not assessed.

Reports go to `~/.colmena/projects/<project>/reports/`, or to a folder inside the project with `{ "qualityReport": { "dir": "docs/quality" } }`. Credentials in the request or answer are masked. With `colmena -x`, the report path and unverified-work warnings go to stderr and the exit code is unchanged.

## Measuring the effect

`bench/` holds tasks with hidden tests the agent never sees, to compare Colmena with these pieces on and off: `node bench/validate.mjs`, then `node bench/run.mjs --reps 3 --work /tmp/colmena-bench` and `node bench/summary.mjs`.
