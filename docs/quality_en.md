# Code Quality in Colmena

A coding agent tends to say "done" too early: it skips the tests, leaves a key in the code or fixes something nobody asked for. Colmena tries to prevent that with four pieces that act at the end of each turn and with a report that stays as evidence. All of them come on and each can be turned off.

None of this certifies the code. Certifications such as ISO 9001, ISO 27001 or SOC 2 are given to an organization by an outside auditor, not by a tool. What Colmena does is make the agent check its work and keep a record of what was checked.

## Quality and security review (`qualityGate`)

When the turn ends, [aislop](https://github.com/scanaislop/aislop) reviews only the lines the agent changed and hands the problems back for it to fix, for at most two rounds. It runs with telemetry off.

Security problems come first in the list: keys written in the code, `eval`, SQL injection or XSS. aislop's rule only catches keys assigned to a variable with a suspicious name, so Colmena also looks for the formats of real keys (Stripe, AWS, GitHub, GitLab, Slack, Google, OpenAI, DeepSeek, Anthropic, private keys and Bearer tokens) in the new lines. That search works even if aislop is not installed, and the warning never repeats the key. When the review is on and aislop is not installed, Colmena says so once per session, with the command to install it, so you never take an unreviewed change for a reviewed one.

At the start of each request, Colmena keeps a copy of `package.json`. If the agent adds a dependency with known vulnerabilities, even through `npm install`, it has to upgrade it. Vulnerable dependencies the project already had are not held against it.

Colmena also looks for shell injection, which aislop only half covers: in our tests it caught `exec` with a template string, but not `execSync("ls " + folder)` or anything in Python. Colmena's own detector flags a shell command built from variable text in JavaScript and TypeScript (`exec`, `execSync`, `sh -c`, `shell: true`), Python (`os.system`, `os.popen`, `subprocess` with `shell=True`), Go (`sh -c`), PHP and Ruby, and asks the agent to pass the program and its arguments separately, which is the safe way. It does not flag calls that already do that, a constant command or regular expressions (`/pattern/.exec(text)`). It reads one line at a time, so a command split across lines gets past it.

If a finding clashes with something you asked for explicitly, such as a URL or a value, the agent respects your request and explains it. Not with security: if there is a safe way that gives the same result, it uses it and tells you why it departed from the request. We added this after seeing that, with the previous rule, DeepSeek left an unsafe `execSync` in place claiming you had asked for it that way.

Whatever is still open after the rounds is reported to you, and the report says whether there are security problems. Some things this review does not see: problems outside the changed lines, and dependencies from package managers other than npm.

```json
{ "qualityGate": { "enabled": true, "maxRounds": 2, "timeoutMs": 60000 } }
```

The aislop executable (`command`) can only be set in your user settings. If a project could choose it, downloading a repository would be enough for Colmena to run any program.

## Verification (`verificationGate`)

If the agent edited code, it cannot close the turn until the project's checks have passed after its last edit. Colmena finds them from the `typecheck`, `lint` and `test` scripts in `package.json` (with npm, pnpm, yarn or bun), from pytest, ruff, `cargo test` and `go test`, and in compiled projects from Maven or Gradle (`mvn test`, `./gradlew test`, with the project's wrapper when there is one), CMake with tests (`ctest`), a Makefile with a `test` or `check` target, and .NET (`dotnet test`). To see which ones a folder will require, run `colmena --doctor`.

Colmena does not run the checks. It watches the commands the agent runs and their exit code, so bash permissions still apply as always. A run whose result can be hidden, such as `npm test | tail` or `npm test || true`, does not count; `npm test 2>&1` or `timeout 120 npm test` does. If the agent did not run the checks or they failed, Colmena sends it back, and after two rounds it tells you the work was left unverified.

Sometimes a check fails because of something that was already broken and has nothing to do with the request. In that case the agent should not fix it: it has to show that its change adds no failures and tell you. We added this after seeing in a real test that, without that instruction, DeepSeek wrote a function nobody had asked for just to make `npm test` pass.

If the agent changed code without touching any test file, Colmena asks it once for a test that fails without the change and passes with it, or for a sentence explaining why none is needed (`requireTests`). Editing only documentation requires no checks.

```json
{ "verificationGate": { "enabled": true, "maxRounds": 2, "requireTests": true } }
```

If you prefer to choose the checks yourself, use `"commands": ["make check"]` in your user settings. It is not accepted in a project's settings either: by default Colmena lets commands run without asking, and that list would tell the agent what to run.

