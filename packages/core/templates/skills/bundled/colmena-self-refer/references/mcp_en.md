# Colmena MCP Configuration Guide

Colmena supports MCP (Model Context Protocol), enabling AI assistants to connect with external tools and services such as GitHub, browsers, databases, and more.

## Overview

Once MCP is configured, Colmena can:

- Operate on GitHub repositories (view issues, create PRs, search code, etc.)
- Control browsers (screenshots, clicks, form filling, etc.)
- Access the file system
- Connect to databases and APIs
- ...and any external service compatible with the MCP protocol

MCP tools are named in Colmena using the format `mcp__<service_name>__<tool_name>`, for example `mcp__github__search_code`.

## The quick way: `/conectores`

Type `/conectores` in Colmena for a list of official connectors grouped by topic, and add one with Enter: GitHub (token in `GITHUB_TOKEN`), GitLab, Supabase, Cloudflare Docs, Cloudflare Workers, Cloudflare Observability, Vercel, Sentry, Linear, Notion, Stripe (restricted key in `STRIPE_SECRET_KEY`), Context7, DeepWiki, Hugging Face and Playwright. Each address was checked against the [official MCP Registry](https://registry.modelcontextprotocol.io) and the company's own server. A connector is saved to your personal settings (`~/.colmena/settings.json`, never the project's) and connected; one that needs a sign-in opens the browser. GitHub and Stripe do not let a program register itself to sign in, so they take a token, which never goes into the file. "Search the official MCP Registry" finds any other remote server there; those results are marked unverified, since anyone can publish to the registry.

## Configuring MCP Servers

Edit `~/.colmena/settings.json` and add the `mcpServers` field:

```json
{
  "env": {
    "MODEL": "deepseek-v4-pro",
    "BASE_URL": "https://api.deepseek.com",
    "API_KEY": "sk-..."
  },
  "thinkingEnabled": true,
  "reasoningEffort": "max",
  "mcpServers": {
    "<service_name>": {
      "command": "<executable>",
      "args": ["<arg1>", "<arg2>"],
      "env": {
        "<env_var>": "<value>"
      }
    }
  }
}
```

### Configuration Fields

| Field     | Type     | Required | Description                                                                                                                                                        |
| --------- | -------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `command` | string   | For local servers | Path or command of the MCP server executable (e.g., `npx`, `node`, `python`). When the command is `npx`, Colmena automatically prepends `-y` to the arguments. |
| `args`    | string[] | No       | List of arguments to pass to the command                                                                                                                           |
| `env`     | object   | No       | Environment variables (e.g., API keys) to pass to the MCP server process                                                                                           |
| `url`     | string   | For remote servers | Address of a remote MCP server (Streamable HTTP), e.g. `https://mcp.example.com/mcp` |
| `headers` | object   | No       | Headers for a remote server, such as `Authorization`. Values may use `${VARIABLE}` |

Each server has either `command` (local) or `url` (remote). When the project and user settings name the same server, the project entry decides its kind.

Servers defined in a project's `.colmena/settings.json` do not start until you trust the project; see [trusted projects](permission_en.md#trusted-projects).

## Remote Servers

Many services run their MCP server on the internet: nothing to install, only the address. Colmena connects over Streamable HTTP, the standard's remote transport.

```json
{
  "mcpServers": {
    "deepwiki": { "url": "https://mcp.deepwiki.com/mcp" }
  }
}
```

A key goes in `headers`. To keep it out of `settings.json`, write `${VARIABLE}` and set the key in an environment variable:

```json
{
  "mcpServers": {
    "my-service": {
      "url": "https://mcp.example.com/mcp",
      "headers": { "Authorization": "Bearer ${MY_SERVICE_TOKEN}" }
    }
  }
}
```

Safety rules: the address must be `https://` (`http://` only for `localhost` and `127.0.0.1`); credentials inside the address are refused; a missing header variable stops the connection with its name instead of sending an empty header; only same-origin redirects are followed; connections honor `HTTPS_PROXY`.

### Browser sign-in

Some services ask you to sign in with your account (OAuth) instead of a fixed key. For those, the address alone is enough, with no `headers`. At startup the server shows in `/mcp` as "Needs sign-in"; Colmena never opens a browser on its own. Pick the server in `/mcp` and press Enter on "Sign in": the browser opens the service's page, and once you allow access the server is ready. If no browser opens (over SSH, say), `/mcp` shows the address to open by hand.

The official MCP library handles discovery, client registration, PKCE and token refresh. The browser returns to `http://127.0.0.1:33418/callback` (another port if that one is busy); Colmena accepts only the response to the sign-in it started (it checks `state`) and never shows the service's error text. The token goes to the system keyring when `secret-tool` is available (Linux with libsecret), otherwise to a file in `~/.colmena/mcp-auth/` readable only by your user (0600), and later sessions reuse it. A key in `headers` takes precedence over signing in. In `colmena -x` there is no browser, so such a server stays disconnected until you sign in from `/mcp`. The VS Code extension uses the same sign-in: do it once from the terminal. To sign out, pick the server in `/mcp` and press Enter on "Sign out"; "Remove from my settings" disconnects it and takes it out of `~/.colmena/settings.json`.

### When a connector asks first

MCP tools may declare that they only read (`readOnlyHint`). By default Colmena runs those without asking and asks before any other, since it could create, change or delete something in your account; this holds even when your permissions allow everything. Set it per server with `approval`: `"writes"` (default), `"always"` (every call) or `"never"` (only for servers you trust). `mcp` in `permissions.allow` lets every server through, and in `permissions.deny` blocks them all. In `colmena -x` nobody can answer, so a call that needs permission is refused; use `"approval": "never"` for a trusted server there. `colmena --doctor` shows, per server, where its key comes from, whether a sign-in is saved and when it asks.

## Common MCP Examples

### GitHub MCP

Allows Colmena to directly operate on GitHub repositories (search code, manage issues/PRs, read/write files, etc.):

```json
{
  "mcpServers": {
    "github": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-github"],
      "env": {
        "GITHUB_PERSONAL_ACCESS_TOKEN": "ghp_xxxxxxxxxxxx"
      }
    }
  }
}
```

> Generate a GitHub Personal Access Token at [GitHub Settings > Developer settings > Personal access tokens](https://github.com/settings/tokens).

### Browser Control (Playwright)

Lets Colmena control a browser for screenshots, page interactions, etc.:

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

### File System

Enables Colmena to read and write files within a specified directory:

```json
{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/path/to/allowed/dir"]
    }
  }
}
```

### Custom Python MCP

```json
{
  "mcpServers": {
    "my-tool": {
      "command": "python",
      "args": ["-m", "my_mcp_server"],
      "env": {
        "API_KEY": "xxx"
      }
    }
  }
}
```

## Full Configuration Example

Below is a complete `~/.colmena/settings.json` with both GitHub and Playwright MCP servers configured:

```json
{
  "env": {
    "MODEL": "deepseek-v4-pro",
    "BASE_URL": "https://api.deepseek.com",
    "API_KEY": "sk-xxxxxxxxxxxx"
  },
  "thinkingEnabled": true,
  "reasoningEffort": "max",
  "mcpServers": {
    "github": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-github"],
      "env": {
        "GITHUB_PERSONAL_ACCESS_TOKEN": "ghp_xxxxxxxxxxxx"
      }
    },
    "playwright": {
      "command": "npx",
      "args": ["@playwright/mcp@latest"]
    }
  }
}
```

## Using MCP

After configuration, start `colmena` and type `/mcp` in the chat to view the status of all configured MCP servers and the list of tools each server provides.

Simply use the MCP tool name in your conversation to invoke it, for example:

```
Help me search for issues in the Colmena repository on GitHub
```

The AI will automatically invoke the `mcp__github__search_issues` tool to complete the action.

### The tool library

Connector tools are not in the tool list Colmena sends the model with every request: they are in a library. A message in the conversation tells the model which connectors are connected; the model finds a tool with `ToolSearch` and runs it with `CallTool`. The list stays the same for the whole conversation, so DeepSeek does not bill the whole conversation again when a connector connects, disconnects or changes its tools: in a long conversation, that request cost about 30 times more. Codex does the same with an OpenAI API feature.

Nothing changes for you: a tool used through the library asks for the same permissions, runs the same hooks and shows under its real name. `CallTool` only runs connector tools, never Colmena's own.

## Tool Naming Convention

An MCP tool name consists of three parts: `mcp__<service_name>__<tool_name>`

| Service    | Tool Name               | Full Invocation Name                        |
| ---------- | ----------------------- | ------------------------------------------- |
| github     | search_code             | `mcp__github__search_code`                  |
| github     | create_pull_request     | `mcp__github__create_pull_request`          |
| playwright | browser_navigate        | `mcp__playwright__browser_navigate`         |
| playwright | browser_take_screenshot | `mcp__playwright__browser_take_screenshot`  |

You can view the list of tools provided by each server using `/mcp`.

## Troubleshooting

### Startup Failure

If an MCP server fails to start, check:

1. Whether `command` is installed (e.g., `npx` requires Node.js)
2. Whether environment variables in `env` are correct (e.g., `GITHUB_PERSONAL_ACCESS_TOKEN`)
3. Whether the terminal running `colmena` has network access

### Tools Not Showing Up

1. Verify that the `mcpServers` field in `settings.json` is correctly formatted
2. After starting colmena, use `/mcp` to check server status
3. If the server status shows an error, debug based on the error message

### Windows Users

On Windows, Colmena automatically adds shell support for `.cmd` commands. If your MCP command is a batch script, ensure the filename ends with `.cmd`.

## Writing Your Own MCP Server

MCP servers follow the [Model Context Protocol](https://modelcontextprotocol.io/) specification and communicate using JSON‑RPC 2.0. You can write an MCP server in any language as long as it implements the following methods:

1. `initialize` — Handshake and protocol negotiation
2. `tools/list` — Return the list of available tools
3. `tools/call` — Execute a tool call

For more information, see the [official MCP documentation](https://modelcontextprotocol.io/).