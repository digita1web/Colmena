# Permissions in Colmena

Before the agent uses a tool (running a command, reading or writing files, going out to the network), Colmena decides from your settings whether to let it through, block it or ask you.

## How it works

Each time the agent uses a tool, Colmena looks at which **scopes** that action touches and decides with the permissions in `settings.json`. If the action needs your confirmation, the terminal shows a question with these choices:

- **Yes**: allow it this time only.
- **Yes, and during this session allow…**: do not ask again about that kind of action while this run of the session lasts. Nothing is saved to the settings.
- **Yes, and always allow…**: allow it and save the scope in the project settings, so it does not ask again. Not offered in plan mode.
- **No**: block it.

The `unknown` scope only offers **Yes** and **No**. Whatever you configured as denied stays denied.

## Scopes

Colmena tells 12 scopes apart, by the risk of each action:

| Scope | What it covers |
| ----- | -------------- |
| `read-in-cwd` | Reading files inside the project |
| `read-in-tmp` | Reading files in `/tmp` or `/private/tmp` |
| `read-out-cwd` | Reading files outside the project |
| `write-in-cwd` | Creating or overwriting files inside the project |
| `write-in-tmp` | Creating or overwriting files in `/tmp` or `/private/tmp` |
| `write-out-cwd` | Creating or overwriting files outside the project |
| `delete-in-cwd` | Deleting files inside the project |
| `delete-out-cwd` | Deleting files outside the project |
| `query-git-log` | Reading Git history (`git log`, `git show`, `git blame`) |
| `mutate-git-log` | Changing Git history (`git commit`, `git rebase`, `git tag`) |
| `network` | Going out to the network (`curl`, `npm install`) |
| `mcp` | Using tools from MCP servers |

There is one special scope, `unknown`, for when the model cannot classify what a command does. With `askAll`, `unknown` asks; with `allowAll` (the default) it is allowed, unless you turn on **Ask** mode in VS Code.

## Setting permissions