## Keeping the agent from making things up

A model remembers libraries as they were when it was trained, and sometimes not even that: it writes a function that does not exist, or that was renamed in your version. Colmena gives it two aids so that this does not happen, or does not last.

The first is a check right after each edit (`checkOnEdit`). When the agent edits a TypeScript file, or a JavaScript file in a project with `checkJs`, Colmena checks it with the TypeScript checker and, if the edit introduced type errors, returns them in the same step, with the line and the message. So the agent fixes a misspelled `parseDat` before building on top of it, instead of finding out at the end when it runs `npm run typecheck`. Errors that were already in the file do not count. It only works in projects with a `tsconfig.json` or `jsconfig.json`, because without one there is no way to know how to compile the code.

The second is a tool, `LookupLibrary`, with which the agent looks up what an installed library really offers: the exact version, what it exports, and the declaration and documentation of a function or class. It reads packages in `node_modules` and Python packages in a project virtual environment (`.venv`, `venv` or `env`). If the agent asks for a name that does not exist, the answer says so and suggests similar ones; if the library is not installed, it asks the agent not to write code against an API it only remembers.

Neither of them runs anything from the project or uses the network. Colmena ships its own TypeScript checker, which only reads files, and runs it in a separate thread so the terminal and VS Code do not freeze. If the first check of a large project takes more than 15 seconds, that edit goes on without it and the next ones are fast. To turn off the check on edit:

```json
{ "verificationGate": { "checkOnEdit": false } }
```

## When DeepSeek gets it wrong

DeepSeek V4 has known failures in long sessions, reported in other agents (see `docs/investigacion/deepseek-agente.md`). Colmena handles them without you doing anything:

- Loops. Sometimes it repeats the same tool without making progress, or the same text. Colmena detects it as Gemini CLI does: the same call, or a cycle of up to five identical calls, repeated five times, or the same text many times in a row. The first time it asks the model to change approach; the second time it stops the task and tells you.
- Calls written as text. Sometimes it writes a tool call in its internal format (DSML) instead of making it. Colmena recognizes it and runs it with the usual permissions, sandbox and hooks. If it is incomplete, nothing runs and the model is asked to repeat it.
- Malformed calls. A call with no name or no identifier is not sent back to DeepSeek, which would reject every following request. The model learns it was ignored, and if it insists three times in the same task, the task stops.

## Independent reviewer and a model for each job (`subagents`)

The agent can start a subagent, which is a new session with a clean context. Since it did not see the conversation, it does not carry the ideas that convinced the first agent everything was fine.

In `review` mode, the subagent reads `git diff` and the affected code, runs the project's checks and answers with a verdict (APPROVE or CHANGES REQUESTED) and one problem per line, with file, line, severity and a suggested fix. With DeepSeek it uses `deepseek-v4-pro`. In `plan` mode it reads the code a task touches and answers, before anything is written, with the steps, how to check each one and the edge cases a rushed implementation would miss; the agent asks for it before a large task or one whose path is not obvious. In `debug` mode it runs the failing check, follows the error to the line that causes it and proposes the smallest fix. Reviewing, planning and debugging are the moments when a mistake costs the most, so with DeepSeek all three use `deepseek-v4-pro`, and the rest of the work stays on the main model, which can be `deepseek-flash`. In `explore` mode it searches and reads code to answer a question, with the main model, without filling the agent's context. To make reviews cheaper, the reviewer gets the `git diff` of the changed files up front, with new files in full, up to about 20,000 characters; a bigger change it reviews by reading the files. Each subagent has a cap of 40 model requests. We measured it on December 24 (`bench/results/2026-12-24-t13/ANALISIS.md`): when the request spells out the edge cases, DeepSeek gets it right alone and the review is pure cost; when it leaves out something a person would expect, the agent sometimes gets it wrong, and a reviewer on flash went as far as approving that mistake. That is why the reviewer is `deepseek-v4-pro` and automatic review is limited to large changes.

