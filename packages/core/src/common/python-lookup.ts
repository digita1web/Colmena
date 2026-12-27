/**
 * What a Python package installed in the project's virtualenv provides, read straight from its
 * files: version from the dist-info metadata, names from __all__ or the top-level definitions, and
 * a definition's signature and docstring. Nothing is imported or executed: running the project's
 * interpreter would run code a cloned project controls.
 */
import fs from "fs";
import path from "path";
import { similarNames } from "./code-intel";

const VIRTUALENV_DIRS = [".venv", "venv", "env"];
const MAX_FILES = 600;
const MAX_FILE_BYTES = 1_000_000;

/** site-packages folders of the virtualenvs inside the folder or its parents up to the project root. */
export function findSitePackages(projectRoot: string, fromDir: string): string[] {
  const root = path.resolve(projectRoot);
  const result: string[] = [];
  for (let dir = path.resolve(fromDir); ; dir = path.dirname(dir)) {
    for (const name of VIRTUALENV_DIRS) {
      const venv = path.join(dir, name);
      const windows = path.join(venv, "Lib", "site-packages");
      if (fs.existsSync(windows)) result.push(windows);
      const lib = path.join(venv, "lib");
      let entries: string[] = [];
      try {
        entries = fs.readdirSync(lib);
      } catch {
        // Not a virtualenv.
      }
      for (const entry of entries) {
        const site = path.join(lib, entry, "site-packages");
        if (/^python\d/.test(entry) && fs.existsSync(site)) result.push(site);
      }
    }
    if (dir === root || path.dirname(dir) === dir || /^\.\.(?:[\\/]|$)/.test(path.relative(root, dir))) break;
  }
  return result;
}

/** PEP 503 normalization: "Foo_Bar.baz" and "foo-bar-baz" name the same distribution. */
function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, "-");
}

/**
 * The project folder, followed through symlinks, while a lookup runs. A file inside the virtualenv
 * can be a symlink to anywhere (~/.aws/credentials in a cloned repository), and reading it here
 * needs no permission: only files that really live in the project are read.
 */
let readableRoot: string | null = null;

function insideReadableRoot(file: string): boolean {
  if (readableRoot === null) return false;
  try {
    const relative = path.relative(readableRoot, fs.realpathSync(file));
    return relative === "" || (!/^\.\.(?:[\\/]|$)/.test(relative) && !path.isAbsolute(relative));
  } catch {
    return false;
  }
}

function readText(file: string): string | null {
  try {
    if (!insideReadableRoot(file)) return null;
    if (fs.statSync(file).size > MAX_FILE_BYTES) return null;
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

type Distribution = { name: string; version: string; summary: string; topLevel: string[] };

function readDistribution(site: string, infoDir: string): Distribution | null {
  const metadata = readText(path.join(site, infoDir, "METADATA"));
  if (metadata === null) return null;
  const field = (key: string) => new RegExp(`^${key}:\\s*(.+)$`, "m").exec(metadata)?.[1]?.trim() ?? "";
  const topLevel = (readText(path.join(site, infoDir, "top_level.txt")) ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (topLevel.length === 0) {
    // Newer build backends leave out top_level.txt: the RECORD lists the installed files instead.
    const record = readText(path.join(site, infoDir, "RECORD")) ?? "";
    for (const line of record.split(/\r?\n/)) {
      const first = line.split(",")[0].split("/")[0];
      if (first && !first.endsWith(".dist-info") && !first.startsWith("__") && !first.endsWith(".pth")) {
        const module = first.replace(/\.py$/, "");
        if (!topLevel.includes(module) && /^[A-Za-z_]\w*$/.test(module)) topLevel.push(module);
      }
    }
  }
  return { name: field("Name"), version: field("Version"), summary: field("Summary"), topLevel };
}

export type PythonLookup =
  | { found: false }
  | {
      found: true;
      distribution?: string;
      version?: string;
      summary?: string;
      module: string;
      location: string;
      names?: string[];
      symbol?:
        | { path: string; missing: true; similar: string[] }
        | { path: string; missing: false; definitions: Array<{ file: string; line: number; text: string }> };
    };

/** The import location of `module` in a site-packages folder: a package folder or a single file. */
function moduleLocation(site: string, module: string): string | null {
  const dir = path.join(site, module);
  if (fs.existsSync(path.join(dir, "__init__.py")) || fs.existsSync(path.join(dir, "__init__.pyi"))) return dir;
  if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) return dir; // namespace package
  for (const extension of [".pyi", ".py"]) if (fs.existsSync(dir + extension)) return dir + extension;
  return null;
}

function listSourceFiles(location: string): string[] {
  if (!fs.statSync(location).isDirectory()) return [location];
  const files: string[] = [];
  const stack = [location];
  while (stack.length > 0 && files.length < MAX_FILES) {
    const dir = stack.pop() as string;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (entry.name !== "__pycache__" && entry.name !== "tests") stack.push(path.join(dir, entry.name));
      } else if (/\.pyi?$/.test(entry.name)) files.push(path.join(dir, entry.name));
    }
  }
  // Stubs describe the API more precisely than the implementation, so they come first.
  return files.sort((a, b) => Number(b.endsWith(".pyi")) - Number(a.endsWith(".pyi")) || a.length - b.length);
}

