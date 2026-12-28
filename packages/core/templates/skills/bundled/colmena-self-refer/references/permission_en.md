# Colmena Permission Mechanism

Colmena includes a fine-grained permission control mechanism. Before the AI assistant executes a tool call (such as running a shell command, reading/writing files, accessing the network, etc.), the system determines whether to auto-allow, auto-deny, or prompt for interactive confirmation based on your configured policy.

## Overview

Each time the AI assistant invokes a tool, the system automatically analyzes the **permission scopes** involved and makes a decision based on the permission configuration in `settings.json`. For operations requiring user confirmation, an interactive prompt appears in the terminal with the following choices:

- **Yes** — Allow this one time only
- **Yes, during this session** — Do not ask again for the same kind of operation during this run of the current session, without writing to permission configuration
- **Yes, and always allow** — Allow this time and save the scope to the project configuration so future calls skip the prompt; this option is unavailable in Plan Mode
- **No** — Deny this operation

The `unknown` scope offers only **Yes** and **No**. Operations configured as denied remain denied.

## Permission Scopes

Colmena defines the following 12 permission scopes, covering various risk scenarios for tool calls:

| Permission Scope | Description |
| ---------------- | ----------- |
| `read-in-cwd` | Read files inside the current workspace |
| `read-in-tmp` | Read files inside `/tmp` or `/private/tmp` |
| `read-out-cwd` | Read files outside the current workspace |
| `write-in-cwd` | Create or overwrite files inside the current workspace |
| `write-in-tmp` | Create or overwrite files inside `/tmp` or `/private/tmp` |
| `write-out-cwd` | Create or overwrite files outside the current workspace |
| `delete-in-cwd` | Delete files inside the current workspace |
| `delete-out-cwd` | Delete files outside the current workspace |
| `query-git-log` | Query Git history (e.g., `git log`, `git show`, `git blame`) |
| `mutate-git-log` | Mutate Git history (e.g., `git commit`, `git rebase`, `git tag`) |
| `network` | Access the network (e.g., `curl`, `npm install`) |
| `mcp` | Invoke MCP external tools |

There is also a special `unknown` scope used when the LLM cannot classify a command's side effects. With `askAll`, `unknown` asks; with `allowAll` (the default) it is allowed, unless the **Ask** mode is on in VS Code.

## Permission Configuration

Configure permissions in `~/.colmena/settings.json` (user-level) or `.colmena/settings.json` (project-level) via the `permissions` field.

You can also enter `/permissions` in the interactive UI to open the permission editor. If the current project already has project-level configuration, the editor changes that configuration; otherwise, it changes user-level configuration. The editor supports:

- Setting the default mode to `allowAll` or `askAll`, then returning to the home menu.
- Setting each permission scope to allow, deny, ask, or follow the default configuration.
- Previewing the configuration that actually applies to the current project. All changes are saved together by selecting **Save** on the home menu. Pressing `Esc` in a submenu returns to the previous page and keeps your changes; pressing `Esc` on the home menu closes the editor and discards unsaved changes.

## Modes in VS Code

In the VS Code panel, the mode button (next to `/`) opens a menu with three options. `Shift+Tab` in the text box cycles through them.

| Mode | What it does |
| --- | --- |
| **Ask** | Asks before writing or deleting files, changing Git history, reaching the network, using connectors or running a command with unknown effects (`write-*` except `write-in-tmp`, `delete-*` except `delete-in-tmp`, `mutate-git-log`, `network`, `mcp`, `unknown`). Reading never asks. |
| **Auto** | Follows your permissions as configured. By default it doesn't ask; connectors still ask before writing. |
| **Plan** | Colmena explores and proposes a plan before changing anything (see [plan mode](plan-mode_en.md)). |

Ask mode adds to your settings and never loosens them: what is in `deny` stays denied and what is in `ask` still asks. It applies to every conversation in that window, is remembered when VS Code restarts and, if you switch while Colmena works, applies from the next action. Answering "allow for this session" to a question stops that scope from being asked again in that conversation. Subagents can't write in any mode.

For manual configuration, use the `permissions` field:

