/**
 * What a click on a tool's input/output box opens in VS Code: the file an edit changed as a diff of
 * the whole file (before and after), a new file against nothing, the file a read looked at, or the
 * full command and output in a read-only tab. Pure, so it can be tested without VS Code.
 */
import * as path from "path";

export type ToolTab =
  | { kind: "file"; path: string; line: number }
  | { kind: "diff"; title: string; fileName: string; before: string; afterPath?: string; after?: string }
  | { kind: "text"; title: string; content: string; language: string };

type ToolMessage = {
  role: string;
  content: string | null;
  meta?: { function?: unknown; paramsMd?: unknown } | null;
};

function parseJson(value: unknown): Record<string, unknown> {
  if (typeof value !== "string") return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function text(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return "";
  return JSON.stringify(value, null, 2);
}

function occurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  for (let index = haystack.indexOf(needle); index !== -1; index = haystack.indexOf(needle, index + needle.length))
    count += 1;
  return count;
}

export function planToolTab(
  message: ToolMessage,
  readFile: (filePath: string) => string | null,
  labels: { output: (tool: string) => string; diff: (file: string) => string; snippet: (file: string) => string }
): ToolTab | null {
  if (message.role !== "tool") return null;
  const result = parseJson(message.content);
  const fn = (message.meta?.function && typeof message.meta.function === "object" ? message.meta.function : {}) as {
    name?: unknown;
    arguments?: unknown;
  };
  const args = parseJson(fn.arguments);
  const name = text(result.name ?? fn.name).toLowerCase() || "tool";
  const metadata = (result.metadata && typeof result.metadata === "object" ? result.metadata : {}) as Record<
    string,
    unknown
  >;
  const filePath = typeof metadata.file_path === "string" ? metadata.file_path : text(args.file_path);

  if (name === "edit" && filePath && path.isAbsolute(filePath) && result.ok === true) {
    const oldText = text(args.old_string);
    const newText = text(args.new_string);
    const current = readFile(filePath);
    const base = path.basename(filePath);
    // The whole file before the edit, rebuilt from the file as it is now, when that is unambiguous.
    if (current !== null && newText && oldText !== newText) {
      const count = occurrences(current, newText);
      if (count === 1 || (args.replace_all === true && count > 0))
        return {
          kind: "diff",
          title: labels.diff(base),
          fileName: base,
          before: current.split(newText).join(oldText),
          afterPath: filePath,
        };
    }
    return { kind: "diff", title: labels.snippet(base), fileName: base, before: oldText, after: newText };
  }

  if (name === "write" && filePath && path.isAbsolute(filePath) && result.ok === true) {
    if (metadata.type === "create")
      return {
        kind: "diff",
        title: labels.diff(path.basename(filePath)),
        fileName: path.basename(filePath),
        before: "",
        afterPath: filePath,
      };
    return { kind: "file", path: filePath, line: 1 };
  }

  if ((name === "read" || name === "readimage") && filePath && path.isAbsolute(filePath)) {
    const offset = Number(args.offset);
    return { kind: "file", path: filePath, line: Number.isFinite(offset) && offset > 0 ? Math.floor(offset) : 1 };
  }

  const output = text(result.ok === false && result.error ? result.error : result.output);
  if (name === "bash") {
    const command = text(args.command);
    return {
      kind: "text",
      title: labels.output("Bash"),
      content: `$ ${command}\n\n${output}`,
      language: "shellscript",
    };
  }
  const params = text(message.meta?.paramsMd);
  return {
    kind: "text",
    title: labels.output(text(result.name) || name),
    content: params ? `${params}\n\n${output}` : output,
    language: "plaintext",
  };
}
