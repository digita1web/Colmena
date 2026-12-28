# MCP in Colmena

Colmena supports MCP (Model Context Protocol), the standard that connects an agent with outside tools and services: GitHub, browsers, databases and more.

## What you can do

With MCP set up, Colmena can:

- Work with GitHub repositories: look at issues, open pull requests, search code.
- Drive a browser: take screenshots, click, fill in forms.
- Read and write on the file system.
- Connect to databases and APIs.
- Use any other service that speaks the MCP protocol.

Inside Colmena, an MCP tool is named `mcp__<service>__<tool>`, for example `mcp__github__search_code`.

## The quick way: `/conectores`

Type `/conectores` inside Colmena to see a list of official connectors, grouped by topic, and add them with Enter. Each address was checked against the [official MCP registry](https://registry.modelcontextprotocol.io) and against each company's server.

| Connector | What for | How it signs in |
| --------- | -------- | --------------- |
| GitHub | Repos, issues, pull requests and Actions | Personal token in `GITHUB_TOKEN` |
| GitLab | Repos and merge requests | You sign in in the browser |
| Supabase | Database, migrations and logs | You sign in in the browser |
| Cloudflare Docs | Cloudflare documentation | No account |
| Cloudflare Workers | Workers, KV, R2 and D1 | You sign in in the browser |
| Cloudflare Observability | Logs and metrics of your Workers | You sign in in the browser |
| Vercel | Deployments and logs | You sign in in the browser |
| Sentry | Production errors | You sign in in the browser |
| Linear | Tasks and issues | You sign in in the browser |
| Notion | Pages and databases | You sign in in the browser |
| Stripe | Payments | Restricted key in `STRIPE_SECRET_KEY` |
| Context7 | Up-to-date library documentation | No account |
| DeepWiki | Questions about public repos | No account |
| Hugging Face | Models and datasets | No account |
| Playwright | Drive a browser (local) | No account |

When you pick one, Colmena adds it to your user settings (`~/.colmena/settings.json`, never to the project's, which can end up in a repository) and connects it. If it needs a sign-in, the browser opens. GitHub and Stripe do not let a program register itself to sign in, so they ask for a token: Colmena tells you where to create it and which variable to put it in, and the token is never written to the file.

The last option, "Search the official MCP registry", finds any other remote server in the registry. Those results are marked as unverified: the registry is public and anyone can publish to it, so only add servers from companies you trust.

## Setting up an MCP server

Add the `mcpServers` field to `~/.colmena/settings.json`:

```json
{
  "env": {
    "MODEL": "deepseek-flash",
    "BASE_URL": "https://api.deepseek.com",
    "API_KEY": "sk-..."
  },
  "mcpServers": {
    "<service>": {
      "command": "<program>",
      "args": ["<arg1>", "<arg2>"],
      "env": {
        "<variable>": "<value>"
      }
    }
  }
}
```

### Fields

| Field | Type | Required | What it is |
| ----- | ---- | -------- | ---------- |
| `command` | string | For local servers | The MCP server program, for example `npx`, `node` or `python`. With `npx`, Colmena adds `-y` to the arguments |
| `args` | list of strings | No | The program's arguments |
| `env` | object | No | Environment variables for the server, such as its API keys |
| `url` | string | For remote servers | The address of a remote MCP server (Streamable HTTP), for example `https://mcp.example.com/mcp` |
| `headers` | object | No | Headers for a remote server, such as `Authorization`. Values can use `${VARIABLE}` |

Each server has `command` (local) or `url` (remote). If the project and user settings name the same server, the project's decides which kind it is.

Servers defined in a project's `.colmena/settings.json` do not start until you trust the project; see [trusted projects](permission_en.md#trusted-projects).

## Remote servers

Many services offer their MCP server on the internet: there is nothing to install, just put in its address. Colmena connects over Streamable HTTP, the standard's remote transport.

```json
{
  "mcpServers": {
    "deepwiki": { "url": "https://mcp.deepwiki.com/mcp" }
  }
}
```

If the service needs a key, it goes in `headers`. To keep it out of `settings.json`, use `${VARIABLE}` and put the key in an environment variable:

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

```bash
export MY_SERVICE_TOKEN=...
colmena
```

Safety rules:

- The address must be `https://`. `http://` is only accepted for `localhost` and `127.0.0.1`, to test a server on your computer.
- Credentials are not accepted inside the address (`https://user:password@...`); they go in `headers`.
- If a variable used in `headers` is missing, Colmena does not connect and tells you which one, instead of sending the header empty.
- Colmena only follows redirects to the same server, so the headers do not travel to another site.
- Connections go through `HTTPS_PROXY` if you set it.

### Signing in with the browser

Some services do not use a fixed key: they ask you to sign in with your account (OAuth). For those the address is enough, without `headers`:

```json
{
  "mcpServers": {
    "my-service": { "url": "https://mcp.example.com/mcp" }
  }
}
```

When you open Colmena, the server shows up in `/mcp` as "Sign-in required". Colmena never opens the browser on its own: go to `/mcp`, pick the server and press Enter on "Sign in". The browser opens on the service's page; once you authorize access, go back to the terminal and the server is ready. If the browser does not open (for example over SSH), `/mcp` shows the address so you can open it yourself.

How it works inside:

- Colmena uses the official MCP library, which handles discovering the authorization server, registering Colmena as a client, the PKCE exchange and renewing the token when it expires.
- The browser returns to a local address (`http://127.0.0.1:33418/callback`, or another port if that one is taken). Colmena only accepts the response to the sign-in it asked for (it checks the `state` parameter) and never shows the error text the service sends.
- The token is stored in the system keyring when `secret-tool` is available (Linux with libsecret). Otherwise it goes to `~/.colmena/mcp-auth/`, in a file only your user can read (permissions 0600). Later sessions reuse it without opening the browser.
- If the server has a key in `headers`, that key is used and there is no sign-in.
- In `colmena -x` mode there is no browser: a server that needs a sign-in stays disconnected until you sign in from `/mcp`.
- The VS Code extension uses the same sign-in: do it once from the terminal with `colmena` and `/mcp`.

To sign out of a server, go to `/mcp`, pick the server and press Enter on "Sign out": Colmena deletes the token and the server goes back to "Sign-in required". On the same screen, "Remove from my settings" disconnects it and takes it out of `~/.colmena/settings.json`.

### When a connector asks

MCP server tools can declare that they only read (`readOnlyHint`). By default, Colmena uses read-only tools without asking and asks you before any other, because it could create, change or delete something in your account. That holds even if your permissions are set to "allow everything", and it is tuned per server with `approval`:

| `approval` | What it does |
| ---------- | ------------ |
| `"writes"` (default) | Asks before tools that do not declare themselves read-only |
| `"always"` | Asks before every call |
| `"never"` | Never asks; use it only with servers you trust |

```json
{
  "mcpServers": {
    "deepwiki": { "url": "https://mcp.deepwiki.com/mcp", "approval": "never" }
  }
}
```

If you put `mcp` in `permissions.allow`, no server asks; if you put it in `permissions.deny`, all of them are blocked. In `colmena -x` mode there is nobody to ask, so a tool that needs permission is refused: for a trusted server in that mode, use `"approval": "never"`. `colmena --doctor` shows, for each server, where its key comes from, whether it has a saved session and when it asks.

## Examples

### GitHub

To have Colmena work directly with your repositories (search code, handle issues and pull requests, read and write files):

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

> Create the token in [GitHub, Settings, Developer settings, Personal access tokens](https://github.com/settings/tokens). Give it only the permissions you need.

### Browser (Playwright)

To have Colmena drive a browser, take screenshots and interact with pages:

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

### File system

To have Colmena read and write inside a folder you choose:

```json
{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/path/to/the/allowed/folder"]
    }
  }
}
```

### Your own server in Python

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

## Full example

A `~/.colmena/settings.json` with the GitHub and Playwright servers:

```json
{
  "env": {
    "MODEL": "deepseek-flash",
    "BASE_URL": "https://api.deepseek.com",
    "API_KEY": "sk-xxxxxxxxxxxx"
  },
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

Once it is set up, open `colmena` and type `/mcp` to see each server's state and the tools it offers.

In the conversation, just ask for what you want:

```
Find the open issues in the Colmena repository on GitHub
```

The agent looks up the right tool in the tool library, in this case `mcp__github__search_issues`, and uses it.

### The tool library

Connector tools are not in the tool list Colmena sends the model with each request; they are in a library. A notice inside the conversation tells the model which connectors are connected; the model finds the tool with `ToolSearch` and runs it with `CallTool`. That way the list stays the same for the whole conversation, and DeepSeek does not bill the whole conversation again when a connector connects, disconnects or changes its tools: in a long conversation, that request used to cost about 30 times more. Codex does the same with an OpenAI API feature.

Nothing changes for you: a tool used through the library asks for the same permissions (see [When a connector asks](#when-a-connector-asks)), runs the same hooks and shows up under its real name. `CallTool` can only reach connector tools, never Colmena's own.

## Tool names

An MCP tool name has three parts: `mcp__<service>__<tool>`.

| Service | Tool | Full name |
| ------- | ---- | --------- |
| github | search_code | `mcp__github__search_code` |
| github | create_pull_request | `mcp__github__create_pull_request` |
| playwright | browser_navigate | `mcp__playwright__browser_navigate` |
| playwright | browser_take_screenshot | `mcp__playwright__browser_take_screenshot` |

`/mcp` lists each server's tools.

## Troubleshooting

### The server does not start

Check:

1. That the program in `command` is installed (`npx` needs Node.js).
2. That the variables in `env` are right, for example `GITHUB_PERSONAL_ACCESS_TOKEN`.
3. That the terminal where `colmena` runs has internet access.

### The tools do not show up

1. Check that the `mcpServers` field in `settings.json` is written correctly.
2. Open colmena and look at the server's state with `/mcp`.
3. If the server shows an error, go by that message.

### On Windows

On Windows, Colmena runs `.cmd` commands through the shell. If your MCP server is a batch script, the file must end in `.cmd`.

## Writing your own MCP server

An MCP server follows the [Model Context Protocol](https://modelcontextprotocol.io/) specification and talks JSON-RPC 2.0. It can be written in any language, as long as it answers these methods:

1. `initialize`: the handshake and protocol negotiation.
2. `tools/list`: the list of tools.
3. `tools/call`: run a tool.

More in the [official MCP documentation](https://modelcontextprotocol.io/).