```json
{
  "permissions": {
    "allow": [],
    "deny": [],
    "ask": [],
    "defaultMode": "allowAll",
    "addWorkingDirs": ["/opt/my-project"]
  }
}
```

### Configuration Fields

| Field | Type | Description |
| ----- | ---- | ----------- |
| `allow` | `string[]` | Permission scopes that are always auto-allowed |
| `deny` | `string[]` | Permission scopes that are always auto-denied |
| `ask` | `string[]` | Permission scopes that always trigger a confirmation prompt |
| `defaultMode` | `"allowAll"` \| `"askAll"` | Default behavior for scopes not explicitly listed in `allow`/`deny`/`ask`. Defaults to `"allowAll"` |
| `addWorkingDirs` | `string[]` | Additional directories treated as part of the current workspace |

User-level and project-level `addWorkingDirs` values are merged and deduplicated. Absolute paths are used directly, while relative paths are resolved against the current project root; directories do not need to exist yet. The workspace scope takes precedence when a path is both a working directory and a system temporary directory.

The default `allowAll` mode auto-allows `read-in-tmp` and `write-in-tmp`. Explicit `allow`, `ask`, `deny`, and `askAll` settings still follow the priority rules below.

### Priority Rules

When a tool call involves multiple permission scopes, the decision follows this priority:

1. If any scope matches `deny` → **Deny**
2. If any scope matches `ask` → **Prompt**
3. If all scopes are in `allow` → **Auto-allow**
4. Otherwise → use `defaultMode`

### Example: Relaxed Mode (default)

```json
{
  "permissions": {
    "defaultMode": "allowAll"
  }
}
```

Default behavior: all operations are auto-allowed with no confirmation required.

### Example: Strict Mode

```json
{
  "permissions": {
    "allow": ["read-in-cwd", "write-in-cwd", "query-git-log"],
    "defaultMode": "askAll"
  }
}
```

With this configuration:
- Reading/writing inside the workspace and querying Git history → auto-allowed
- All other operations → require user confirmation

## Trusted projects

Any folder can ship its own `.colmena/settings.json`, including a repository cloned from a stranger. Some parts of that file make Colmena start programs or change what the agent's commands run with: MCP servers (`mcpServers`), status line commands (`statusline`), the `notify` and `webSearchTool` scripts, `env` variables and the permissions the project adds (`permissions.allow` and `permissions.addWorkingDirs`).

Colmena does not use those parts, or any other field outside the list of harmless ones (including the quality report folder), until you trust the project. The first time you open the folder it shows what each one would run, with the full command or address, and asks. In the terminal the default answer is "No"; in VS Code a VS Code dialog appears when the panel opens. Until you trust it, the project still opens with the harmless parts: thinking, language, skills, history, and in permissions only what makes the agent ask or refuse more (`deny`, `ask` and `"defaultMode": "askAll"`). For the quality gates, verification, the report and subagents, an untrusted project can only make things stricter; whatever loosens them (turning a check off, raising the review threshold, replacing the verification commands, keeping more history) or may cost more (the model, subagent models, automatic planning, reasoning summaries, a larger context window, keeping more after compaction, the prices used to compute cost) waits, as does the debug log, and shows up in the question. Without a terminal, as in `colmena -x`, nobody can answer, so those parts stay off.

Trust is stored per folder in `~/.colmena/trusted-projects.json`, with a fingerprint of those parts. If they change later, say a `git pull` that adds a server or changes an argument, Colmena asks again. A file you name with `--settings` counts as yours and applies in full. `colmena --doctor` says whether the project has parts waiting for your trust.

Some things are never taken from a project, even a trusted one:

- The API address (`BASE_URL`) and the key (`API_KEY`): your key only goes to the server you set.
- Variables that make a shell, a runtime or a tool run code or read other configuration: `BASH_ENV`, `ENV`, `ZDOTDIR`, `PATH`, `NODE_OPTIONS`, `LD_*`, `DYLD_*`, `GIT_*`, `XDG_*`, `NPM_CONFIG_*`, `PYTHON*`, `PERL*`, `RUBY*`, `JAVA*`, `SSH_*`, `OPENSSL_*` and similar ones, and any name that is not a plain variable (such as `BASH_FUNC_ls%%`).
- A `defaultMode` looser than yours: a project can switch to `askAll`, never to `allowAll`.
- Changes to an MCP server you defined: a project server with the same name is ignored. A project's server keeps its sign-in apart, so even at the address of one of yours it does not use your session.

