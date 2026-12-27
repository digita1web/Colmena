/**
 * LookupLibrary: what a library the project has installed really provides, so the model checks an
 * API instead of recalling it. JavaScript and TypeScript packages are read through the TypeScript
 * compiler (exact exports, signatures and docs of the installed version); Python packages from the
 * project's virtualenv files. It reads files only: nothing runs and nothing goes over the network.
 */
import fs from "fs";
import path from "path";
import { getCodeIntelClient } from "../common/code-intel-client";
import type { ExportSummary, PackageLookup } from "../common/code-intel";
import { lookupPythonPackage, type PythonLookup } from "../common/python-lookup";
import type { ToolExecutionContext, ToolExecutionResult } from "./executor";

const NAME = "LookupLibrary";
const LOOKUP_TIMEOUT_MS = 30_000;
const MAX_EXPORTS = 150;
const MAX_TYPE_CHARS = 200;

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === "" || (!/^\.\.(?:[\\/]|$)/.test(relative) && !path.isAbsolute(relative));
}

type InstalledPackage = { dir: string; version?: string; readme?: string };

/** node_modules/<name> as Node would find it from `fromDir`, walking up to the filesystem root. */
export function findInstalledNodePackage(fromDir: string, name: string): InstalledPackage | null {
  if (!/^(@[\w.-]+\/)?[\w.-]+$/.test(name)) return null;
  for (let dir = path.resolve(fromDir); ; dir = path.dirname(dir)) {
    const packageDir = path.join(dir, "node_modules", ...name.split("/"));
    const manifest = path.join(packageDir, "package.json");
    if (fs.existsSync(manifest)) {
      let version: string | undefined;
      try {
        const parsed = JSON.parse(fs.readFileSync(manifest, "utf8")) as { version?: unknown };
        if (typeof parsed.version === "string") version = parsed.version;
      } catch {
        // A broken manifest still means the folder is there.
      }
      const readme = ["README.md", "readme.md", "Readme.md", "README"]
        .map((file) => path.join(packageDir, file))
        .find(fs.existsSync);
      return { dir: packageDir, version, readme };
    }
    if (path.dirname(dir) === dir) return null;
  }
}

function clipType(type: string): string {
  const flat = type.replace(/\s+/g, " ");
  return flat.length > MAX_TYPE_CHARS ? `${flat.slice(0, MAX_TYPE_CHARS)}…` : flat;
}

function formatExport(item: ExportSummary): string {
  const deprecated = item.deprecated ? " (deprecated)" : "";
  const type =
    item.type && item.kind !== "namespace" && item.kind !== "interface" && item.kind !== "type"
      ? `: ${clipType(item.type)}`
      : "";
  return `- ${item.name} [${item.kind}]${deprecated}${type}`;
}

/** Text for the model. Written for the model, so it stays in English. */
export function formatNodeLookup(
  name: string,
  symbol: string | undefined,
  installed: InstalledPackage | null,
  lookup: PackageLookup | null,
  relative: (file: string) => string
): string {
  const version = installed?.version ?? (lookup?.found ? lookup.version : undefined);
  const header = `${name}${version ? ` ${version}` : ""} (installed at ${relative(installed?.dir ?? "")})`;
  if (!lookup) {
    return [
      header,
      "Its exports could not be read right now (the type checker is unavailable or took too long).",
      installed?.readme ? `README: ${relative(installed.readme)}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  }
  if (!lookup.found || !lookup.typed) {
    return [
      header,
      `This package ships no type declarations${lookup.found ? `; its entry file is ${relative(lookup.entry)}` : ""}. Read its README${installed?.readme ? ` (${relative(installed.readme)})` : ""} or its source for the API instead of recalling it.`,
    ].join("\n");
  }
  const lines = [header, `Types: ${relative(lookup.entry)}`];
  if (lookup.symbol?.missing) {
    lines.push(
      "",
      `\`${lookup.symbol.path}\` does not exist in this version of ${name}.`,
      lookup.symbol.similar.length > 0 ? `Similar names: ${lookup.symbol.similar.join(", ")}.` : "No similar names.",
      "Do not use a name this lookup did not find."
    );
    return lines.join("\n");
  }
  if (lookup.symbol) {
    const detail = lookup.symbol;
    lines.push("", `${detail.path} [${detail.kind}]`);
    if (detail.documentation) lines.push("", detail.documentation);
    if (detail.tags.length > 0) lines.push("", ...detail.tags);
    for (const declaration of detail.declarations) {
      lines.push("", `${relative(declaration.file)}:${declaration.line}`, "```ts", declaration.text, "```");
    }
    if (detail.members.length > 0) lines.push("", `Members: ${detail.members.join(", ")}`);
    return lines.join("\n");
  }
  const exports = lookup.exports ?? [];
  lines.push("", `Exports (${exports.length}):`, ...exports.slice(0, MAX_EXPORTS).map(formatExport));
  if (exports.length > MAX_EXPORTS)
    lines.push(`- …and ${exports.length - MAX_EXPORTS} more; pass symbol to look one up.`);
  lines.push("", "Pass symbol (for example a function, a class or `Namespace.member`) for its declaration and docs.");
  return lines.join("\n");
}

