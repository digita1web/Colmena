# Hooks

A hook is a command of yours that Colmena runs on its own at a fixed moment of a task: before the agent uses a tool, after it, when you write to it, or when it is about to finish. Use them for things that should always happen without relying on the model to remember: format every file it edits, stop a dangerous command, remind it to run the tests before closing a task, or add the current branch name to each message.

They use the same format as Claude Code's hooks, so a script written for one works in the other.

## An example

In `~/.colmena/settings.json`:

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Edit|Write",
        "hooks": [{ "type": "command", "command": "npx prettier --write \"$(jq -r .tool_input.file_path)\"" }]
      }
    ],
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [{ "type": "command", "command": "~/.colmena/hooks/no-force-push.sh" }]
      }
    ]
  }
}
```

The first formats every file the agent creates or edits with Prettier. The second checks each command before it runs, with a script like this:

```sh
#!/bin/sh
# Reads what the agent wants to run and stops it if it is a force push.
command=$(jq -r .tool_input.command)
case "$command" in
  *"push --force"*|*"push -f"*)
    echo "git push --force is not allowed; use --force-with-lease if it is really needed." >&2
    exit 2 ;;
esac
exit 0
```

## The moments

| Moment | When it runs | What exit code 2 does |
| ------ | ------------ | --------------------- |
| `PreToolUse` | Before a tool, after you granted its permission | The tool does not run and the model gets what the hook wrote to stderr |
| `PostToolUse` | After a tool | What the hook wrote to stderr is added to the result the model sees |
| `UserPromptSubmit` | When your message is about to reach the model | The message is not sent and you see why |
| `Stop` | When the agent is about to finish the task | The model gets the reason and keeps working |

For `PreToolUse` and `PostToolUse`, `matcher` picks the tools: a regular expression that has to match the whole name. Colmena's names (`bash`, `read`, `write`, `edit`) and Claude Code's (`Bash`, `Read`, `Write`, `Edit`) both work, and so do connector tools such as `mcp__github__.*`. With no `matcher`, or `"*"`, the hook runs for every tool. The other two moments ignore it.

When several hooks apply they run in order, yours first and then the project's. The first one that exits with code 2 stops the rest.

## Input and output

Each hook gets a JSON object on standard input. It always has `session_id`, `cwd` (the project folder) and `hook_event_name`. Besides:

- `PreToolUse`: `tool_name` and `tool_input`, the tool's arguments, such as `command` for `bash` or `file_path` and `content` for `write`.
- `PostToolUse`: the same plus `tool_response`, the result.
- `UserPromptSubmit`: `prompt`, the text of your message.
- `Stop`: `stop_hook_active`, `true` when a `Stop` hook already asked to keep working in this task.

A tool's arguments only arrive that way, never inside the command. So an argument holding shell code, such as `$(rm -rf ~)`, cannot be run by the hook: to the script it is text.

The exit code decides what happens. With 0 everything goes on; for `UserPromptSubmit`, what the hook printed is added as context for the model. With 2 it acts as the table says. Any other code, or a hook that does not finish in time, counts as a broken hook: Colmena shows it to you and carries on as if it were not there.

A `Stop` hook can send the agent back to work up to 3 times per task. After that Colmena finishes anyway and tells you, so a badly written hook cannot keep a task running forever.

## Hook options

| Field | What it does |
| ----- | ------------ |
| `type` | Always `"command"` |
| `command` | What runs, with `sh` (Git Bash on Windows) from the project folder |
| `timeout` | Seconds it may take; 60 by default and 600 at most. When it runs over, it is stopped along with whatever it started |

The command gets your terminal's environment variables and the `env` settings, plus `COLMENA_PROJECT_DIR` and `CLAUDE_PROJECT_DIR` with the project folder. Colmena's keys (`API_KEY` and the rest) never reach it.

## Security

A hook runs as you, outside the command sandbox, like a `notify` script: it can do whatever your user can. So:

- Hooks in your user settings (`~/.colmena/settings.json`) always run.
- A project's hooks (`.colmena/settings.json` inside the repository) do not run until you trust the project. Colmena shows each command before asking, and asks again if one changes later. Opening someone else's repository runs nothing on its own.
- Tool hooks also run for subagents, so a rule like the force-push one applies to all of them. `UserPromptSubmit` and `Stop` belong to the main agent only.
- If you use a `PreToolUse` hook as a security control, note that it only stops a tool when it exits with code 2. If it fails, runs out of time or cannot start (without Git Bash on Windows, say), the tool runs anyway and Colmena tells you about the failure.
- Keeping Colmena's keys away from a hook is about its environment. It runs as your user, so it can read your files, including the `settings.json` that holds the key.
- Trust covers the command, not the scripts it calls. If a project hook runs `./scripts/hook.sh` and a `git pull` changes that file, Colmena does not ask again.