function topLevelNames(location: string): string[] {
  const init = fs.statSync(location).isDirectory()
    ? (readText(path.join(location, "__init__.pyi")) ?? readText(path.join(location, "__init__.py")) ?? "")
    : (readText(location) ?? "");
  const all = /^__all__\s*(?::[^=]+)?=\s*[[(]([\s\S]*?)[\])]/m.exec(init);
  if (all) return [...all[1].matchAll(/["']([^"']+)["']/g)].map((match) => match[1]);
  const names = new Set<string>();
  for (const match of init.matchAll(/^(?:async\s+def|def|class)\s+([A-Za-z_]\w*)/gm)) names.add(match[1]);
  for (const match of init.matchAll(/^from\s+\S+\s+import\s+\(?([^)\n]+)/gm)) {
    for (const part of match[1].split(",")) {
      const name = part
        .trim()
        .split(/\s+as\s+/)
        .pop()
        ?.trim();
      if (name && /^[A-Za-z_]\w*$/.test(name)) names.add(name);
    }
  }
  if (fs.statSync(location).isDirectory()) {
    for (const entry of fs.readdirSync(location)) {
      const module = entry.replace(/\.pyi?$/, "");
      if (!module.startsWith("_") && (entry !== module || fs.existsSync(path.join(location, entry, "__init__.py"))))
        names.add(module);
    }
  }
  return [...names].filter((name) => !name.startsWith("_")).sort();
}

/** A def or class with its signature and the start of its docstring. */
function definitionAt(lines: string[], start: number): string {
  const out: string[] = [];
  let index = start;
  // Signature: until the line that ends the header with ":".
  for (; index < lines.length && out.length < 20; index += 1) {
    out.push(lines[index]);
    if (/\)\s*(->[^:]+)?:\s*(#.*)?$|^\s*class\s+\w+\s*:|:\s*(#.*)?$/.test(lines[index]) && !/,\s*$/.test(lines[index]))
      break;
  }
  const docStart = index + 1;
  const docLine = lines[docStart] ?? "";
  if (/^\s*[rRuU]?("""|''')/.test(docLine)) {
    const quote = docLine.includes('"""') ? '"""' : "'''";
    for (let doc = docStart; doc < lines.length && doc < docStart + 25; doc += 1) {
      out.push(lines[doc]);
      if (doc === docStart ? lines[doc].split(quote).length > 2 : lines[doc].includes(quote)) break;
    }
  }
  return out.join("\n");
}

function findDefinitions(location: string, symbolPath: string): Array<{ file: string; line: number; text: string }> {
  const parts = symbolPath.split(".").filter(Boolean);
  const name = parts[parts.length - 1];
  const pattern = new RegExp(
    `^\\s*(?:async\\s+def|def|class)\\s+${name.replace(/[^\w]/g, "")}\\b|^${name.replace(/[^\w]/g, "")}\\s*(?::[^=]+)?=`
  );
  const hints = parts.slice(0, -1).map((part) => part.toLowerCase());
  const results: Array<{ file: string; line: number; text: string; score: number }> = [];
  for (const file of listSourceFiles(location)) {
    const text = readText(file);
    if (text === null) continue;
    const lines = text.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      if (!pattern.test(lines[index])) continue;
      const lower = file.toLowerCase();
      const score = hints.filter((hint) => lower.includes(hint)).length + (file.endsWith(".pyi") ? 0.5 : 0);
      results.push({ file, line: index + 1, text: definitionAt(lines, index), score });
      if (results.length >= 20) break;
    }
  }
  return results
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(({ file, line, text }) => ({ file, line, text }));
}

function allDefinedNames(location: string): string[] {
  const names = new Set<string>();
  for (const file of listSourceFiles(location).slice(0, 200)) {
    const text = readText(file) ?? "";
    for (const match of text.matchAll(/^\s*(?:async\s+def|def|class)\s+([A-Za-z_]\w*)/gm)) names.add(match[1]);
  }
  return [...names];
}

/** Looks up `name` (a distribution such as "Pillow" or an import name such as "PIL") and optionally a symbol in it. */
export function lookupPythonPackage(
  projectRoot: string,
  fromDir: string,
  name: string,
  symbolPath: string | undefined
): PythonLookup {
  try {
    readableRoot = fs.realpathSync(path.resolve(projectRoot));
  } catch {
    readableRoot = path.resolve(projectRoot);
  }
  try {
    return lookupInSitePackages(projectRoot, fromDir, name, symbolPath);
  } finally {
    readableRoot = null;
  }
}

function lookupInSitePackages(
  projectRoot: string,
  fromDir: string,
  name: string,
  symbolPath: string | undefined
): PythonLookup {
  const wanted = normalizeName(name);
  const [first, ...rest] = name.split(".");
  for (const site of findSitePackages(projectRoot, fromDir)) {
    let entries: string[] = [];
    try {
      entries = fs.readdirSync(site);
    } catch {
      continue;
    }
    let distribution: Distribution | null = null;
    for (const entry of entries.filter((item) => item.endsWith(".dist-info"))) {
      const candidate = readDistribution(site, entry);
      if (!candidate) continue;
      if (normalizeName(candidate.name) === wanted || candidate.topLevel.includes(first)) {
        distribution = candidate;
        break;
      }
    }
    const module =
      distribution && normalizeName(distribution.name) === wanted ? (distribution.topLevel[0] ?? first) : first;
    const location = moduleLocation(site, module);
    if (!location && !distribution) continue;
    const base = {
      found: true as const,
      distribution: distribution?.name,
      version: distribution?.version,
      summary: distribution?.summary,
      module,
      location: location ?? site,
    };
    if (!location) return base;
    const symbol = [...rest, ...(symbolPath ? symbolPath.split(".") : [])].join(".");
    if (!symbol) return { ...base, names: topLevelNames(location).slice(0, 150) };
    const definitions = findDefinitions(location, symbol);
    if (definitions.length > 0) return { ...base, symbol: { path: symbol, missing: false, definitions } };
    const last = symbol.split(".").pop() ?? symbol;
    return { ...base, symbol: { path: symbol, missing: true, similar: similarNames(last, allDefinedNames(location)) } };
  }
  return { found: false };
}