/** Text for the model. Written for the model, so it stays in English. */
export function formatPythonLookup(
  name: string,
  lookup: Extract<PythonLookup, { found: true }>,
  relative: (file: string) => string
): string {
  const title = lookup.distribution ?? name;
  const lines = [
    `${title}${lookup.version ? ` ${lookup.version}` : ""} (Python, import ${lookup.module}, at ${relative(lookup.location)})`,
  ];
  if (lookup.summary) lines.push(lookup.summary);
  if (lookup.symbol?.missing) {
    lines.push(
      "",
      `\`${lookup.symbol.path}\` is not defined in this version of ${title}.`,
      lookup.symbol.similar.length > 0 ? `Similar names: ${lookup.symbol.similar.join(", ")}.` : "No similar names.",
      "Do not use a name this lookup did not find. It may also be created dynamically; if you think so, read the package source."
    );
  } else if (lookup.symbol) {
    for (const definition of lookup.symbol.definitions) {
      lines.push("", `${relative(definition.file)}:${definition.line}`, "```python", definition.text, "```");
    }
  } else if (lookup.names) {
    lines.push(
      "",
      `Public names: ${lookup.names.join(", ")}`,
      "",
      "Pass symbol for a definition's signature and docstring."
    );
  }
  return lines.join("\n");
}

export async function handleLookupLibraryTool(
  args: Record<string, unknown>,
  context: ToolExecutionContext
): Promise<ToolExecutionResult> {
  const name = typeof args.library === "string" ? args.library.trim() : "";
  const symbol = typeof args.symbol === "string" && args.symbol.trim() ? args.symbol.trim() : undefined;
  if (!name) return { ok: false, name: NAME, error: "library is required." };

  const projectRoot = path.resolve(context.projectRoot);
  let fromDir = projectRoot;
  if (typeof args.path === "string" && args.path.trim()) {
    const target = path.resolve(projectRoot, args.path.trim());
    if (!isInside(projectRoot, target)) return { ok: false, name: NAME, error: "path must be inside the project." };
    fromDir = fs.existsSync(target) && fs.statSync(target).isFile() ? path.dirname(target) : target;
  }
  const relative = (file: string) => {
    const rel = path.relative(projectRoot, file);
    return rel && !/^\.\.(?:[\\/]|$)/.test(rel) && !path.isAbsolute(rel) ? rel.replace(/\\/g, "/") : file;
  };

  const installed = findInstalledNodePackage(fromDir, name);
  if (installed) {
    const client = getCodeIntelClient();
    const lookup = client.available ? await client.lookup(projectRoot, fromDir, name, symbol, LOOKUP_TIMEOUT_MS) : null;
    return {
      ok: true,
      name: NAME,
      output: formatNodeLookup(name, symbol, installed, lookup, relative),
      metadata: { ecosystem: "node", version: installed.version ?? null },
    };
  }

  const python = lookupPythonPackage(projectRoot, fromDir, name, symbol);
  if (python.found) {
    return {
      ok: true,
      name: NAME,
      output: formatPythonLookup(name, python, relative),
      metadata: { ecosystem: "python", version: python.version ?? null },
    };
  }

  return {
    ok: true,
    name: NAME,
    output:
      `"${name}" is not installed where ${relative(fromDir) || "the project"} looks for libraries (no node_modules/${name}, and no Python virtualenv (.venv, venv, env) with it). ` +
      "Do not assume its API from memory. If the project should use it, install it first and look it up again; if it is a standard library module or the project installs packages elsewhere, check its documentation.",
    metadata: { ecosystem: null, version: null },
  };
}
