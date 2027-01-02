# Colmena Configuration

In VS Code, most of this page can also be changed from the panel's settings (the gear): each change is saved right away to your user settings, each setting says what its recommended value is and what it turns on, and options that lower a protection show a warning.

## Order of priority

Settings apply in this order; each layer overrides the ones before it:

| Layer | Where it comes from | What it is |
| ----- | ------------------- | ---------- |
| 1 | Defaults | What Colmena ships with |
| 2 | User settings | Your global settings |
| 3 | Project settings | The settings of one project |
| 4 | Environment variables | The system's or the terminal session's |

## The `settings.json` file

Settings live in a `settings.json` file, which can be in two places:

| File | Where it is | Scope |
| ---- | ----------- | ----- |
| User settings | `~/.colmena/settings.json` | All your Colmena sessions |
| Project settings | `<project root>/.colmena/settings.json` | Only when you work in that project. It overrides the user settings |

### `settings.json` fields

These are all the top-level fields, followed by the ones that go inside `env`:

| Field | Type | What it does |
| ----- | ---- | ------------ |
| `env` | object | Environment variables (see the next table) |
| `contextWindow` | number or string | Size of the context window, in tokens or as `128K` or `1M` |
| `autoCompactWindow` | number or string | When the conversation compacts on its own; by default at 80% of the window, capped at 80% of `256K` |
| `retainRatio` | number | How much recent conversation is kept when compacting, as a fraction of the model's window (default `0.16`, 16%) |
| `retainTokens` | number | The same, in tokens; it cannot be used together with `retainRatio` |
| `model` | string | The model; it wins over `env.MODEL` |
| `thinkingEnabled` | boolean | Whether the model thinks before answering (on by default for DeepSeek V4 models) |
| `reasoningEffort` | string | How much it thinks: `"low"`, `"high"` or `"max"` (default `"max"`) |
| `experimental` | object | Experimental features, such as reasoning summaries (see below) |
| `multimodal` | string | Whether the model gets images: `"default"`, `"on"` or `"off"` (default `"default"`) |
| `filesApiEnabled` | boolean | Sends images through DeepSeek's Files API (default `false`) |
| `filesApiTimeoutMs` | number | Maximum time per image in the Files API; default `60000` ms, at most `600000` |
| `fileExpiresAfterSeconds` | number | How long an uploaded file lasts; default `604800` seconds |
| `fileRefreshMarginSeconds` | number | Renews stored identifiers when they have less than this left; default `3600` seconds |
| `fileQuotaCleanupBatch` | number | How many old Colmena files are deleted if the quota fills up; default `100` |
| `maxRequestFilesBytes` | number | Limit of image bytes per request; default `134217728` (128 MiB) |
| `debugLogEnabled` | boolean | Debug log (default `false`) |
| `telemetryEnabled` | boolean | No effect: Colmena sends no usage reports. Accepted so that old files stay valid |
| `notify` | string | Full path of a script that tells you when a task's status changes (for example a Slack message) |
| `hooks` | object | Commands of yours that run on their own before or after a tool, when you send a message or when it finishes; a project's wait for your trust (see [hooks_en.md](./hooks_en.md)) |
| `webSearchTool` | string | Full path of your own web search script |
| `deepseekSearchApiEnabled` | boolean | Uses DeepSeek's official web search (default `true`) |
| `mcpServers` | object | MCP servers, local (`command`) or remote (`url` and `headers`), with `approval` to decide when they ask; the key is the service name and the value its settings (see [mcp_en.md](./mcp_en.md)) |
| `temperature` | number | Model temperature, from `0` to `2` |
| `permissions` | object | Permission policy and extra working folders with `addWorkingDirs` (see [permission_en.md](./permission_en.md)) |
| `enabledSkills` | object | Which skills are active, by name |
| `statusline` | object | Status line plugins (see [statusline_en.md](./statusline_en.md)) |
| `history` | object | Whether the history of what you type is saved and how big it can get |
| `language` | string | Interface language: `"es"` (default) or `"en"`; also with `COLMENA_LANGUAGE` |
| `toolOutputPruning` | boolean | Removes old tool outputs from requests to the model, without spending another call (default `true`) |
| `pricing` | object | Prices per model (USD per million tokens) that replace the DeepSeek prices Colmena ships with |
| `qualityGate` | object | Static and security review of the lines the agent changed, at the end of each turn (see [quality_en.md](./quality_en.md)) |
| `verificationGate` | object | Requires the project's checks to pass after the agent edits code, and with `checkOnEdit` checks the types of each TypeScript file right after it is edited (see [quality_en.md](./quality_en.md)) |
| `sandbox` | object | Sandbox for the agent's commands on Linux and macOS: `enabled` (default `true`), `allowWrite` and `allowRead` to add folders or files, and `allowLocalhost` (macOS, default `false`) to let commands without the network reach `localhost`; user settings only (see [permission_en.md](./permission_en.md#command-sandbox)) |
| `privacy` | object | Privacy mode: `enabled` (default `false`) swaps your personal data for placeholders before a request leaves your computer, `terms` adds names to hide, and `proxy` (from your personal settings only) sends everything through a SOCKS5 proxy such as Tor or an HTTP one, to hide your IP address. A project may turn it on but not off; `COLMENA_PRIVACY=1` turns it on too (see [privacy_en.md](./privacy_en.md#privacy-mode)) |
| `qualityReport` | object | Saves a quality report when each task that changed files ends (see [quality_en.md](./quality_en.md)) |
| `subagents` | object | Subagents to review, plan, debug or explore, read-only, and to edit (`work`, since 0.9.8): `enabled`, `reviewModel`, `planModel`, `debugModel`, `exploreModel`, `autoReview` (`enabled`, `minFiles`, `minLines`) to review large changes on their own, `autoDebug` for a check that keeps failing and `autoPlan` to ask for a plan before a large task (off by default). Custom subagents do not go here: they are files in `.colmena/agents/` (see [quality_en.md](./quality_en.md#custom-subagents)) |

#### `env` fields

| Field | Type | What it does |
| ----- | ---- | ------------ |
| `MODEL` | string | The model, for example `"deepseek-flash"` or `"deepseek-v4-pro"` |
| `BASE_URL` | string | The API address, for example `"https://api.deepseek.com"` |
| `API_KEY` | string | The API key |
| `TEMPERATURE` | string | Temperature, from `"0"` to `"2"` |
| `THINKING_ENABLED` | string | Turns thinking mode on |
| `REASONING_EFFORT` | string | How much the model thinks |
| `MULTIMODAL` | string | Whether the model gets images: `"default"`, `"on"` or `"off"` |
| `DEBUG_LOG_ENABLED` | string | Debug log |
| `TELEMETRY_ENABLED` | string | No effect (see `telemetryEnabled`) |
| `<any other KEY>` | string | An environment variable of your own |

#### Context window

`contextWindow` and `autoCompactWindow` go at the top level of `settings.json`. A number has to be a positive integer and counts exact tokens. A string takes the suffix `K` or `M`, upper or lower case, with `1K = 1024` and `1M = 1024²`:

```json
{
  "contextWindow": "1M",
  "autoCompactWindow": "512K"
}
```

The default window is `256K` for most models, `200K` for Claude and `1M` for DeepSeek V4. If you do not say when to compact, Colmena does it at 80% of the window, but never past 80% of `256K` (209,715 tokens). So with a `1M` window it compacts at the same size as with a `256K` one, because a very long context makes every request more expensive and the model reasons worse over it. If you want to compact later, set `autoCompactWindow`. Invalid values are ignored, and a threshold larger than the window is cut down to the window size.

#### What is kept when compacting

`retainRatio` and `retainTokens` go at the top level of `settings.json`, and each file uses only one of them. What the project says overrides what the user says; if the project says nothing, the user's applies. If nobody sets it, `retainRatio` is `0.16`. There is one exception: with a window larger than `256K` and no `autoCompactWindow`, the default is `retainTokens: 36700`, the same that a `256K` window keeps. Otherwise 16% of a `1M` window (about 157K tokens) would sit just under the threshold and the conversation would compact every few turns.

`retainRatio` is a number greater than 0 and up to 1. It is computed over the window minus the space reserved for the answer, multiplied by the fraction and rounded down. `retainTokens` is an integer greater than or equal to 0; with `0` nothing extra is kept. It does not accept strings like `"32K"`.

What is kept has to stay under the compaction threshold. If the settings do not meet that, Colmena gives an error instead of shrinking it on its own. With a low threshold you may need a smaller value:

```json
{
  "autoCompactWindow": "180K",
  "retainTokens": 32768
}
```

This applies to automatic compaction. A tool call and its result are never separated, so what is kept can go slightly over the limit. Manual compaction and recovery when the context overflows keep nothing extra.

#### `thinkingEnabled`: thinking mode

Turns DeepSeek's thinking mode on (`true`) or off (`false`).

- On `deepseek-flash`, `deepseek-v4-pro`, `deepseek-v4-flash` and `deepseek-v4-flash-vision-exp` it comes on.
- On other models it comes off.

#### `reasoningEffort`: how much it thinks

With thinking mode on, it controls how much the model reasons:

| Value | What it does |
| ----- | ------------ |
| `max` | The deepest reasoning (default) |
| `high` | Reasons quite a bit, with fewer tokens |
| `low` | Reasons less and spends fewer tokens |

#### Other models: Claude, GPT and Gemini through OpenRouter

Colmena is built for DeepSeek, but it speaks the OpenAI format, so it can work with other models. The simplest way is [OpenRouter](https://openrouter.ai): with a single key you reach Claude, GPT, Gemini, DeepSeek and many more, and each subagent can use a different model.

The easy way to connect needs no key copying. In VS Code, the key screen lets you choose OpenRouter; with "Connect with OpenRouter" the browser opens, you sign in, authorize Colmena and the key arrives on its own. Then you pick the model from a searchable list. To change later, open the settings with the gear on the panel's bar and click "Change provider or key", or use the "Colmena: Configurar proveedor y modelo" command (Ctrl+Shift+P), and the panel's model picker shows OpenRouter's models. In the terminal, `colmena --openrouter` does the same and sets `anthropic/claude-sonnet-4.5`; `colmena --openrouter openai/gpt-5` picks another one. On OpenRouter's page you can give that key a spending limit and delete it whenever you want. The connection uses PKCE and a verification code, as OpenRouter recommends, and the key is saved only in your user settings, never in a project's.

You can also create the key yourself on OpenRouter and put it in your user settings:

```json
{
  "env": {
    "BASE_URL": "https://openrouter.ai/api/v1",
    "API_KEY": "sk-or-...",
    "MODEL": "anthropic/claude-sonnet-4.5"
  },
  "subagents": {
    "reviewModel": "openai/gpt-5",
    "exploreModel": "google/gemini-2.5-flash"
  }
}
```

Model names start with the company's, as they appear on [openrouter.ai/models](https://openrouter.ai/models). In the example, Claude does the main work, GPT reviews the changes and Gemini explores the code. All of them use the same key; a subagent without its own model uses the main one.

Colmena adapts on its own when `BASE_URL` is OpenRouter. Thinking mode comes off for models that are not DeepSeek's; if you turn it on with `"thinkingEnabled": true`, Colmena asks OpenRouter for it with OpenRouter's own parameter and `reasoningEffort` still says how much it thinks. Claude's and Gemini's signed reasoning is kept and sent back at each step, as those models require when they use tools. `/consumo` shows the cost OpenRouter charges for each request, without needing `pricing`.

Some things are still DeepSeek only: DeepSeek's web search and its Files API for images only work with `BASE_URL` set to `https://api.deepseek.com`. With another model, `WebSearch` needs a script of your own in `webSearchTool`. To send images to a model that understands them, such as Claude or Gemini, set `"multimodal": "on"`. The default context window is `200K` for Claude and `256K` for the rest; if your model has less, say so in `contextWindow`.

You can also point `BASE_URL` straight at OpenAI (`https://api.openai.com/v1`) or Gemini (`https://generativelanguage.googleapis.com/v1beta/openai/`), with each one's key. In that case Colmena does not send them DeepSeek's fields, which those services reject, and `reasoningEffort` is translated to `low` or `high`. Those services do not report the cost, so `/consumo` only computes it if you put their prices in `pricing`.

For now every subagent shares the address and the key. With OpenRouter that does not limit the choice of models; a different provider per subagent is planned for a future version.

#### Models on your computer: Ollama and LM Studio

With a model that runs on your own computer, nothing leaves it and you pay nothing per request. In the terminal, with Ollama or LM Studio open, type:

```bash
colmena --local
```

Colmena looks for them (Ollama on port 11434, LM Studio on 1234), picks a model that can call tools, loads it to see the context it works with and saves the connection in your personal settings. `colmena --local qwen2.5-coder:7b` picks a particular one. In VS Code, the same from the gear, Model section, "Look for local models". It ends up like this:

```json
{
  "env": { "BASE_URL": "http://127.0.0.1:11434/v1", "API_KEY": "local", "MODEL": "qwen2.5-coder:7b" },
  "thinkingEnabled": false,
  "contextWindow": 32768
}
```

Two things decide whether a local model works as an agent, and Colmena warns about both:

- That it can call tools. Without them it can chat, but not read, edit or run commands.
- The context it is loaded with. Colmena's instructions and tools take about 10,000 tokens, and Ollama loads models with 4096 by default: it would cut the start of every request without a word. Give it at least 16,384 with `OLLAMA_CONTEXT_LENGTH=32768 ollama serve` (or with `sudo systemctl edit ollama` and `Environment=OLLAMA_CONTEXT_LENGTH=32768` when it runs as a service). In LM Studio, raise the "Context Length" when loading the model.

Coding models from about 7B (for example `qwen2.5-coder:7b`) work as an agent; smaller ones tend to answer with nothing under instructions this long. Without a graphics card, a 7B model can take several minutes per answer. Requests to your computer go straight there, even with a proxy or privacy mode's Tor turned on. `colmena --doctor` also tests the connection to the local model.

#### `experimental`: experimental features

With `/experimental`, choose **Reasoning summary** and then `on` or `off`.

You can also edit `settings.json`. This turns the summaries on:

```json
{
  "experimental": {
    "reasoningSummary": "on",
    "reasoningSummaryModel": "deepseek-flash"
  }
}
```

| Field | Type | Default | What it does |
| ----- | ---- | ------- | ------------ |
| `reasoningSummary` | string | `"off"` | Turns summaries on or off with `"on"` or `"off"` |
| `reasoningSummaryModel` | string | `"deepseek-flash"` | The model that writes the summaries |

When it is on, if the model returns at least 400 characters of reasoning with no answer text and the session already has a title, an extra request condenses the reasoning into one or two sentences. The terminal shows that summary when the answer comes back empty. The summary is only shown; it does not go back to the model as part of the conversation.

Summary requests always go without thinking mode, whatever the conversation's settings. If the summary fails, takes too long or comes back empty, the conversation goes on as before.

#### `multimodal`: images

Says whether the model accepts images:

| Value | What it does |
| ----- | ------------ |
| `default` | Decides from the list of known models (default) |
| `on` | The model always gets images directly, as `image_url` |
| `off` | The model never gets images |

It helps when your model is not on the list or when what it can really do does not match what Colmena assumes.

#### DeepSeek Files API

When `BASE_URL` is `https://api.deepseek.com`, `filesApiEnabled` uploads images to `https://api.deepseek.com/files` and sends only their `file_id` in the chat. With other API addresses it is not used. If an upload or an identifier renewal fails, the request fails; when you turn it off, images go back to being sent as before.

```json
{
  "filesApiEnabled": true,
  "filesApiTimeoutMs": 60000,
  "fileExpiresAfterSeconds": 604800,
  "fileRefreshMarginSeconds": 3600,
  "fileQuotaCleanupBatch": 100,
  "maxRequestFilesBytes": 134217728
}
```

Each file can be up to 64 MiB, and the upload time cannot go past the 10 minutes DeepSeek allows. Identifiers are stored in `~/.colmena/files-api-cache.json`, without the API key. If DeepSeek says the space is full, Colmena deletes only the oldest files it uploaded itself and tries once more.

#### `notify`: status notifications

Set the full path of a script. When a session finishes, fails, waits for you to type something or waits for your permission, Colmena runs the script to tell you, for example with a Slack message. If the session goes on, it tells you again when it stops or finishes.

The script gets these environment variables:

| Variable | What it holds |
|----------|---------------|
| `DURATION` | Seconds from the start of this run until it stopped or finished; it goes back to zero when the session continues |
| `STATUS` | The state: `completed`, `failed`, `waiting_for_user` (waiting for you to type) or `ask_permission` (waiting for your permission) |
| `FAIL_REASON` | Why it failed (only when it failed) |
| `BODY` | The text of the agent's last reply |
| `TITLE` | The session title (the same as in the session list) |
| `SESSION_ID` | The session identifier |

```json
{
  "notify": "/path/to/notify-script.sh"
}
```

> There are full examples (Slack, Telegram, Discord, the terminal and system notifications) in [notify_en.md](notify_en.md).

#### `webSearchTool`: your own web search

If you want your own search logic, put the full path of an executable script in `webSearchTool`:

```json
{
  "webSearchTool": "/path/to/my-search-script.sh"
}
```

The script gets the query as an argument and returns the results as JSON.

#### `deepseekSearchApiEnabled`: DeepSeek web search

Colmena uses [DeepSeek's official web search](https://api-docs.deepseek.com/guides/search) when `BASE_URL` is `https://api.deepseek.com`. According to the official documentation as of October 30, 2026, it is charged per search and not per token or per result: USD 0.75 per 1,000 successful searches.

`deepseekSearchApiEnabled` comes set to `true`. A script in `webSearchTool` takes priority. With DeepSeek's search off or another API address, and no script, web search says it is not configured: what you search for is not sent anywhere else.

#### `enabledSkills`: which skills are active

Decides which skills load. The key is the skill name and the value a boolean:

```json
{
  "enabledSkills": {
    "skill-writer": false,
    "code-review": true
  }
}
```

- A skill that is not listed is active.
- With `false`, every skill with that name is hidden, whether it is in the project or in your user folder.
- What the project says overrides the user's, skill by skill. If the project does not mention one, the user's applies.

#### `mcpServers`: MCP servers

The settings of the MCP (Model Context Protocol) servers. The key is the service name and the value its settings:

```json
{
  "mcpServers": {
    "<service name>": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-github"],
      "env": {
        "GITHUB_PERSONAL_ACCESS_TOKEN": "ghp_xxxxxxxxxxxx"
      }
    }
  }
}
```

| Field | Type | Required | What it is |
| ----- | ---- | -------- | ---------- |
| `command` | string | For local servers | The program or command, for example `npx`, `node` or `python` |
| `args` | list of strings | No | The command's arguments |
| `env` | object | No | Environment variables for the server process |
| `url` | string | For remote servers | The address of a remote server, for example `https://mcp.example.com/mcp` |
| `headers` | object | No | Headers for a remote server; values can use `${VARIABLE}` |
| `approval` | string | No | When it asks: `"writes"` (default), `"always"` or `"never"` |

> When `command` is `npx`, Colmena adds `-y` to the arguments.

How to use MCP in detail: [mcp_en.md](mcp_en.md).

#### `debugLogEnabled`: debug log

With `true` a detailed log is saved (default `false`), useful to investigate problems with the API or the tools.

#### `privacy`: privacy mode

```json
{
  "privacy": {
    "enabled": true,
    "terms": ["My Company Ltd", "Important Client"]
  }
}
```

With `enabled` set to `true`, your personal data is swapped for placeholders before each request to the model, and turned back into the real values on your computer. In the terminal, `/privacidad` turns it on or off; in VS Code, the gear's settings. What it hides and what it cannot is in [privacy_en.md](./privacy_en.md#privacy-mode).

#### `telemetryEnabled`: no usage reports

Colmena sends no usage reports. The field is still accepted so that old files stay valid, and it does nothing.

## Environment variables

Environment variables are the usual way to set sensitive data, such as the API key, or things that change from one environment to another.

### Which one wins

The most specific and closest wins. System variables override those in files, and the `env` object in `settings.json` counts as one of those files.

From lowest to highest priority:

1. The top-level `env` in `settings.json`: it applies to the whole tool and the processes it starts. A system variable overrides it if it has the `COLMENA_` prefix (the old `DEEPCODE_` prefix still works; if both are there, `COLMENA_` wins).
2. The `env` of a server in `mcpServers`: it applies only to that server. It is overridden from outside with the `MCP_` prefix.
3. System or terminal variables.

### Examples

#### 1. The API key and address

From lowest to highest priority, with the key as the example:

1. Default: `""`
2. User settings: `{"env": {"API_KEY": "abc123"}}`
3. Project settings: `{"env": {"API_KEY": "abc123"}}`
4. System variable: `COLMENA_API_KEY=abc123 colmena`

#### 2. The model, thinking mode and effort

From lowest to highest priority, with `thinkingEnabled` as the example:

1. Default: `true`
2. User settings: `{"env": {"THINKING_ENABLED": "true"}}`
3. User settings: `{"thinkingEnabled": true}`
4. Project settings: `{"env": {"THINKING_ENABLED": "true"}}`
5. Project settings: `{"thinkingEnabled": true}`
6. System variable: `COLMENA_THINKING_ENABLED=true colmena`

#### 3. Variables for outside scripts such as `notify` and `webSearchTool`

From lowest to highest priority, with the notification script as the example:

1. Default inside the script: `os.environ.get('WEBHOOK', '...')`
2. User settings: `{"env": {"WEBHOOK": "..."}}`
3. Project settings: `{"env": {"WEBHOOK": "..."}}`
4. System variable: `COLMENA_WEBHOOK=... colmena`

#### 4. Variables for an MCP server

From lowest to highest priority, with a GitHub MCP server as the example:

1. User settings: `{"mcpServers":{"github":{"env":{"GITHUB_PERSONAL_ACCESS_TOKEN":"..."}}}}`
2. User settings: `{"env": {"MCP_GITHUB_PERSONAL_ACCESS_TOKEN": "..."}}`
3. Project settings: `{"mcpServers":{"github":{"env":{"GITHUB_PERSONAL_ACCESS_TOKEN":"..."}}}}`
4. Project settings: `{"env": {"MCP_GITHUB_PERSONAL_ACCESS_TOKEN": "..."}}`
5. System variable: `COLMENA_MCP_GITHUB_PERSONAL_ACCESS_TOKEN=... colmena`

## History and search

With `Ctrl+R` you search what you typed in this session and in the saved history. As you type you see the matches; `Ctrl+R` or `↑` searches further back and `Ctrl+S` or `↓` further forward. `Enter` puts the result in the text box so you can edit it, without sending it. `Esc` or `Ctrl+C` cancels and brings back what you had typed. `/raw` changes the display mode.

The history keeps only what you sent, without summaries, without what tools added and without other people's messages. The history of all sessions lives in `~/.colmena/history.jsonl`. It is set in `settings.json`:

```json
{
  "history": {
    "persistence": "saveAll",
    "maxBytes": 10485760
  }
}
```

- `persistence` comes set to `"saveAll"`. With `"none"` it stops saving, but it does not delete or trim what was already there, and that can still be searched.
- `maxBytes` comes set to `10485760` (10 MiB) and is an integer greater than or equal to 0. With `0` there is no size limit.
- The size is checked after each new entry. If it goes over the limit, the oldest entries are deleted until it is at about 80% of the limit. The newest one is always kept, even if on its own it is larger than the limit.
- What the project says overrides the user's, field by field. Old sessions are not copied into the global history on their own; when you resume one, what you typed in it becomes searchable.

## DeepCode Plus is no longer used

DeepCode Plus was the original Deep Code's paid service, run by someone else. Up to 0.9.6, with a key of theirs, Colmena could send that service the conversation with the model, web searches and images, and it checked the subscription status before each answer. Since 0.9.7 it is not used in any case: `colmena --plus`, the UnderstandImage tool and the image and video generation skills that depended on it no longer exist. If you still have a `PLUS_API_KEY` or the `~/.deepcode-plus/settings.json` file, Colmena ignores it and keeps treating it as a secret, and `colmena --doctor` tells you so you can delete it.

## Diagnostics

`colmena --doctor` checks the settings, API access and the installation. With `colmena --doctor -s ./settings.json` it checks a specific file.

The report shows where each settings file is, whether it loaded correctly, the values that ended up applying and where each one came from. Keys and custom values are hidden. Diagnostics do not change the settings or install updates.

Each check ends in `PASS`, `WARN`, `FAIL` or `SKIP`. The exit code is 1 if any failed and 0 otherwise; a warning can mean a check could not be completed. It works without an interactive terminal and cannot be combined with `--json` or conversation options.
