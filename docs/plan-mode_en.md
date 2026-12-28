# Plan Mode

Plan mode is a way of working with Colmena in which the agent builds a detailed plan with you without touching the code. You plan first and implement afterwards, so every step of a complex task has a clear reason.

## What it is for

Asking the agent to "just do it" works well for simple tasks. In a refactor across several files, a new feature or an architecture change, these things tend to happen:

- The agent starts editing without the full picture and takes a wrong path.
- There was no agreement before starting, and correcting course later is expensive.
- Planning and implementation get mixed up, and it is hard to tell why each decision was made.

Plan mode separates thinking from doing. First you explore, ask and agree; once the plan leaves no open decisions, you move on to implementing.

## How to turn it on

| Way | What to do |
| --- | ---------- |
| Shortcut | `Shift+Tab` in the text box toggles between plan mode and normal mode |
| Command | Type `/plan`, or open the menu with `/` and pick `/plan` |
| VS Code | On the mode button, next to `/`, pick **Plan**; `Shift+Tab` in the text box cycles through Ask, Auto and Plan |

With plan mode on, a yellow `💡 Plan mode` indicator appears in the top-right corner of the text box.

To leave, press `Shift+Tab` again, or choose "switch to Default mode" after reviewing a plan.

## How the agent works in plan mode

### Three stages

1. Getting to know the project. It reads files, searches the code and checks the settings to understand how everything fits. Whatever it can find out on its own, it finds out before asking you.
2. Understanding what you want. It asks about the goal and your preferences: what counts as success, how far the change goes, what constraints there are and what trades off against what.
3. Agreeing on how. With the goal clear, it discusses the implementation: the API design, how data flows, edge cases, how it will be tested, until no decision is left pending.

At each stage it asks you with the `AskUserQuestion` tool, with concrete options to choose from.

### The rule: change nothing

In plan mode the agent plans and does not touch the code. It can:

- Read and search files, settings, types and documentation.
- Analyze the code without running it.
- Run dry-run commands that do not change files in the repository.
- Run tests or builds that write to caches or generated folders (such as `target/` or `.cache/`) without touching files in the repository.

It cannot:

- Edit or write files.
- Run formatters or linters that rewrite files.
- Apply patches, migrations or code generators.
- Run commands meant to carry out the plan rather than refine it.

### Permissions

Even if your `settings.json` allows writing, deleting or something similar without asking, in plan mode those actions always ask. These scopes ask for confirmation the first time they are used in plan mode:

| Scope | What it covers |
| ----- | -------------- |
| `write-in-cwd` | Creating or overwriting files inside the project |
| `write-out-cwd` | Creating or overwriting files outside the project |
| `delete-in-cwd` | Deleting files inside the project |
| `delete-out-cwd` | Deleting files outside the project |
| `mutate-git-log` | Changing Git history |

So even with broad permissions, plan mode does not change your code without your confirmation.

## The proposed plan

When the agent considers the plan complete, meaning whoever implements it will not have to decide anything else, it delivers it inside a `<proposed_plan>` block:

```xml
<proposed_plan>
The plan, in Markdown
</proposed_plan>
```

A plan usually has:

- Title: the plan's name.
- Summary: a quick overview.
- Main changes: what changes, described by behavior and not file by file.
- Test plan: the cases and scenarios to test.
- Assumptions: what was taken for granted and the defaults chosen.

As soon as the plan is out, Colmena shows these options, with nothing for you to type:

| Option | What happens |
| ------ | ------------ |
| **1. implement this plan** | Leaves plan mode and asks the agent to start coding |
| **2. clear context and implement** | Saves the current session, opens a new one that carries only the approved plan and starts implementing in normal mode |
| **3. stay in Plan mode** | Stays in plan mode to keep refining |
| **4. switch to Default mode** | Leaves plan mode without starting to implement |

Choose with `1` to `4`, or move with `↑` and `↓` and confirm with `Enter`. `Esc` is the same as "stay in Plan mode". If you cleared the context, the plan's session is still available with `/resume`; the new one does not inherit its conversation.

## Plan mode, the UpdatePlan tool and the plan subagent

Plan mode is a conversation with you whose result is the complete plan in the `<proposed_plan>` block.

`UpdatePlan` is the progress list the agent uses while it works to show which step it is on. It does not enter or leave plan mode and it is not the final plan.

The plan subagent is something else: outside plan mode, before a large or unclear task, the agent can ask a read-only subagent running `deepseek-v4-pro` for a plan. That subagent reads the code and returns the steps, how to check each one and the edge cases a rushed implementation would miss. It does not ask you anything; to decide together with the agent, use plan mode. More in [quality_en.md](quality_en.md).

The three work together: during implementation, the agent can use `UpdatePlan` to track the progress of a plan already agreed on in plan mode.

## Examples

### A new feature

```
Add pagination and search to the user list.
```

In plan mode, the agent first understands the code structure, the routes and the data models. Then it discusses the kind of pagination (cursor or offset), the scope of the search and the API changes, and only then delivers the complete plan.

### A refactor

```
Split the tangled business logic in UserService into independent services.
```

The agent looks at what `UserService` depends on and who calls it, and proposes how to split it, with the migration steps and what to watch out for so nothing breaks.

### An architecture review

```
Analyze the current authentication flow and suggest security improvements.
```

The agent goes through the authentication code, finds the risks and delivers concrete steps to improve it, as a plan.
