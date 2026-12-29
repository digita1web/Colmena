# Repository Guidelines

## Project structure

npm workspaces monorepo under `packages/`:

- `packages/core/src/`: `session.ts` (the model loop, retries, compaction), `tools/` (one handler per tool), `common/` (permissions, the OpenAI-compatible client, the sandbox, the tool library, sessions), `mcp/` and `templates/` (prompts, tool docs, bundled skills).
- `packages/cli/src/`: the terminal interface in Ink and React (`ui/`), `exec-runner.ts` and `doctor.ts`.
- `packages/vscode-ide-companion/`: the VS Code extension.
- `docs/` holds the user documentation in Spanish and English, `scripts/` the build and release scripts. `dist/` is build output and is not committed.

## Build, test and development commands

- `npm run check`: types, lint and Prettier.
- `npm test`: the tests of every package. Run them with `COLMENA_LANGUAGE=en`, since the assertions expect English.
- `npm run build` builds the CLI and `npm run build:vscode` the extension; `npm start` runs the bundle.
- One test file: `node --import tsx --test packages/core/src/tests/session.test.ts`.
- Releases follow `docs/publicar.md`.

## Code style

- 2-space indent, double quotes, semicolons, `es5` trailing commas, 120-character lines, LF endings, strict TypeScript.
- `import type` for type-only imports, `_` prefix for unused variables.
- Prettier and ESLint; Husky and lint-staged format staged files. Files are `kebab-case.ts` or `kebab-case.tsx`, tests `*.test.ts`.
- Do not run Prettier on `docs/*.md`: it rewrites tables in files you did not touch.

## Tests

- Node's own test runner (`node:test`) through `tsx`, with `node:assert/strict`, started by each package's `run-tests.mjs`.
- Tests live in `packages/*/src/tests/`, named after the module they test. Run `npm test` before a pull request.

## Commits and pull requests

- Conventional commits with the type in English and the description in Spanish: `feat: biblioteca de herramientas`, `fix: …`, `chore: …`, `docs: …`, `test: …`, `ci: …`. The body is in Spanish too. No AI attribution lines.
- A pull request needs a clear description, screenshots for interface changes, and `npm run check && npm test` passing.
- Before building a new feature, study how two or three reference open source projects solve it and write it down in `docs/investigacion/` (see `docs/publicar.md`, "Antes de implementar").

## Architecture

- The CLI (`colmena-cli`, published as `@digita1web/colmena`) runs the model loop through `SessionManager` in `colmena-core`.
- Built-in tools: `bash`, `read`, `write`, `edit`, `skill`, `Agent`, `AskUserQuestion`, `UpdatePlan`, `WebSearch`, `ReadImage`, `LookupLibrary`, and the tool library (`ToolSearch` and `CallTool`). Connector (MCP) tools are not in the tool list: the model finds them with `ToolSearch`, so the list stays the same for the whole session and DeepSeek's cache holds.
- `read` and `write` return a `snippet_id` that `edit` requires. `bash` runs in a sandbox on Linux (bubblewrap) and macOS (Seatbelt).
- Sessions are saved as JSONL. Compaction uses `autoCompactWindow` and `retainRatio` or `retainTokens`; `/compact` runs it by hand.
- Nothing is sent to the original Deep Code's paid service (DeepCode Plus), which was removed in 0.9.7.

## Project instructions and skills

- AGENTS.md is read from `./.colmena/AGENTS.md` or `./AGENTS.md`, the first that exists; a project with neither uses `~/.colmena/AGENTS.md`.
- Skills load from `./.colmena/skills`, `./.agents/skills` and their `~` equivalents. A project that still has only a `.deepcode/` folder keeps using it.
- File references: `@path/to/file`.
