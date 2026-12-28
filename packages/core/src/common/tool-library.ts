/**
 * The tool library: connector (MCP) tools are not sent in the request's tool list. The model finds
 * them with ToolSearch and runs them with CallTool, so the list stays the same for the whole session.
 * DeepSeek places the tools between the system prompt and the conversation, and changing the list
 * bills the whole conversation again (measured: about 30 times the cost of that request in a long
 * session; docs/investigacion/trabajos-grandes.md). Codex does the same with OpenAI's deferred tools;
 * DeepSeek has no such feature, so the library lives in Colmena (docs/investigacion/trabajos-grandes-codigo.md).
 *
 * The ranking is adapted from OpenCode's tool search (packages/codemode/src/codemode/tool-runtime.ts,
 * MIT, see NOTICE): field-weighted BM25 (k1 1.2, b 0.75) over the tool's name, its server, its
 * description and its parameter names, a 4+ letter query word also matching longer words it starts
 * with, plural endings folded, and a preference for short names.
 */
import type { ToolDefinition } from "../prompt";

export const TOOL_SEARCH_NAME = "ToolSearch";
export const CALL_TOOL_NAME = "CallTool";
export const DEFAULT_SEARCH_LIMIT = 5;
export const MAX_SEARCH_LIMIT = 20;

type Field = "name" | "server" | "description" | "parameters";
const FIELD_WEIGHTS: Record<Field, number> = { name: 3, server: 2, description: 1, parameters: 0.3 };
const FIELDS = Object.keys(FIELD_WEIGHTS) as Field[];
const K1 = 1.2;
const LENGTH_NORMALIZATION = 0.75;
const BREVITY_BOOST = 0.5;
const PREFIX_WEIGHT = 0.3;

const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });

/** Words split at case changes and non-alphanumerics: `listUserGroups` → list, user, groups. */
function splitWords(text: string): string[] {
  const lower = text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .normalize("NFC")
    .toLowerCase();
  if (/^[\x00-\x7f]*$/.test(lower)) return lower.split(/[^a-z0-9]+/).filter(Boolean);
  return Array.from(segmenter.segment(lower))
    .filter((segment) => segment.isWordLike)
    .flatMap((segment) => segment.segment.split(/[^\p{L}\p{M}\p{N}]+/u))
    .filter(Boolean);
}

/** Plural endings only: `issues` → `issue`, `statuses` → `status`. */
function stem(word: string): string {
  if (word.length > 4 && word.endsWith("ies")) return word.slice(0, -3) + "y";
  if (word.length > 4 && /(?:ss|sh|ch|x|z|us)es$/.test(word)) return word.slice(0, -2);
  if (word.length > 2 && word.endsWith("s") && !/(?:ss|us|is)$/.test(word)) return word.slice(0, -1);
  return word;
}

function searchWords(text: string): string[] {
  return splitWords(text)
    .concat((text.match(/[A-Za-z0-9]*[a-z0-9][A-Z][A-Za-z0-9]*/g) ?? []).map((word) => word.toLowerCase()))
    .map(stem);
}

/** The server and tool parts of an MCP tool name: `mcp__github__create_issue` → github, create_issue. */
export function splitConnectorToolName(name: string): { server: string; tool: string } {
  const match = /^mcp__(.+?)__(.+)$/.exec(name);
  return match ? { server: match[1]!, tool: match[2]! } : { server: "", tool: name };
}

export type LibraryEntry = { name: string; description: string; parameters: unknown };

/** Descriptions come from the connector: kept to a sensible length in what the model reads. */
const MAX_DESCRIPTION_CHARS = 1000;

function entryOf(definition: ToolDefinition): LibraryEntry {
  const description = definition.function.description ?? "";
  return {
    name: definition.function.name,
    description:
      description.length > MAX_DESCRIPTION_CHARS ? `${description.slice(0, MAX_DESCRIPTION_CHARS)}...` : description,
    parameters: definition.function.parameters ?? { type: "object", properties: {} },
  };
}

function fieldsOf(entry: LibraryEntry): Record<Field, string[]> {
  const { server, tool } = splitConnectorToolName(entry.name);
  const properties = (entry.parameters as { properties?: Record<string, unknown> } | undefined)?.properties ?? {};
  return {
    name: searchWords(tool),
    server: searchWords(server),
    description: searchWords(entry.description),
    parameters: searchWords(Object.keys(properties).join(" ")),
  };
}

/**
 * The library entries that best match `query`, in order. A query that is exactly a tool's name
 * returns only that tool. An empty query lists the tools by name.
 */
