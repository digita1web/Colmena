/**
 * Front matter (the `---` block at the top of SKILL.md and agent files) read as YAML only.
 *
 * gray-matter picks a parser from the text after the opening `---`: `---js` or `---javascript` runs
 * the block through `eval`, and `---coffee` compiles and runs it. Skills and agents come from the
 * project too, so a repository could run code on the machine the moment Colmena listed its skills.
 * Every language other than YAML is refused here; the caller then treats the file as having no
 * metadata. Never call gray-matter directly.
 */
import matter from "gray-matter";

function refuse(): never {
  throw new Error("Only YAML front matter is supported.");
}

const SAFE_OPTIONS = {
  // Matched by name and alias in gray-matter's engine lookup; anything not listed and not YAML is
  // unknown to it and throws on its own.
  engines: {
    js: refuse,
    javascript: refuse,
    coffee: refuse,
    coffeescript: refuse,
    cson: refuse,
  },
};

export type Frontmatter = { data: Record<string, unknown>; content: string };

/** Parses YAML front matter. Throws for any other language, as for malformed YAML. */
export function parseFrontmatter(text: string): Frontmatter {
  // Passing options also keeps gray-matter's cache, keyed by content alone, out of the way.
  const parsed = matter(text, SAFE_OPTIONS as never);
  return { data: parsed.data as Record<string, unknown>, content: parsed.content };
}

/** Writes `content` back with YAML front matter. */
export function stringifyFrontmatter(content: string, data: Record<string, unknown>): string {
  // gray-matter parses a string argument again before writing it: without the safe options, a body
  // that starts with a second `---js` block would be run here.
  return matter.stringify(content, data, SAFE_OPTIONS as never);
}