The review, plan, debug and explore subagents are read-only, and that does not depend on what the model declares. Its editing tools are blocked, and from the terminal it can only use commands Colmena recognizes as read-only: `git status`, `diff`, `log` and `show`, `ls`, `cat`, `grep`, `find`, `sed -n` and the project's checks, such as `npm test`, `npm run <script>`, pytest, `cargo test`, `go test`, `mvn test`, `./gradlew test`, `dotnet test`, `ctest`, `make test`, `tsc` or `eslint`. For Maven, Gradle, .NET, CTest and make only their test goals are accepted, with options that do not point outside the project. Any other command, a redirect to a file or a `$(...)` is rejected before it runs. In case something slips through, for example a test script that writes files, Colmena snapshots the project before starting the subagent and, when it ends, undoes whatever changed and tells you. The snapshot lives in a separate git repository inside Colmena's folder, so it does not touch yours; it respects your `.gitignore` and leaves out generated folders such as `node_modules`, `dist` or `coverage`. It cannot start other subagents either. Its tokens are added to `/consumo` and its sessions are saved separately, in `~/.colmena/projects/<project>/subagents/`, so they do not show up in your session list.

The agent can also run subagents in the background, as in Claude Code: for example, it asks for a review of the part it already finished and goes on with the rest, or sends two explorations at once. Each one runs while the agent keeps working, its answer arrives as a message, and the turn does not end until all of them have answered. Up to four can run at once, and you see them in the activity list. Since they work while the agent edits, what they change cannot be undone with the project snapshot: that is why they run inside the command sandbox with the whole project read-only, and without a sandbox the subagent runs as usual, waiting. For the same reason, a background subagent cannot run checks that write files inside the project; those stay in the foreground.

When a change is large, Colmena starts the review on its own, once per task and only after the checks have passed. By default, large means three code files or 80 changed lines; documentation does not count. If the reviewer asks for changes, the agent gets the findings, fixes the real ones and explains why it sets the others aside. If the agent had already asked for a review after its last change, Colmena does not repeat it. And if the agent kept editing after that review, only what changed since is reviewed, and nothing when that is only tests or a small change: in the measurement of 29 December, a second full review after two test edits took 11 minutes and doubled the task's cost. On small changes the review only happens if the agent asks for it, because it costs several times what the task costs: in a real test it found two mistakes the agent had missed, and the task came out about eight times more expensive.

Debugging can also start on its own, in two cases: when a check fails three times in a row within one turn, each time after an attempted fix, and when the verification gate already sent the agent back once and the check keeps failing. In both, Colmena asks a `debug` subagent for the cause and hands the diagnosis to the agent before its next step. A stuck model tends to try variations of the same wrong idea; a fresh look with a stronger model breaks that circle. It happens once per task, only when the check really failed (not when the agent did not run it), and it is noted in the quality report. Turn it off with `"autoDebug": false`. In the December 25 measurement (`bench/results/2026-12-25-debug/ANALISIS.md`) flash solved both debugging tasks alone and the safety net never kicked in; while it does not kick in, it costs nothing.

Colmena can also start a large task with a plan, although it comes off. Flash does not ask for a plan on its own, not even on hard tasks, so with `"autoPlan": true` Colmena asks for it: a short query to the main model decides whether the new request needs one (a feature that touches several files, a module, a refactor or several requirements at once, and not a question or a one-line fix). If it does, a `plan` subagent with `deepseek-v4-pro` reads the code and writes the approach, the steps with how to check each one, and the edge cases. The agent gets the plan before its first step, keeps it as a task list with `UpdatePlan`, and before closing Colmena asks it to finish the steps left unchecked. We left it off because in the December 26 measurement (`bench/results/2026-12-26-plan/ANALISIS.md`) flash solved the hard tasks just as well with and without a plan, and with a plan each task cost 60% more. It helps if flash gets large tasks wrong in your project. It does not run in plan mode, where the agent writes the plan itself, and it is noted in the quality report.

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

## Subagents that edit (`work`)

Since 0.9.8, the agent can give a subagent a bounded change to make itself: for example, three files that do not depend on each other, one for each subagent. The mode is called `work`, and it is based on how Codex, OpenCode, Gemini CLI and Claude Code do it (the research is in `docs/investigacion/subagentes-que-editan.md`).

A `work` subagent uses the same model as the main agent, your permissions, the command sandbox and your hooks. Its edits count as the agent's: verification requires the checks to pass after them, they go into the quality report and `/undo` takes them back. It cannot ask you questions, but when it needs a permission the request reaches you with its name first, for example "The subagent “work: add the file” asks for permission", and approving lets it go on where it was; denying refuses only that action. In VS Code's Ask mode it asks whatever the agent would ask, and it cannot be started in plan mode, which changes no files.