Permissions go in the `permissions` field of `~/.colmena/settings.json` (yours) or `.colmena/settings.json` (the project's).

You can also type `/permissions` to open the permissions editor. If the project already has its own settings, the editor changes those; otherwise it changes yours. With the editor you can:

- Pick the default mode, `allowAll` or `askAll`, and go back to the main menu.
- Set each scope to allow, deny, ask or follow the default mode.
- See the settings that really apply in this project. Changes are saved together with **Save** in the main menu. `Esc` in a submenu goes back and keeps what you changed; `Esc` in the main menu closes the editor and discards what you did not save.

## Modes in VS Code

In the VS Code panel, the mode button (next to `/`) opens a menu with three options. `Shift+Tab` in the text box cycles through them.

| Mode | What it does |
| --- | --- |
| **Ask** | Asks before writing or deleting files, changing Git history, going out to the network, using connectors or running a command with unknown effects (`write-*` except `write-in-tmp`, `delete-*` except `delete-in-tmp`, `mutate-git-log`, `network`, `mcp`, `unknown`). Reading still does not ask. |
| **Auto** | Follows your permissions as configured. By default it does not ask; connectors still ask before writing. |
| **Plan** | Colmena explores and proposes a plan before changing anything (see [plan mode](plan-mode_en.md)). |

Ask mode adds to your settings and never loosens them: whatever is in `deny` stays denied and whatever is in `ask` keeps asking. It applies to every conversation in that window, is remembered when VS Code restarts and, if you change it while Colmena is working, applies from the next action. If you answer "allow during this session" to a question, that scope is not asked again in that conversation. Subagents cannot write in any mode.

By hand, use the `permissions` field:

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

### Fields

| Field | Type | What it does |
| ----- | ---- | ------------ |
| `allow` | list of strings | Scopes that are always allowed |
| `deny` | list of strings | Scopes that are always denied |
| `ask` | list of strings | Scopes that always ask |
| `defaultMode` | `"allowAll"` or `"askAll"` | What happens to scopes that are in no list. Default `"allowAll"` |
| `addWorkingDirs` | list of strings | Extra folders that count as part of the project |

The user's and the project's `addWorkingDirs` are combined, without repeats. Absolute paths are used as they are and relative ones are resolved from the project root; the folder does not need to exist yet. If a path is both a working folder and the system's temporary folder, it counts as a working folder.

`allowAll` allows `read-in-tmp` and `write-in-tmp` without asking. Whatever you put in `allow`, `ask`, `deny` or `askAll` follows the rules below.

### Which rule wins

When an action touches several scopes, it is decided like this:

1. If any is in `deny`, it is **denied**.
2. If any is in `ask`, it **asks**.
3. If all are in `allow`, it is **allowed**.
4. Otherwise `defaultMode` applies.

### Example: open mode (the default)

```json
{
  "permissions": {
    "defaultMode": "allowAll"
  }
}
```

Everything is allowed without asking.

### Example: strict mode

```json
{
  "permissions": {
    "allow": ["read-in-cwd", "write-in-cwd", "query-git-log"],
    "defaultMode": "askAll"
  }
}
```

With this, reading and writing inside the project and reading Git history are allowed, and everything else asks.

## Trusted projects

Any folder can bring its own `.colmena/settings.json`, including a repository cloned from a stranger. Some parts of that file make Colmena start programs or change how the agent's commands run: MCP servers (`mcpServers`), status line commands (`statusline`), the `notify` and `webSearchTool` scripts, the `env` variables, and the permissions the project adds (`permissions.allow` and `permissions.addWorkingDirs`).

Colmena does not use those parts, or any other field outside the list of harmless ones (the quality report folder included), until you trust the project. The first time you open the folder it shows what each part would run, with the full command or address, and asks you. In the terminal the default answer is "No"; in VS Code a VS Code notice appears when you open the panel. Until you trust it, the project still opens with the harmless parts: thinking, language, skills, history, and in permissions only what makes it ask or deny more (`deny`, `ask` and `"defaultMode": "askAll"`). For the quality gates, verification, the report and subagents, the project can only make things stricter without your trust. Whatever loosens them (turning off a check, raising the review threshold, changing the verification commands, keeping more history) or can cost more (the model, the subagents' models, automatic planning, the reasoning summary, a larger context window, keeping more when compacting, the prices used to compute the cost) waits, like the debug log, and shows up in the question. Without a terminal, as in `colmena -x`, nobody can answer, so those parts stay off.

Trust is stored per folder in `~/.colmena/trusted-projects.json`, with a fingerprint of those parts. If they change later, for example a `git pull` that adds a server or changes an argument, Colmena asks again. A file you name with `--settings` counts as yours and applies in full. `colmena --doctor` says whether the project has parts waiting for your trust.

Some things are never taken from the project, even if you trust it:

- The API address (`BASE_URL`) and the key (`API_KEY`): your key only goes to the server you set.
- Variables that make a shell, a language or a tool run code or read other settings: `BASH_ENV`, `ENV`, `ZDOTDIR`, `PATH`, `NODE_OPTIONS`, `LD_*`, `DYLD_*`, `GIT_*`, `XDG_*`, `NPM_CONFIG_*`, `PYTHON*`, `PERL*`, `RUBY*`, `JAVA*`, `SSH_*`, `OPENSSL_*` and similar ones, and any name that is not an ordinary variable (such as `BASH_FUNC_ls%%`).
- A `defaultMode` more permissive than yours: the project can move to `askAll`, never to `allowAll`.
- Changes to an MCP server you defined: if the project defines one with the same name, it is ignored. A project server keeps its sign-in separately, so even if it points at the same address as one of yours it does not use your session.

Nothing writes to `~/.colmena` (your settings, your keys and the list of trusted projects) or to the project's `.colmena` without asking you: writing or editing there always asks, even if your permissions say "allow everything". And a command the model declares as read-only, or without effects, but that Colmena does not recognize as read-only, counts as having unknown effects: with `askAll`, in Ask mode or if you have any rule in `deny`, it asks before running it, because Colmena cannot know whether it does what you denied. That includes programs that look read-only but run or write depending on their options, such as `awk` with `system()`, `sed` other than `sed -n` with printing, `sort -o`, `rg --pre`, `git -c` or `npm run` of a script that is not a check.

On top of that, no program Colmena starts (the agent's commands, MCP servers, `notify` and `webSearchTool`) gets your Colmena keys in its environment, and a project's MCP server does not get your variables and cannot use `${VAR}` from your environment in its headers.

## Command sandbox

On Linux and macOS, every command the agent runs goes inside an isolated space. On Linux it is built with bubblewrap (`bwrap`); on macOS, with the system's own sandbox (`sandbox-exec`), as Codex and Gemini CLI do. The rules are the same on both, and further down you will find how macOS differs. The point is to protect you from an agent that has been tricked, for example by a README, a web page or a tool's answer that tells it to read a key and send it somewhere, or to leave something ready to run later outside the sandbox.

Inside, your home folder looks empty. Only the tools on your PATH (such as `~/.nvm` or `~/.cargo/bin`) and your shell and git settings come back, read-only. Your keys, your tokens, your shell history, your browser profiles and every other file there are out of sight, even if nobody put them on a list. Environment variables that look like secrets (those containing `TOKEN`, `SECRET`, `KEY` or `PASSWORD`, among others) are removed. The command does not see the machine's other processes, or your SSH agent, the keyring, the desktop, the Docker socket or the system services that live in `/run` (such as NetworkManager, which keeps the Wi-Fi passwords). And it has no network, unless the agent declared `"network"` for that command, as it does for `npm install` or `curl`.

Secret variables do not even reach the process that builds the sandbox, which another program inside could read. Your shell startup files (`~/.bashrc`, `~/.zshrc`, `~/.profile`) are not inside, because they often hold keys: Colmena works out the `PATH` they produce outside and hands it to the command. Your `.gitconfig` is there, but as a copy without credentials, HTTP headers or URL rewrites. Two limits are worth keeping in mind: the project's own files, such as a `.env`, are visible to the command, and a secret variable whose name and value do not look like a key can slip through.

The command can write only to the project, to a private `/tmp` for that project and to package caches of the sandbox's own (npm, pnpm, cargo, pip, Gradle and others), also separate per project. Those caches are not yours, so nothing written there is later run by your tools, and one project cannot leave something ready for another. The `.git` folder is read-only, except for commands that declare they change history (`"mutate-git-log"`, such as a `git commit`). Even for those, its config and its hooks cannot be changed. Folders that run code when you open a project or use a tool (`.vscode`, `.idea`, `.claude`, `.husky`, the project's `.colmena` and similar ones) cannot be modified either. If a command creates one that did not exist, at the root or in any subfolder outside `node_modules`, Colmena moves it out of the project when the command ends and tells the agent to use the write tool, which does ask you. It does not delete it: it keeps it in a quarantine folder inside `~/.cache/colmena-sandbox`, in case it was yours (for example a `.vscode` your editor created while the command ran). If a command creates a git repository inside the project, Colmena does not delete it, because it could hold real history, but it moves aside whatever would make your git run programs: the hooks and any config beyond the basic one (what `git init` and `git clone` write: remotes, branches, your name). It still tells you, so you can look at it before using git there.

If you open Colmena in your home folder, nothing in it is writable from the sandbox: open it in a project folder instead.

So that file tools are not the back door, with the sandbox on they always ask before reading something in your home folder outside the project, writing outside the project, or touching `.git` and the protected folders, even if your permissions say "allow everything".

When a command really needs something the sandbox blocks, such as a `git push` with your SSH keys, the agent asks for it with `"sandbox": false`. That always asks you first, even if your permissions say "allow everything".

There are limits worth knowing. The project is writable, so what the agent writes inside it can run when you use it: a `package.json` script, a test or the config of a nested git repository. That is true of any agent. The sandbox stops it from reading your secrets, from using the network without asking and from touching anything outside the project, and it protects the main git's config and hooks; the rest you see in the changes you review.

Another limit: a command that asked for the network uses the machine's network. On Linux 6.12 or newer, with `python3` installed on the system, Colmena stops it from connecting to the desktop's internal sockets, such as the X11 display server's, which would otherwise let it read and write windows. On older kernels that gap is still open, and on all of them the command can reach the machine's own network services (those listening on `localhost`). Closing it completely needs the network to go through a proxy, which is planned for an upcoming version.

### On macOS

On macOS there is nothing to install. The system cannot hide a folder behind an empty one as bubblewrap does, so Colmena writes a rule profile for each command: it denies reading your home folder, allows back the tools, the project and the sandbox caches, and finally denies the key folders again. Writing works the same way: only the project, the caches and a temporary folder of the project's own (the one the command gets in `TMPDIR`). The result is almost the same as on Linux, with these differences:

Protected folders and `.code-workspace` files cannot even be created, so there is nothing to move aside afterwards. That also holds in subfolders and with any mix of upper and lower case (a `.VSCODE` counts as `.vscode`), except inside `node_modules`, where many packages ship their own. The hooks, config, `info` folder and `commondir` of every git repository in the project, nested ones and submodules included, are read-only, and the folder holding a file the git config includes cannot be renamed to move it out of the rule. That is why `git init` and `git clone` inside the project need `"sandbox": false`, which asks you first, as in Anthropic's sandbox-runtime. The macOS keychain is out of reach, as are the SSH agent, Docker and editor sockets. The machine's other processes exist, but the command cannot inspect them or send them signals, or read the arguments or environment of Colmena's own process, where your key could be. The shared `/tmp` can be neither read nor written. Your user temporary folder inside `/var/folders` is writable, because system tools such as `xcrun` and `clang` use it whatever `TMPDIR` says.

Without the network, a command does not reach the services on your machine that listen on `localhost` either, as in sandbox-runtime. If your tests start a local server, allow it in your user settings with `"sandbox": { "allowLocalhost": true }`; a project cannot. Note that with this option a server the commands start listens on every network interface (macOS cannot limit it to `localhost`), so another machine on your network could connect while it runs; the commands still cannot reach the internet. When a test fails because of this, Colmena tells the agent to let you know.

One thing macOS does worse than Linux: the cargo and Maven caches cannot be redirected to the sandbox's own, so a `cargo build` that downloads packages fails inside and the agent has to ask with `"sandbox": false`, which asks you first.

There is no sandbox on Windows yet. The projects that have one (Codex, Anthropic's sandbox-runtime) need to create a separate Windows user and change folder permissions and firewall rules as an administrator. In the meantime, if you use Colmena inside WSL you get the full Linux sandbox.

### Turning it on and off

It comes on. If the machine cannot use it (on Linux, because bubblewrap is missing), Colmena tells you once and commands run unsandboxed as before; `colmena --doctor` shows its state. A project can turn it on, but never off or wider. From your user settings you can turn it off, add folders where commands may write, or let a file in your home folder be seen, for example a `~/.npmrc` for a private registry:

```json
{ "sandbox": { "enabled": true, "allowWrite": ["~/another-folder"], "allowRead": ["~/.npmrc"] } }
```

## How long a permission lasts

**Yes, and always allow…** saves the scope in the project's `.colmena/settings.json`. New sessions and restarts keep using it and do not ask about that kind of action again.

**Yes, and during this session allow…** applies only to this run of the session and is not saved to the settings. If you switch to another session and come back, it still applies. New sessions, `/fork` copies and sessions resumed after a restart ask again.

## Connectors (MCP)

MCP server tools use the `mcp` scope. On top of that, by default Colmena asks before an MCP tool that does not declare itself read-only, even in `allowAll` mode. It can be tuned per server with `approval`, and an `mcp` in `allow` or `deny` wins over that. See [mcp_en.md](mcp_en.md).

## Permissions and quality checks

Permissions decide what the agent can do; quality checks decide when it can call a job done. Even with everything allowed, Colmena does not let a change close until the project's tests, lint and type checks pass, and it checks every change for keys written in the code, unsafe commands and vulnerable dependencies. See [quality_en.md](quality_en.md).
