# Quickstart

Colmena is a coding agent for DeepSeek's models. It works in the terminal and in VS Code, reads your project, edits files and runs commands, and does not call a change done until the project's tests, lint and type checks pass. You can extend it with skills and MCP servers.

## What you need

- Node.js 22 or newer.
- A DeepSeek API key, created at https://platform.deepseek.com/api_keys.

## Install

Install it from npm:

```bash
npm install -g @digita1web/colmena
```

If you prefer to build it from source:

```bash
git clone https://github.com/digita1web/Colmena.git
cd Colmena && npm ci && npm run generate && npm run build
cd packages/cli && npm link
```

To check that it is installed:

```bash
colmena --version
```

In VS Code, the gear on the panel's bar opens the settings: model, permissions, quality, sandbox, connectors and more, with each one's recommended value.

The VS Code extension is on the [Marketplace](https://marketplace.visualstudio.com/items?itemName=digita1web.colmena): in VS Code open Extensions and search for "Colmena". In Cursor, VSCodium and other compatible editors, install it from [Open VSX](https://open-vsx.org/extension/digita1web/colmena). It uses the same settings as the command.

## Set up DeepSeek

Create the file `~/.colmena/settings.json` with your key:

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

Replace `sk-...` with your key. `deepseek-flash` is fast and cheap, and good for everyday work. Colmena uses `deepseek-v4-pro` on its own at the moments when a mistake costs more: to review large changes, to plan a large task and to find the cause of a test that keeps failing. If you want pro for everything, set `"MODEL": "deepseek-v4-pro"`.

The main fields:

| Field | What it is |
| ----- | ---------- |
| `env.MODEL` | The main model, for example `deepseek-flash` or `deepseek-v4-pro` |
| `env.BASE_URL` | The API address, by default `https://api.deepseek.com` |
| `env.API_KEY` | Your DeepSeek key |
| `thinkingEnabled` | Whether the model thinks before answering |
| `reasoningEffort` | How much it thinks: `"low"`, `"high"` or `"max"` |

Want to use Claude, GPT or Gemini? Colmena also works with [OpenRouter](https://openrouter.ai), which gives you many models with a single key. In VS Code, choose OpenRouter on the key screen (or with the "Colmena: Configurar proveedor y modelo" command) and press "Connect with OpenRouter": the browser opens, you sign in and the key arrives on its own. In the terminal, type `colmena --openrouter`. Details in [configuration_en.md](configuration_en.md#other-models-claude-gpt-and-gemini-through-openrouter).

Would you rather nothing left your computer? With Ollama or LM Studio open, type `colmena --local`, or in VS Code use the gear, Model section, "Look for local models". Colmena warns when the model cannot call tools or its context is too small. Details in [configuration_en.md](configuration_en.md#models-on-your-computer-ollama-and-lm-studio).

A project can have its own `.colmena/settings.json` to change the model, the permissions or the MCP servers for that project only. Every option is in [configuration_en.md](configuration_en.md).

## Start

Go to your project folder and type:

```bash
cd path/to/your/project
colmena
```

Colmena opens its interface in the terminal. Type what you need and press `Enter`.

To start with a request already written:

```bash
colmena -p "Summarize this project"
```

To use another model or make it think more just this once, without changing your settings, add `--model` (or `-m`) and `--effort` (`off`, `low`, `high` or `max`). It works with `-x` too, which runs one request without opening the interface:

```bash
colmena -x -p "Review this change" -m deepseek-v4-pro --effort max
```

## First requests

Start with something that only reads the project:

```text
Summarize this repository and explain how to run it.
```

```text
Find the entry points and explain how a request travels through the code.
```

Then try a coding task:

```text
Add a test for the login validation.
```

```text
Run the tests and fix the ones that fail.
```

You can also ask for a plan before it touches anything:

```text
Before editing files, propose a plan to add pagination to the user list.
```

## Basic controls

| Action | Key |
| ------ | --- |
| Send | `Enter` |
| New line | `Shift+Enter` or `Ctrl+J` |
| Interrupt the answer | `Esc` |
| Paste an image | `Ctrl+V` (macOS and Linux) or `Alt+V` (Windows) |
| Quit | `Ctrl+D` twice, or `/exit` |

## Commands

Type `/` in the text box to open the command menu. The interface is in Spanish by default; set `"language": "en"` in your settings for English.

| Command | What it does |
| ------- | ------------ |
| `/new` | Starts a new conversation |
| `/resume` | Picks an earlier conversation to continue |
| `/fork` | Copies the current conversation to try another path |
| `/continue` | Continues the current or the last conversation |
| `/plan` | Turns plan mode on or off; in plan mode the agent plans without editing |
| `/compact` | Summarizes the conversation to free up context |
| `/consumo` | Shows the session's tokens, cache and cost |
| `/contexto` | Shows what takes up the model's context |
| `/ajustes` | Opens the settings in a menu |
| `/model` | Changes the model, thinking mode and effort |
| `/permissions` | Sets the tools' permissions |
| `/init` | Creates an `AGENTS.md` file with the project's instructions |
| `/skills` | Shows the available skills |
| `/mcp` | Shows the MCP servers and their tools, and lets you sign in |
| `/conectores` | Adds official connectors: GitHub, Supabase, Cloudflare and more |
| `/copy` | Copies the last answer to the clipboard |
| `/undo` | Takes the code, the conversation or both back to an earlier point (not what commands changed) |
| `/raw` | Changes the display mode |
| `/privacidad` | Turns privacy mode on or off: your personal data stays on your computer |
| `/exit` | Quits Colmena |

## Project instructions

Inside a project, type:

```text
/init
```

Colmena helps you create `AGENTS.md`, where the project's rules go, for example:

- How to install dependencies and run the tests.
- The code style and what is expected of a change.
- Notes about important folders.
- The checks to run before or after editing.

Colmena uses those instructions every time it works on the project. More in [agents-md_en.md](agents-md_en.md).

## Skills

Skills are reusable workflows: reviewing code, preparing a release, writing documentation or following a framework's steps. To see them:

```text
/skills
```

They also show up in the `/` menu. How to write your own: [agent-skills_en.md](agent-skills_en.md).

## External tools

With MCP, Colmena connects to GitHub, browsers, databases or other services. Once it is set up, `/mcp` shows the connected servers and their tools. The steps are in [mcp_en.md](mcp_en.md).

## Permissions and safety

Colmena can read files, edit code and run commands. You decide what it does without asking, what needs your confirmation and what it may not do.

By default it works without asking for each step, so it can read, write and run commands in one go. If you prefer more care, set strict permissions and it will ask before the riskier things; in VS Code, Ask mode does that from the panel. Details in [permission_en.md](permission_en.md).

Whatever the permissions, Colmena checks every change before handing it over: tests, lint, types, keys written in the code, unsafe commands and vulnerable dependencies. That is explained in [quality_en.md](quality_en.md).

## Hooks

A hook is a command of yours that Colmena runs on its own before or after the agent uses a tool, when you write to it or when it is about to finish: formatting each file it edits, stopping a dangerous command or asking it to run the tests before closing. They go in `hooks` in your `settings.json`, in the same format as Claude Code. Those of a stranger's project wait for your trust. Examples in [hooks_en.md](hooks_en.md).

## Custom subagents

Besides the subagents Colmena ships, you can write your own: a Markdown file in `.colmena/agents/` (or `~/.colmena/agents/`) with a name, a description, its instructions and, if you want, its model. The agent uses them when the description fits the task. They work read-only unless their header says `mode: work`. Details in [quality_en.md](quality_en.md#custom-subagents).

## Subagents that edit

For a job that splits into independent parts, ask the agent to use subagents: each one does its part in parallel, in its own copy of the project, and Colmena merges the changes at the end. A subagent's permission requests reach you with its name. Details in [quality_en.md](quality_en.md#subagents-that-edit-work).

## Privacy mode

If you do not want your personal data to leave your computer, type `/privacidad` or set `"privacy": { "enabled": true }` in your settings. Before each request, Colmena swaps your user name, folder, name, emails and keys for placeholders, and turns them back into the real values on your computer. It works with the API and with a local model. In VS Code you can also set it up from the gear, Privacy section, including hiding your IP address with Tor. Step by step in the [privacy mode guide](privacy-mode-guide_en.md); what it hides and what it cannot, in [privacy_en.md](privacy_en.md#privacy-mode).

## Notifications when it finishes

Colmena can run a script when a task finishes, for example to send you a message on Slack or Telegram or a system notification. Examples in [notify_en.md](notify_en.md).

## Next steps

- The full configuration: [configuration_en.md](configuration_en.md)
- Permissions: [permission_en.md](permission_en.md)
- How Colmena checks its work: [quality_en.md](quality_en.md)
- Writing skills: [agent-skills_en.md](agent-skills_en.md)
- Connecting MCP tools: [mcp_en.md](mcp_en.md)
- Notifications when it finishes: [notify_en.md](notify_en.md)
- Hooks: [hooks_en.md](hooks_en.md)
- Custom subagents: [quality_en.md](quality_en.md#custom-subagents)
