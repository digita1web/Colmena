/**
 * Custom subagents: Markdown files with front matter, in Claude Code's format, that the Agent tool can
 * start by name. Each one is a prompt of its own and, optionally, a model:
 *
 *   ---
 *   name: security-reviewer
 *   description: Reviews a change for injection, secrets and unsafe defaults.
 *   model: deepseek-v4-pro
 *   ---
 *   You review code for security problems...
 *
 * They are read from the project (.colmena/agents, then .claude/agents) and from the user's folder
 * (~/.colmena/agents, ~/.claude/agents); a project agent wins over a user one with the same name, as in
 * Claude Code. They run like the built-in subagents: read-only, whatever a `tools` field says, unless
 * the front matter says `mode: work`, which makes one edit like a "work" subagent.
 *
 * A project agent is only text the model reads, like AGENTS.md, so it needs no trust to be offered. Its
 * `model` does: before the user trusts the project it is ignored, as a project's own model is, so a
 * cloned repository cannot pick an expensive model to run on the user's account. The same goes for
 * `mode: work`: a project agent edits only once the user trusts the project.
 */
import fs from "fs";
import os from "os";
import path from "path";
import { parseFrontmatter } from "./frontmatter";
import { getProjectConfigDir, getUserConfigDir } from "./paths";

export type CustomAgent = {
  name: string;
  description: string;
  /** The model it asks for; null to use the explore subagent's model (the main model when it edits). */
  model: string | null;
  /** `mode: work` in its front matter: it edits the project like a "work" subagent. */
  edits: boolean;
  prompt: string;
  /** Where it was read from, for messages. */
  source: string;
  fromProject: boolean;
};

const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const MODEL = /^[\w.:/-]{1,100}$/;
const CLAUDE_CODE_ALIASES = new Set(["inherit", "sonnet", "opus", "haiku", "opusplan"]);
const MAX_FILE_BYTES = 64 * 1024;
const MAX_DESCRIPTION_CHARS = 500;
const MAX_PROMPT_CHARS = 20_000;
const MAX_AGENTS = 50;

function readAgent(file: string, fromProject: boolean): CustomAgent | null {
  try {
    const stats = fs.statSync(file);
    if (!stats.isFile() || stats.size > MAX_FILE_BYTES) return null;
    const { data, content } = parseFrontmatter(fs.readFileSync(file, "utf8"));
    const name = typeof data.name === "string" ? data.name.trim() : path.basename(file, ".md");
    const description = typeof data.description === "string" ? data.description.trim() : "";
    const prompt = content.trim();
    if (!NAME.test(name) || !description || !prompt) return null;
    const rawModel = typeof data.model === "string" ? data.model.trim() : "";
    // Claude Code's short names (sonnet, opus, haiku) name no model any provider knows: an agent
    // written for Claude Code uses the default model instead of failing on every request.
    const model =
      rawModel && !CLAUDE_CODE_ALIASES.has(rawModel.toLowerCase()) && MODEL.test(rawModel) ? rawModel : null;
    return {
      name,
      description: description.slice(0, MAX_DESCRIPTION_CHARS),
      model,
      edits: typeof data.mode === "string" && data.mode.trim() === "work",
      prompt: prompt.slice(0, MAX_PROMPT_CHARS),
      source: file,
      fromProject,
    };
  } catch {
    // Unreadable, or front matter that is not YAML: not an agent.
    return null;
  }
}

function agentsIn(dir: string, fromProject: boolean): CustomAgent[] {
  let entries: string[];
  try {
    entries = fs
      .readdirSync(dir)
      .filter((entry) => entry.endsWith(".md"))
      .sort();
  } catch {
    return [];
  }
  return entries
    .map((entry) => readAgent(path.join(dir, entry), fromProject))
    .filter((agent): agent is CustomAgent => agent !== null);
}

/**
 * The custom agents available in a project, by name. `projectTrusted` decides whether a project
 * agent's model applies.
 */
export function loadCustomAgents(
  projectRoot: string,
  options: { projectTrusted?: boolean; home?: string } = {}
): Map<string, CustomAgent> {
  return loadCustomAgentsWithOverflow(projectRoot, options).agents;
}

/**
 * The custom agents, and the names left out past the limit. Their descriptions go to the model on
 * every request, so at most MAX_AGENTS are offered. Past it the most specific win: the project's over
 * the user's, and .colmena over .claude, so installing a large collection in ~/.claude/agents never
 * hides the agents of a project or the user's own.
 */
export function loadCustomAgentsWithOverflow(
  projectRoot: string,
  options: { projectTrusted?: boolean; home?: string } = {}
): { agents: Map<string, CustomAgent>; dropped: string[] } {
  const home = options.home ?? os.homedir();
  const userDir = getUserConfigDir(home);
  const projectDir = getProjectConfigDir(projectRoot);
  // The home folder's .colmena is the user's own: read once, as the user's.
  const sameAsUser = path.resolve(projectDir) === path.resolve(userDir);
  const layers: Array<[dir: string, fromProject: boolean]> = [
    [path.join(home, ".claude", "agents"), false],
    [path.join(userDir, "agents"), false],
    ...(sameAsUser
      ? []
      : ([
          [path.join(projectRoot, ".claude", "agents"), true],
          [path.join(projectDir, "agents"), true],
        ] as Array<[string, boolean]>)),
  ];
  const agents = new Map<string, { agent: CustomAgent; layer: number }>();
  // Later layers win: the project over the user, .colmena over .claude.
  layers.forEach(([dir, fromProject], layer) => {
    for (const agent of agentsIn(dir, fromProject)) {
      agents.set(agent.name, {
        agent: fromProject && !options.projectTrusted ? { ...agent, model: null, edits: false } : agent,
        layer,
      });
    }
  });
  const ranked = [...agents.values()].sort((a, b) => b.layer - a.layer);
  const kept = new Set(ranked.slice(0, MAX_AGENTS).map(({ agent }) => agent.name));
  return {
    agents: new Map(
      [...agents.values()].filter(({ agent }) => kept.has(agent.name)).map(({ agent }) => [agent.name, agent])
    ),
    dropped: ranked.slice(MAX_AGENTS).map(({ agent }) => agent.name),
  };
}

export { MAX_AGENTS as MAX_CUSTOM_AGENTS };
