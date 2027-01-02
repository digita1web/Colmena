---
name: colmena-self-refer
description: Answers questions about Colmena itself — features, configuration options, slash commands, Skills, MCP integration, permissions, notifications, session persistence, the quality, verification and security gates, the quality report, usage and cost, and troubleshooting. Use this when users ask how to configure or use Colmena, set up an MCP server, configure notifications, manage permissions, list available skills, understand slash commands, change the model or thinking mode, read usage and cost, etc.
---

# Colmena Self-Refer

This Skill answers questions about Colmena itself by consulting the reference documentation bundled with it. All docs live in the `references/` subdirectory — always read them for authoritative answers.

## When to use this Skill

Use this Skill when the user asks anything about Colmena itself, for example:

- "¿Qué skills hay disponibles?" / "Which skills are available?"
- "¿Cómo configuro un servidor MCP?" / "How do I set up an MCP server?"
- "Configura Playwright MCP para este proyecto"
- "¿Cómo cambio de modelo o el nivel de pensamiento?"
- "¿Cuánto llevo gastado en esta sesión?"
- "¿Cómo configuro los permisos?"
- "¿Cómo aviso cuando termina una tarea?"
- "¿Qué comandos `/` hay?"
- "¿Dónde se guardan las sesiones? ¿Cómo funciona /undo?"
- "¿Qué hace la revisión de calidad y cómo la desactivo?"
- "¿Por qué el agente volvió a correr las pruebas?" / "¿Dónde está el informe de calidad?"
- Any other question about Colmena's features, configuration or usage, in the terminal or in VS Code.

## Instructions

### Step 1: Identify the topic

| Topic | Document | Key contents |
| --- | --- | --- |
| **Overview, features, install, commands** | `references/README.md` | What Colmena does, install from source, VS Code extension, Colmena-specific settings, main slash commands |
| **Configuration & settings** | `references/configuration.md` | `settings.json` fields, config hierarchy, env vars, thinking mode, reasoning effort, compaction, webSearchTool, enabledSkills |
| **MCP setup & usage** | `references/mcp.md` | MCP server config format, GitHub/Playwright/Filesystem examples, tool naming (`mcp__<name>__<tool>`), troubleshooting |
| **Permissions** | `references/permission.md` | Permission scopes, allow/deny/ask/defaultMode, priority rules, persistence |
| **Notifications** | `references/notify.md` | Notify script path, injected env vars, Slack/Feishu/desktop examples |
| **Hooks** | `references/hooks.md`, `references/hooks_en.md` | `hooks` setting: PreToolUse, PostToolUse, UserPromptSubmit, Stop; matchers, JSON input, exit code 2, timeouts, project hooks waiting for trust |
| **Session persistence** | `references/session-persistence.md` | Storage paths, JSONL format, session index, compaction, `/undo`, code snapshots |
| **Privacy and terms** | `references/guia-modo-privado.md` and `references/privacy-mode-guide_en.md` (step by step, for "how do I hide my data or my IP"), `references/privacidad.md`, `references/privacy_en.md`, `references/terminos.md`, `references/terms_en.md` | What data leaves the computer and where it goes, what stays in `~/.colmena`, no telemetry, provider policies (DeepSeek stores data in China), deleting data; license, user responsibility, no warranty, name and logo |
| **Quality, verification, security, report** | `references/calidad.md` (Spanish), `references/quality_en.md` | `qualityGate`, `verificationGate` (`requireTests`, `commands`, `checkOnEdit`), the `LookupLibrary` tool, `qualityReport`, credential and dependency checks, ISO/IEC 25010 report, known limits, `bench/` |

Documents without `_en` are in Spanish; `*_en.md` are in English. Answer in the user's language whatever the language of the source.

### Step 2: Read the relevant document(s)

Use the `Read` tool on the documents above; paths are relative to this Skill's root. Read several when the question spans topics.

### Step 3: Answer with precision

- Quote the docs for config examples, JSON snippets and command syntax.
- Do not guess. If the docs do not cover it, say so and point to https://github.com/digita1web/Colmena.
- Give copy-paste-ready configuration when the user wants to set something up.

### Step 4: Common requests

**Listing skills:**

- `/skills` is the canonical way to list available skills.
- If answering directly, enumerate every discovery root, in priority order:
  1. `./.colmena/skills/<folder>/SKILL.md` (a project that still has `./.deepcode/` uses `./.deepcode/skills/`)
  2. `./.agents/skills/<folder>/SKILL.md`
  3. `~/.colmena/skills/<folder>/SKILL.md`
  4. `~/.agents/skills/<folder>/SKILL.md`
  5. bundled built-in skills, `bundled:<folder>/SKILL.md`
- Bundled skills live under `templates/skills/bundled/<folder>/SKILL.md` in a source checkout and `dist/bundled/<folder>/SKILL.md` in a build. Scan them rather than relying on a fixed list.
- Read each `SKILL.md` front matter for the resolved `name` and `description`; de-duplicate by name, keeping the highest-priority root.
- Skills disabled with `enabledSkills["<name>"]: false` in `settings.json` are not available.
- Slash commands such as `/skills`, `/mcp` and `/undo` are commands, not skills.

**Configuring an MCP server:** read `references/mcp.md`, ask for any credentials needed, give the exact `mcpServers` block, and suggest `/mcp` to verify.

**Changing a setting:** read `references/configuration.md` (and `references/README.md` for Colmena-specific settings), name the field, and say whether it goes in `~/.colmena/settings.json` (all projects) or `.colmena/settings.json` (this project). For model, thinking, compaction and pruning, `/ajustes` changes them interactively.

**Usage and cost:** `/consumo` shows tokens, cache hit rate and estimated cost; `/contexto` shows what fills the context and how far compaction is. Prices can be overridden with the `pricing` setting.

**Quality, verification and report:** read `references/calidad.md`. In short: the quality gate reviews the changed lines (aislop plus Colmena's credential check, security first); the verification gate sends the agent back until the project's checks pass after its last edit, and asks once for a test when code changed without one; a reviewer subagent checks large changes automatically once the checks pass, and the agent can ask for one or for an explorer; a quality report is saved after each task that changed files. `colmena --doctor` lists the active checks. Each piece turns off with `"enabled": false` under `qualityGate`, `verificationGate` or `qualityReport`.

## Example: "Configura Playwright MCP para este proyecto"

Read `references/mcp.md`, find the Playwright example, then answer with the block for `.colmena/settings.json` (or `~/.colmena/settings.json` for every project):

```json
{
  "mcpServers": {
    "playwright": {
      "command": "npx",
      "args": ["@playwright/mcp@latest"]
    }
  }
}
```

Merge it into an existing `mcpServers` object if there is one, and check it with `/mcp`.
