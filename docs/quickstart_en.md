# Quickstart

Colmena is an AI coding agent for DeepSeek models. It works in the terminal and in VS Code, reads your project, edits files and runs commands, and does not call a change done until the project's tests, lint and type checks pass. Skills and MCP servers extend it.

## Prerequisites

Before you start, make sure you have:

- Node.js `22` or later
- A DeepSeek API key

## Install

Install it from npm:

```bash
npm install -g @digita1web/colmena
```

To build it from source instead:

```bash
git clone https://github.com/digita1web/Colmena.git
cd Colmena && npm ci && npm run generate && npm run build
cd packages/cli && npm link
```

Check that it is installed:

```bash
colmena --version
```

The VS Code extension is on the [Marketplace](https://marketplace.visualstudio.com/items?itemName=digita1web.colmena): in VS Code open Extensions and search for "Colmena". In Cursor, VSCodium and other compatible editors, install it from [Open VSX](https://open-vsx.org/extension/digita1web/colmena). It uses the same configuration as the command.

## Configure DeepSeek

Create `~/.colmena/settings.json` with your key:

```json
{
  "env": {
    "MODEL": "deepseek-flash",
    "BASE_URL": "https://api.deepseek.com",
    "API_KEY": "sk-..."
  },
  "thinkingEnabled": true,
  "reasoningEffort": "high"
}
```

Replace `sk-...` with your key. `deepseek-flash` is fast and cheap, and fine for everyday work. Colmena switches to `deepseek-v4-pro` on its own where a mistake costs more: to review large changes, to plan a large task and to find the cause of a test that keeps failing. To use pro for everything, set `"MODEL": "deepseek-v4-pro"`.

Common fields:

| Field | Description |
| ----- | ----------- |
| `env.MODEL` | The main model, for example `deepseek-flash` or `deepseek-v4-pro` |
| `env.BASE_URL` | The API endpoint, default `https://api.deepseek.com` |
| `env.API_KEY` | Your DeepSeek key |
| `thinkingEnabled` | Whether the model thinks before answering |
| `reasoningEffort` | How much it thinks: `"low"`, `"high"` or `"max"` |

A project can have its own `.colmena/settings.json` to change the model, permissions or MCP servers for that project only. For all configuration options, see [configuration_en.md](configuration_en.md).

Want Claude, GPT or Gemini? Colmena also works with [OpenRouter](https://openrouter.ai), which reaches many models with one key. In VS Code, choose OpenRouter on the API key page (or run "Colmena: Configure provider and model") and click "Connect with OpenRouter": your browser opens, you sign in and the key arrives by itself. In the terminal, run `colmena --openrouter`. Details are in [configuration_en.md](configuration_en.md#other-models-claude-gpt-and-gemini-through-openrouter).

## Start

Open your project directory:

```bash
cd path/to/your/project
colmena
```

Colmena starts an interactive terminal UI in the current directory. Type a task and press `Enter`.

To start with an initial prompt:

```bash
colmena -p "Summarize this project"
```

## Try These First

Start with a read-only task:

```text
Summarize this repository and explain how to run it.
```

```text
Find the main entry points and explain the request flow.
```

Then try a coding task:

```text
Add a unit test for the login validation logic.
```

```text
Run the test suite and fix the failing tests.
```

You can also ask for a plan first:

```text
Before editing files, propose a plan for adding pagination to the user list.
```

## Basic Controls

| Action | Key |
| ------ | --- |
| Send message | `Enter` |
| Insert a newline | `Shift+Enter` or `Ctrl+J` |
| Interrupt the current response | `Esc` |
| Paste an image | `Ctrl+V` (macOS / Linux) or `Alt+V` (Windows) |
| Quit | Press `Ctrl+D` twice, or use `/exit` |

## Slash Commands

Type `/` in the input box to open the command menu.

| Command | Action |
| ------- | ------ |
| `/new` | Start a new conversation |
| `/resume` | Choose a previous conversation to continue |
| `/fork` | Fork the current conversation |
| `/continue` | Continue the current conversation or resume the latest one |
| `/plan` | Turn plan mode on or off: the agent plans without editing |
| `/compact` | Summarize the conversation to free up context |
| `/consumo` | Tokens, cache and cost of the session |
| `/contexto` | What takes up the model's context |
| `/ajustes` | Settings in a menu |
| `/copy` | Copy the last assistant response's text to the clipboard |
| `/model` | Switch model, thinking mode, and reasoning effort |
| `/permissions` | Configure tool permissions interactively |
| `/init` | Create an `AGENTS.md` instruction file for the current project |
| `/skills` | Show available Agent Skills |
| `/mcp` | Show MCP servers and their tools, and sign in |
| `/conectores` | Add official connectors: GitHub, Supabase, Cloudflare and more |
| `/undo` | Restore code and/or conversation to an earlier point |
| `/raw` | Change the display mode |
| `/exit` | Quit Colmena |

## Add Project Instructions

Run this inside a project:

```text
/init
```

Colmena helps create `AGENTS.md`. Use it to record project conventions, such as:

- How to install dependencies and run tests
- Code style and contribution expectations
- Important directory notes
- Checks to run before or after editing code

Colmena automatically uses these instructions when working in the project.

## Use Skills

Agent Skills are reusable workflows, such as code review, release checks, documentation generation, or framework-specific development steps.

List available skills:

```text
/skills
```

You can also type `/` and choose a skill from the menu.

For more details, see [agent-skills_en.md](agent-skills_en.md).

## Connect External Tools

Use MCP to connect Colmena to GitHub, browsers, databases, or other services. `/conectores` adds verified official connectors with Enter.

After configuring MCP, run:

```text
/mcp
```

This shows connected MCP servers and available tools.

For setup instructions, see [mcp_en.md](mcp_en.md).

## Permissions and Safety

Colmena may read files, edit code, or run commands. You can configure which actions are allowed automatically, which require confirmation, and which are denied.

By default it works without asking for each step, so it can read, write and run commands in one go. For more caution, set strict permissions and it asks before the riskier actions; in VS Code, the Ask mode does that from the panel. For details, see [permission_en.md](permission_en.md).

Whatever the permissions, Colmena checks every change before handing it over: tests, lint, type checks, keys written in the code, unsafe commands and vulnerable dependencies. See [quality_en.md](quality_en.md).

## Hooks

A hook is a command of yours that Colmena runs on its own before or after the agent uses a tool, when you write to it or when it is about to finish: format every file it edits, stop a dangerous command, or ask it to run the tests before closing. They go in `hooks` in your `settings.json`, in Claude Code's format. A project's hooks wait for your trust. Examples in [hooks_en.md](hooks_en.md).

## Custom Subagents

Besides Colmena's own subagents you can write yours: a Markdown file in `.colmena/agents/` (or `~/.colmena/agents/`) with a name, a description, its instructions and, optionally, its model. The agent uses one when its description fits the task. They are always read-only. Details in [quality_en.md](quality_en.md#custom-subagents).

## Task Completion Notifications

Colmena can run a notification script when a task finishes, such as sending a Slack or Telegram message or a system notification.

For examples, see [notify_en.md](notify_en.md).

## Next Steps

- Read the full configuration guide: [configuration_en.md](configuration_en.md)
- Configure permissions: [permission_en.md](permission_en.md)
- Write Agent Skills: [agent-skills_en.md](agent-skills_en.md)
- Configure MCP tools: [mcp_en.md](mcp_en.md)
- Configure task completion notifications: [notify_en.md](notify_en.md)
- Hooks: [hooks_en.md](hooks_en.md)
- Custom subagents: [quality_en.md](quality_en.md#custom-subagents)