Nor are `~/.colmena` (your settings, keys and list of trusted projects) or the project's `.colmena` written without asking: writing or editing there always asks, even if your permissions say "allow all". And a command the model declares read-only, or without effects, that Colmena does not recognize as read-only counts as having unknown effects: with `askAll`, in Ask mode or with any rule in `deny`, you are asked before it runs, since Colmena cannot tell whether it does what you forbade. That includes programs that look read-only but run or write depending on their options, such as `awk` with `system()`, `sed` beyond `sed -n` printing, `sort -o`, `rg --pre`, `git -c` or `npm run` of a script that is not a check.

Also, no program Colmena starts (the agent's commands, MCP servers, `notify` and `webSearchTool`) gets your Colmena keys in its environment, and a project's MCP server gets none of your variables and cannot use `${VAR}` from your environment in its headers.

## Command sandbox

On Linux and macOS, every command the agent runs goes inside a sandbox. On Linux bubblewrap (`bwrap`) builds it; on macOS, the system's own sandbox (`sandbox-exec`), as Codex and Gemini CLI do. The rules are the same on both, and what differs on macOS is explained below. It is meant for a deceived agent: a README, a web page or a tool result that tells it to read a key and send it somewhere, or to leave something that runs later outside the sandbox.

Inside, your home folder is empty. Only the toolchains on your PATH (such as `~/.nvm` or `~/.cargo/bin`) and your shell and git settings come back, read-only. Keys, tokens, shell history, browser profiles and every other file there are out of sight, whether or not anyone listed them. Environment variables that look like secrets (names with `TOKEN`, `SECRET`, `KEY` or `PASSWORD`, among others) are removed. The command cannot see the machine's other processes, your SSH agent, the keyring, the desktop session, the Docker socket or the system services under `/run` (such as NetworkManager, which holds Wi-Fi passwords). And it has no network unless the agent declared `"network"` for it, as it does for `npm install` or `curl`.

Secret variables do not even reach the process that sets up the sandbox, which another program inside could read. Your shell startup files (`~/.bashrc`, `~/.zshrc`, `~/.profile`) are not inside, since they often hold keys: Colmena builds the `PATH` they produce outside and passes it to the command. Your `.gitconfig` is there, as a copy without credentials, HTTP headers or URL rewrites. Two limits are worth keeping in mind: the project's own files, such as a `.env`, are visible to the command, and a secret variable whose name and value do not look like a key can get through.

It can write only to the project, a private `/tmp` for that project and package caches of the sandbox's own (npm, pnpm, cargo, pip, Gradle and others), kept per project. Those caches are not yours, so nothing written there is ever run by your tools, and one project cannot plant something for another. `.git` stays read-only unless the command declares it changes history (`"mutate-git-log"`, such as `git commit`), and even then its config and hooks cannot change. Folders that run code when a project opens or a tool runs (`.vscode`, `.idea`, `.claude`, `.husky`, the project's `.colmena` and similar) cannot be modified either; if a command creates one that did not exist, at the top or in any subfolder outside `node_modules`, Colmena takes it out of the project afterwards and tells the agent to use the write tool, which asks you. It is not deleted but kept in a quarantine folder under `~/.cache/colmena-sandbox`, in case it was yours (a `.vscode` your editor created while the command ran, say). A Git repository a command creates inside the project is never deleted, since it could hold real history, but Colmena moves aside what would make your git run programs: its hooks and any config beyond the basics `git init` and `git clone` write (remotes, branches, your name). It still warns you so you check it before using git there.

If you open Colmena in your home folder, nothing in it is writable from the sandbox: open it in a project folder instead.

So the file tools are not the back door, with the sandbox on they always ask before reading from your home folder outside the project, writing outside the project, or touching `.git` and the protected folders, even if your permissions say "allow all".