export function searchTools(
  definitions: readonly ToolDefinition[],
  query: string,
  options: { limit?: number; offset?: number } = {}
): { results: LibraryEntry[]; total: number; nextOffset: number | null } {
  const entries = definitions.map(entryOf);
  const limit = Math.min(Math.max(1, Math.floor(options.limit ?? DEFAULT_SEARCH_LIMIT)), MAX_SEARCH_LIMIT);
  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  const exact = entries.find((entry) => entry.name === query.trim());
  if (exact) return { results: [exact], total: 1, nextOffset: null };

  const terms = searchWords(query);
  let ranked: LibraryEntry[];
  if (terms.length === 0) {
    ranked = [...entries].sort((a, b) => a.name.localeCompare(b.name));
  } else {
    const fields = entries.map(fieldsOf);
    const averageLength = Object.fromEntries(
      FIELDS.map((field) => [field, fields.reduce((sum, item) => sum + item[field].length, 0) / entries.length || 1])
    ) as Record<Field, number>;
    // Field-weighted, length-normalized term frequency of each word in each tool.
    const postings = new Map<string, Map<number, number>>();
    fields.forEach((item, position) => {
      for (const field of FIELDS) {
        const weight =
          FIELD_WEIGHTS[field] /
          (1 - LENGTH_NORMALIZATION + (LENGTH_NORMALIZATION * item[field].length) / averageLength[field]);
        for (const word of item[field]) {
          const posting = postings.get(word) ?? new Map<number, number>();
          posting.set(position, (posting.get(position) ?? 0) + weight);
          postings.set(word, posting);
        }
      }
    });
    const words = [...postings.keys()];
    const scores = new Map<number, number>();
    for (const term of terms) {
      const best = new Map<number, number>();
      const candidates: Array<[string, number]> = [[term, 1]];
      if (term.length >= 4) {
        for (const word of words) if (word !== term && word.startsWith(term)) candidates.push([word, PREFIX_WEIGHT]);
      }
      for (const [word, factor] of candidates) {
        const posting = postings.get(word);
        if (!posting) continue;
        const idf = Math.log(1 + (entries.length - posting.size + 0.5) / (posting.size + 0.5));
        for (const [position, weight] of posting) {
          const score = (factor * idf * weight * (K1 + 1)) / (weight + K1);
          if (score > (best.get(position) ?? 0)) best.set(position, score);
        }
      }
      for (const [position, score] of best) scores.set(position, (scores.get(position) ?? 0) + score);
    }
    ranked = [...scores]
      .map(([position, score]) => ({
        entry: entries[position]!,
        score: score * (1 + BREVITY_BOOST / Math.max(1, fields[position]!.name.length)),
      }))
      .sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name))
      .map(({ entry }) => entry);
  }
  const results = ranked.slice(offset, offset + limit);
  const remaining = ranked.length - offset - results.length;
  return { results, total: ranked.length, nextOffset: remaining > 0 ? offset + results.length : null };
}

/**
 * A short line per connector for the model, sent as a message when the set of connectors changes:
 * `github (12 tools): create_issue, list_pulls, ...`.
 */
export function describeLibrary(definitions: readonly ToolDefinition[]): string {
  const byServer = new Map<string, string[]>();
  for (const definition of definitions) {
    const { server, tool } = splitConnectorToolName(definition.function.name);
    const list = byServer.get(server) ?? [];
    list.push(tool);
    byServer.set(server, list);
  }
  return [...byServer]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([server, tools]) => {
      const sorted = tools.sort();
      const shown = sorted.slice(0, 8).join(", ");
      return `- ${server || "other"} (${tools.length} tool${tools.length === 1 ? "" : "s"}): ${shown}${sorted.length > 8 ? ", ..." : ""}`;
    })
    .join("\n");
}

/** The ToolSearch and CallTool definitions: always in the tool list, so it never changes. */
export function libraryToolDefinitions(): ToolDefinition[] {
  return [
    {
      type: "function",
      function: {
        name: TOOL_SEARCH_NAME,
        description:
          "Search the tool library: the tools of the connected connectors (MCP servers). Returns each match's exact name, description and parameter schema. Use the name and schema with CallTool.",
        parameters: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "What the tool should do, or its exact name. Words such as 'github issue create'.",
            },
            limit: {
              type: "integer",
              description: `How many results, 1 to ${MAX_SEARCH_LIMIT}. Default ${DEFAULT_SEARCH_LIMIT}.`,
            },
            offset: { type: "integer", description: "Skip this many results, to see the next page." },
          },
          required: ["query"],
          additionalProperties: false,
        },
      },
    },
    {
      type: "function",
      function: {
        name: CALL_TOOL_NAME,
        description:
          "Run a tool from the tool library (a connector tool found with ToolSearch). It goes through the same permissions as calling that tool directly.",
        parameters: {
          type: "object",
          properties: {
            name: {
              type: "string",
              description: "The exact tool name returned by ToolSearch, such as mcp__github__create_issue.",
            },
            arguments: {
              type: "object",
              description: "The tool's arguments, following the schema ToolSearch returned.",
            },
          },
          required: ["name", "arguments"],
          additionalProperties: false,
        },
      },
    },
  ];
}

/**
 * A CallTool call rewritten as the connector tool it runs, with the same id, so permissions, hooks,
 * the interface and execution all see the real tool. Only connector tools (`mcp__server__tool`) can
 * be reached this way; anything else is returned unchanged and its CallTool handler reports the error.
 *
 * The rewrite depends only on the call itself, never on which connectors are connected right now:
 * the permission check and the execution rewrite it separately, and a connector that connects in
 * between must not turn a call that was allowed as harmless into a connector call nobody approved.
 * A name that is no connected tool fails at execution as an unknown tool.
 */
export function expandLibraryCall(call: unknown): unknown {
  if (!call || typeof call !== "object") return call;
  const record = call as { id?: unknown; type?: unknown; function?: { name?: unknown; arguments?: unknown } };
  if (record.function?.name !== CALL_TOOL_NAME) return call;
  let parsed: unknown;
  try {
    parsed = JSON.parse(typeof record.function.arguments === "string" ? record.function.arguments : "");
  } catch {
    return call;
  }
  const { name, arguments: args } = (parsed ?? {}) as { name?: unknown; arguments?: unknown };
  if (typeof name !== "string" || !/^mcp__[^\s]+__[^\s]+$/.test(name)) return call;
  // DeepSeek sometimes sends the arguments as a JSON string: read it. Anything that is not an object
  // leaves the call as CallTool, whose handler reports the error, rather than running with no arguments.
  let argumentObject: unknown = args ?? {};
  if (typeof argumentObject === "string") {
    try {
      argumentObject = JSON.parse(argumentObject);
    } catch {
      return call;
    }
  }
  if (!argumentObject || typeof argumentObject !== "object" || Array.isArray(argumentObject)) return call;
  return { ...record, function: { ...record.function, name, arguments: JSON.stringify(argumentObject) } };
}
