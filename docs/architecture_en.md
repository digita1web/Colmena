# Colmena's Architecture: an Environment Built Around DeepSeek

A coding agent is only as good as the whole: the model plus the environment that puts it to work, with its tools, its context and its rules. A better model helps, and so does a better environment.

What I want from Colmena is for DeepSeek to code better inside Colmena than inside Claude Code, and for less money. A generic environment will not get there. It has to be tuned to DeepSeek's models as they come out: the shape of the tools, the order of the context, the safety rules and the way the agent recovers from a mistake all have to fit how the model really behaves.

## Why it can work

Armin Ronacher explains it in ["Better Models: Worse Tools"](https://lucumr.pocoo.org/2026/7/4/better-models-worse-tools/): a model uses tools with the habits it formed in training. If it was trained mostly with one environment, it gets very good with that environment's tools and less reliable with others. The more capable the model, the stronger those habits.

Claude Code is built for Anthropic's models, and it makes sense that DeepSeek is not its priority. Colmena goes the other way: it adapts to DeepSeek instead of merely being compatible with it.

## Edits based on snippets

The usual way to edit asks the model for a path and two blocks of text, the old and the new. It fails more than it seems: the model edits an old version of the file, picks the wrong block because it repeats, copies line numbers, loses the indentation or breaks the JSON. Sometimes the call fails; sometimes the change looks right and is not.

In Colmena, the `read` tool stores the file's state in the session and returns a `snippet_id`, and `edit` requires it. So a file is read before it is edited, the snippet has to belong to the current session, and the file must not have changed since it was read. A replacement only counts if it touches the snippet, and when there is more than one match Colmena returns the candidates instead of guessing.

Validation is strict, but common text slips are tolerated when the intent is clear, so the agent keeps moving.

There are few built-in tools on purpose: `bash`, `read`, `write`, `edit`, `Agent`, `AskUserQuestion`, `UpdatePlan`, `WebSearch`, `ReadImage` and `LookupLibrary`. Connector tools are not in that list: the model finds them in a library with `ToolSearch` and runs them with `CallTool`. With fewer tools the model hesitates less, and permissions can be analyzed.

## A context built for the cache

DeepSeek charges much less for the part of a request that repeats the start of the previous one. It is not guaranteed, but it rewards stable beginnings, and Colmena is built around that without you doing anything.

What does not change (the system instructions, the tool documentation, the project instructions) goes before what does. The tool list stays the same for the whole conversation: I measured that changing it makes DeepSeek bill the whole conversation again, about 30 times the cost in a long session. That is why the tool library exists. For the same reason Colmena does not switch models mid-conversation: subagents that use `deepseek-v4-pro` work in a separate session.

Messages are saved as JSONL, and tool calls are paired with their results before every request, even when one was interrupted, so the model always gets a well-formed conversation.

## Knowledge on demand with skills

Putting everything in the context clutters it, makes it expensive and weakens the instructions. But many tasks need knowledge that comes up again and again: how to review code, the rules of a domain, the patterns of a framework. Skills bring it in only when it is needed.

To pick them, Colmena sends the model the names and descriptions of the candidates and the model says which ones fit. A loaded skill is not loaded twice, and a skill can ask to be used only when you call it. Skills follow the open Agent Skills format, so they work in other tools too.

## Permissions by what each action does

Coding has real effects: files change, commands run, requests go out to the internet. An agent that does everything without asking is not safe, and one that asks about everything is unbearable. Colmena classifies each action by its effects.

Permissions are concrete scopes: reading, writing and deleting inside or outside the project, reading and changing Git history, network access, connectors. The model declares the effects of each `bash` command, and file tools are classified by path. Low-risk work moves fast and high-risk work stops to ask. On Linux and macOS every command also runs isolated from the rest of the machine. Details in [permission_en.md](permission_en.md).

## Nothing is done until it is checked

A model can write code that looks fine and does not work, and still say it is finished. Colmena does not take its word for it. At the end of each turn it checks the changed lines for security and quality problems, requires the project's tests, lint and type checks to pass after the last change, asks for a test when code changed without one, sends large changes to a reviewer that did not see the conversation and, when a test keeps failing, asks a stronger model for the cause. Each task leaves a report of what was checked. All of it is in [quality_en.md](quality_en.md).

## Measurements

The advantage does not come from one trick but from many small decisions. The Deep Code team, the project Colmena grew out of, published [deepcode-qrcode-benchmark](https://github.com/qorzj/deepcode-qrcode-benchmark): on a real, hard Python problem, Deep Code with DeepSeek and `/plan` mode beat Claude Code with DeepSeek again and again. Colmena's own measurements are in the repository's `bench/results/` folder, and the cache measurements in `docs/investigacion/trabajos-grandes.md`.