When a command truly needs something the sandbox blocks, such as `git push` with your SSH keys, the agent asks for it with `"sandbox": false`. That always asks you first, even if your permissions say "allow all".

Some limits are worth knowing. The project is writable, so what the agent writes in it can run when you use it: a `package.json` script, a test, or the config of a nested Git repository. That is true of any agent. The sandbox keeps it from reading your secrets, using the network without asking and touching anything outside the project, and it protects the main repository's git config and hooks; the rest shows in the changes you review.

Another limit: a command that asked for the network uses the machine's network. On Linux 6.12 or later, with `python3` installed system-wide, Colmena keeps it from connecting to the desktop's internal sockets, such as the X11 display server's, which would otherwise let it read windows and type into them. On older kernels that gap stays open, and on all of them the command can reach the machine's own network services (those listening on `localhost`). Closing it fully needs the network through a proxy, planned for a later version.

### On macOS

On macOS there is nothing to install. The system cannot hide a folder behind an empty one as bubblewrap does, so Colmena writes a profile of rules for each command: reading your home folder is denied, the toolchains, the project and the sandbox's caches are allowed again, and credential folders are denied once more at the end. Writing works the same way: only the project, the caches and a temporary folder of the project's own (the one the command gets in `TMPDIR`). The result is nearly the same as on Linux, with these differences:

Protected folders and `.code-workspace` files cannot even be created, so there is nothing to move aside afterwards. This holds in subfolders too and in any case (`.VSCODE` counts as `.vscode`), except inside `node_modules`, where many packages ship their own. The hooks, config and `info` folder of any Git repository in the project, nested ones and submodules included, are read-only, and the folder holding a file the git config includes cannot be renamed to move it out of the rule. So `git init` and `git clone` inside the project need `"sandbox": false`, which asks you first, as in Anthropic's sandbox-runtime. The macOS keychain is out of reach, as are the SSH agent's, Docker's and the editor's sockets. Other processes on the machine exist, but the command cannot look at them or signal them, nor read the arguments or environment of Colmena's own process, where your key could be. The shared `/tmp` can be neither read nor written. Your user temporary folder under `/var/folders` is writable, because system tools such as `xcrun` and `clang` use it whatever `TMPDIR` says.

Without the network, a command does not reach the services on your machine that listen on `localhost` either, as in sandbox-runtime. If your tests start a local server, allow it in your user settings with `"sandbox": { "allowLocalhost": true }`; a project cannot. Note that with this option a server the commands start listens on every network interface (macOS cannot limit it to `localhost`), so another machine on your network could connect while it runs; the commands still cannot reach the internet. When a test fails because of this, Colmena tells the agent to let you know.

One thing macOS does worse than Linux: cargo's and Maven's caches cannot be redirected to the sandbox's, so a `cargo build` that downloads packages fails inside and the agent has to ask with `"sandbox": false`, which asks you first.

Windows has no sandbox yet. The projects that have one (Codex, Anthropic's sandbox-runtime) need a separate Windows user, folder permission changes and firewall rules set up with administrator rights. Meanwhile, running Colmena inside WSL gives you the full Linux sandbox.

### Turning it on and off

It is on by default. If the machine cannot use it (on Linux, because bubblewrap is missing), Colmena tells you once and commands run unsandboxed as before; `colmena --doctor` shows the state. A project can turn it on, never off or wider. From your user settings you can turn it off, add folders commands may write to, or show a file from your home folder, such as an `~/.npmrc` for a private registry:

```json
{ "sandbox": { "enabled": true, "allowWrite": ["~/other-folder"], "allowRead": ["~/.npmrc"] } }
```

## Authorization Duration

Selecting **Yes, and always allow** saves the scope to the current project's `.colmena/settings.json`. New sessions and future restarts keep using that choice and do not prompt again for the same kind of operation.

Selecting **Yes, during this session** applies only to this run of the current session and is not written to permission configuration. It remains available if you switch away and back to the session. New sessions, forked sessions, and sessions restored after a restart require authorization again.