In the background, each `work` subagent works in a copy of the project of its own (a git worktree), so it does not touch the files the main agent is editing. The copy starts from the project as it is, uncommitted changes included, lives outside the project, in the sandbox's folder, and creates no branch in your repository. When the subagent finishes, Colmena brings its changes back file by file: if the project changed other parts of the same file meanwhile, both changes stay; if it changed the same lines, nothing is applied, you are told, and the copy stays for you to look at. Files that make a tool run programs (`.git`, `.vscode`, `.envrc`, `.husky` and the like) are never brought back. Working in the background needs a git repository with at least one commit and the command sandbox; otherwise, or when the repository uses git filters such as Git LFS, or while Ask mode is on, the subagent works in the foreground.

Two agents never write the same file at once: each edit takes a lock on the file, as in OpenCode, and if the file changed while it waited, the edit asks to read it again.

The limits are the same as for the other subagents: one level (a subagent does not start others) and up to four in the background. If Colmena closes while a subagent works in the background, its copy stays in `~/.cache/colmena-sandbox`; the notice says how to remove it with `git worktree remove`.

When it helps: in the December 29 measurement (`bench/results/2026-12-29-work/ANALISIS.md`), two tasks of three small files came out perfect with and without subagents, but without them they took less time and cost less than half (USD 0.085 against 0.154, and 0.109 against 0.182). Each subagent starts by reading the project, and the code they write together tends to be longer, so the change counts as large and the automatic review on the stronger model kicks in. They pay off on larger jobs, where each part takes several steps, and when each part really touches its own files.

## Custom subagents

Besides the subagents Colmena ships (review, plan, debug, explore and edit), you can define your own, each with its instructions and, if you want, its model. It is a Markdown file with a header, in the same format Claude Code uses:

```markdown
---
name: security-reviewer
description: Reviews a change for injections, keys written in the code and unsafe defaults.
model: deepseek-v4-pro
---
You review code for security problems. Start with git diff, read what changed
and what it touches, and answer with one line per finding: file:line, severity and fix.
```

Save it in `.colmena/agents/` inside the project, or in `~/.colmena/agents/` to have it everywhere. Colmena also reads `.claude/agents/` and `~/.claude/agents/`, so agents you already wrote for Claude Code work as they are. If a project agent and one of yours have the same name, the project's wins.

The main agent sees each one's name and description and uses it when the description fits the task; you can also ask for it by name. It runs like the other subagents: without seeing the conversation, read-only (even if the file has a `tools` field), in the foreground or in the background. To have it edit like a `work` subagent, add `mode: work` to its header; for a project agent that only applies once you trust the project. `model` is optional; without it, or with `inherit`, it uses the explore model. A project agent's model only applies when you trust the project, like the model in its settings, so that a stranger's repository cannot pick an expensive model on your account.

## Quality report (`qualityReport`)

When each task that changed files ends, Colmena saves a report in Markdown, to read, and in JSON, for tools. It covers what was asked, which files changed, each project check with its command, how many times it ran and its last result, what the quality review returned and what was left open, whether the change brings tests, whether there was an independent review and what it said, and the agent's final answer. At the top goes the verdict, verified or unverified, with the reasons.

The report includes a table following ISO/IEC 25010:2023. Only the characteristics Colmena can measure are assessed: functional suitability, security and maintainability. The others appear as "Not assessed" and never as met.

By default the report goes to `~/.colmena/projects/<project>/reports/`. To keep it inside the project, give a folder relative to it:

```json
{ "qualityReport": { "enabled": true, "dir": "docs/quality" } }
```

If a key shows up in the request or the answer, it is saved masked. With `colmena -x`, the report path and the unverified-work warnings go to stderr, and the exit code does not change.

## Bundled skills

Colmena ships `verification-before-completion`, `systematic-debugging` and `requesting-code-review`, from [obra/superpowers](https://github.com/obra/superpowers), and `research-first`, `running-spikes`, `pushback`, `writing-tests` and `simplifying-a-codebase`, from [mtschoen/skills-working-method](https://github.com/mtschoen/skills-working-method). All are MIT and keep their license in their folder.

## Measuring the effect

`bench/` has test tasks with hidden tests the agent never sees. They are for comparing Colmena with these pieces on and off:

```bash
node bench/validate.mjs     # checks that the hidden tests are fair
node bench/run.mjs --reps 3 --work /tmp/colmena-bench
node bench/summary.mjs
```

The first measurement, from December 23, 2026, is in `bench/results/2026-12-23/ANALISIS.md`.
