/**
 * What the TypeScript compiler can tell the agent without running anything from the project: the
 * type errors an edit just introduced, and what an installed library really exports.
 *
 * The compiler only reads files (sources, tsconfig, declaration files). It never loads project
 * code or tsconfig plugins, so a cloned project cannot make Colmena execute anything through it.
 * The compiler module is passed in, so this file can run in a worker thread or, in tests, inline.
 */
import fs from "fs";
import { readFileInside, readRegularFile } from "./safe-read";
import path from "path";
import type * as TS from "typescript";

export type TsModule = typeof TS;

export type CodeDiagnostic = { line: number; column: number; code: number; message: string };

export type CheckResult =
  | { status: "checked"; introduced: CodeDiagnostic[]; total: number }
  | { status: "skipped"; reason: string };

const TS_FILE = /\.(ts|tsx|mts|cts)$/i;
const JS_FILE = /\.(js|jsx|mjs|cjs)$/i;
const DECLARATION_FILE = /\.d\.[cm]?ts$/i;

/** Files the edit check looks at: TypeScript and JavaScript sources outside node_modules. */
export function isCheckableFile(file: string): boolean {
  if (DECLARATION_FILE.test(file) || /[\\/]node_modules[\\/]/.test(file)) return false;
  return TS_FILE.test(file) || JS_FILE.test(file);
}

function isInside(root: string, file: string): boolean {
  const relative = path.relative(root, file);
  return relative === "" || (!/^\.\.(?:[\\/]|$)/.test(relative) && !path.isAbsolute(relative));
}

/**
 * A file's text, only when it is a regular file: reading a FIFO a command left in the project would
 * block the worker forever (stat does not).
 */
function readRegular(_ts: typeof TS, fileName: string): string | undefined {
  try {
    return readRegularFile(fileName);
  } catch {
    return undefined;
  }
}

/** A path followed through symlinks, or as given when it does not exist. */
function realOrSelf(target: string): string {
  try {
    return fs.realpathSync.native(path.resolve(target));
  } catch {
    return path.resolve(target);
  }
}

/** Nearest tsconfig.json or jsconfig.json from the file's folder up to the project root. */
export function findConfigFile(file: string, projectRoot: string): string | null {
  const root = path.resolve(projectRoot);
  if (!isInside(root, path.resolve(file))) return null;
  for (let dir = path.dirname(path.resolve(file)); ; dir = path.dirname(dir)) {
    for (const name of ["tsconfig.json", "jsconfig.json"]) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) return candidate;
    }
    if (dir === root || !isInside(root, dir) || path.dirname(dir) === dir) return null;
  }
}

type ParsedConfig = { options: TS.CompilerOptions; fileNames: string[]; references: string[] };

function normalize(file: string): string {
  return path.resolve(file).replace(/\\/g, "/");
}

function parseConfig(ts: TsModule, configPath: string): ParsedConfig | null {
  // tsconfig.json and every file it extends are read without waiting on a FIFO.
  const readFile = (fileName: string) => {
    try {
      return readRegularFile(fileName);
    } catch {
      return undefined;
    }
  };
  const read = ts.readConfigFile(configPath, readFile);
  if (read.error || !read.config) return null;
  const host = { ...ts.sys, readFile };
  const parsed = ts.parseJsonConfigFileContent(read.config, host, path.dirname(configPath), undefined, configPath);
  const references = (parsed.projectReferences ?? []).map((reference) =>
    fs.existsSync(reference.path) && fs.statSync(reference.path).isDirectory()
      ? path.join(reference.path, "tsconfig.json")
      : reference.path
  );
  return { options: parsed.options, fileNames: parsed.fileNames.map(normalize), references };
}

function flatten(ts: TsModule, diagnostic: TS.Diagnostic): string {
  return ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n").split("\n")[0].trim();
}

type Service = {
  service: TS.LanguageService;
  options: TS.CompilerOptions;
  roots: Set<string>;
  overrides: Map<string, { text: string; version: number }>;
};

/** Most errors reported for one edit; the first ones are enough to fix the rest. */
export const MAX_REPORTED_DIAGNOSTICS = 10;

export class CodeIntel {
  private readonly services = new Map<string, Service>();
  private overrideCounter = 0;

  constructor(
    private readonly ts: TsModule,
    /** Folder holding the compiler's lib.*.d.ts files. */
    private readonly libDir: string
  ) {}

  /** Config whose program includes the file: the nearest one, or one of its references (solution configs). */
  private configFor(file: string, projectRoot: string): { configPath: string; parsed: ParsedConfig } | null {
    const configPath = findConfigFile(file, projectRoot);
    if (!configPath) return null;
    const parsed = parseConfig(this.ts, configPath);
    if (!parsed) return null;
    const target = normalize(file);
    if (!parsed.fileNames.includes(target)) {
      for (const reference of parsed.references) {
        const child = fs.existsSync(reference) ? parseConfig(this.ts, reference) : null;
        if (child?.fileNames.includes(target)) return { configPath: reference, parsed: child };
      }
    }
    return { configPath, parsed };
  }

  private serviceFor(configPath: string, parsed: ParsedConfig): Service {
    const existing = this.services.get(configPath);
    if (existing) return existing;
    const ts = this.ts;
    const options: TS.CompilerOptions = { ...parsed.options, noEmit: true };
    const entry: Service = {
      service: undefined as unknown as TS.LanguageService,
      options,
      roots: new Set(parsed.fileNames),
      overrides: new Map(),
    };
    const host: TS.LanguageServiceHost = {
      getScriptFileNames: () => [...entry.roots],
      getScriptVersion: (fileName) => {
        const override = entry.overrides.get(normalize(fileName));
        if (override) return `o${override.version}`;
        try {
          return String(fs.statSync(fileName).mtimeMs);
        } catch {
          return "0";
        }
      },
      getScriptSnapshot: (fileName) => {
        const override = entry.overrides.get(normalize(fileName));
        const text = override ? override.text : readRegular(ts, fileName);
        return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text);
      },
      getCurrentDirectory: () => path.dirname(configPath),
      getCompilationSettings: () => options,
      getDefaultLibFileName: (compilerOptions) => path.join(this.libDir, ts.getDefaultLibFileName(compilerOptions)),
      fileExists: ts.sys.fileExists,
      readFile: (fileName) => readRegular(ts, fileName),
      readDirectory: ts.sys.readDirectory,
      directoryExists: ts.sys.directoryExists,
      getDirectories: ts.sys.getDirectories,
      realpath: ts.sys.realpath,
      useCaseSensitiveFileNames: () => ts.sys.useCaseSensitiveFileNames,
    };
    entry.service = ts.createLanguageService(host, ts.createDocumentRegistry());
    this.services.set(configPath, entry);
    return entry;
  }

  private diagnosticsOf(entry: Service, file: string, text: string): TS.Diagnostic[] {
    const key = normalize(file);
    this.overrideCounter += 1;
    entry.overrides.set(key, { text, version: this.overrideCounter });
    try {
      return [...entry.service.getSyntacticDiagnostics(key), ...entry.service.getSemanticDiagnostics(key)];
    } finally {
      entry.overrides.delete(key);
    }
  }

  /**
   * Type errors the change from `before` to `after` introduced in `file`. Errors that were already
   * there are left out, wherever they are: the agent should fix what it broke, not old problems.
   * `before` is null for a new file. Projects without a tsconfig.json or jsconfig.json are skipped,
   * since their compiler settings are unknown and the errors would be guesses.
   */
  checkFile(projectRoot: string, file: string, before: string | null, after: string): CheckResult {
    if (!isCheckableFile(file)) return { status: "skipped", reason: "not a TypeScript or JavaScript source" };
    const found = this.configFor(file, projectRoot);
    if (!found) return { status: "skipped", reason: "no tsconfig.json or jsconfig.json" };
    const entry = this.serviceFor(found.configPath, found.parsed);
    if (JS_FILE.test(file) && !entry.options.checkJs && !/@ts-check\b/.test(after)) {
      return { status: "skipped", reason: "JavaScript without checkJs" };
    }
    entry.roots.add(normalize(file));

    const ts = this.ts;
    const afterDiagnostics = this.diagnosticsOf(entry, file, after);
    const remaining = new Map<string, number>();
    if (before !== null) {
      for (const diagnostic of this.diagnosticsOf(entry, file, before)) {
        const key = `${diagnostic.code}:${flatten(ts, diagnostic)}`;
        remaining.set(key, (remaining.get(key) ?? 0) + 1);
      }
    }
    const introduced: CodeDiagnostic[] = [];
    for (const diagnostic of afterDiagnostics) {
      if (diagnostic.category !== ts.DiagnosticCategory.Error) continue;
      const message = flatten(ts, diagnostic);
      const key = `${diagnostic.code}:${message}`;
      const left = remaining.get(key) ?? 0;
      if (left > 0) {
        remaining.set(key, left - 1);
        continue;
      }
      const position =
        diagnostic.file && diagnostic.start !== undefined
          ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start)
          : { line: 0, character: 0 };
      introduced.push({ line: position.line + 1, column: position.character + 1, code: diagnostic.code, message });
    }
    introduced.sort((a, b) => a.line - b.line || a.column - b.column);
    return { status: "checked", introduced: introduced.slice(0, MAX_REPORTED_DIAGNOSTICS), total: introduced.length };
  }

  /** What an installed JavaScript or TypeScript package exports, or one symbol of it in detail. */
  lookupPackage(projectRoot: string, fromDir: string, name: string, symbolPath?: string): PackageLookup {
    const ts = this.ts;
    const found = findConfigFile(path.join(fromDir, "__colmena__.ts"), projectRoot);
    const parsed = found ? parseConfig(ts, found) : null;
    const options: TS.CompilerOptions = {
      ...(parsed?.options ?? {}),
      noEmit: true,
      skipLibCheck: true,
      allowJs: true,
      maxNodeModuleJsDepth: 1,
    };
    if (!parsed) {
      options.module = ts.ModuleKind.ESNext;
      options.moduleResolution = ts.ModuleResolutionKind.Bundler;
      options.target = ts.ScriptTarget.ESNext;
    }
    const virtual = normalize(path.join(fromDir, "__colmena_lookup__.ts"));
    const source = `import * as __colmena from ${JSON.stringify(name)};\nexport { __colmena };\n`;
    const host = ts.createCompilerHost(options, true);
    const original = { getSourceFile: host.getSourceFile, fileExists: host.fileExists, readFile: host.readFile };
    // Only files that really live in the project, or the compiler's own lib files, are read: a
    // package in node_modules can be a symlink to anywhere (~/.aws in a cloned repository), and this
    // lookup asks no permission.
    const roots = [realOrSelf(projectRoot), realOrSelf(this.libDir)];
    const readable = (fileName: string) => {
      const real = realOrSelf(fileName);
      return roots.some((root) => isInside(root, real));
    };
    host.getSourceFile = (fileName, languageVersion, ...rest) =>
      normalize(fileName) === virtual
        ? ts.createSourceFile(fileName, source, languageVersion, true)
        : readable(fileName)
          ? original.getSourceFile(fileName, languageVersion, ...rest)
          : undefined;
    host.fileExists = (fileName) =>
      normalize(fileName) === virtual || (original.fileExists(fileName) && readable(fileName));
    // The text is read from the opened file, checked to be inside, not from a path checked earlier.
    host.readFile = (fileName) => (normalize(fileName) === virtual ? source : readFileInside(fileName, roots));
    host.getDefaultLibFileName = (compilerOptions) => path.join(this.libDir, ts.getDefaultLibFileName(compilerOptions));
    host.getDefaultLibLocation = () => this.libDir;

    const resolved = ts.resolveModuleName(name, virtual, options, host).resolvedModule;
    if (!resolved) return { found: false };
    const program = ts.createProgram({ rootNames: [virtual], options, host });
    const checker = program.getTypeChecker();
    const sourceFile = program.getSourceFile(virtual);
    const importDeclaration = sourceFile?.statements.find(ts.isImportDeclaration);
    const moduleSymbol = importDeclaration ? checker.getSymbolAtLocation(importDeclaration.moduleSpecifier) : undefined;
    const base = {
      found: true as const,
      version: resolved.packageId?.version,
      entry: resolved.resolvedFileName,
      typed: !resolved.extension.startsWith(".js") && !resolved.extension.startsWith(".mjs"),
    };
    if (!moduleSymbol) return { ...base, exports: [] };

    const exportsOf = (symbol: TS.Symbol): TS.Symbol[] => checker.getExportsOfModule(symbol);
    const describe = (symbol: TS.Symbol): ExportSummary => {
      const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
      const declaration = target.declarations?.[0];
      const type = declaration ? checker.getTypeOfSymbolAtLocation(target, declaration) : undefined;
      return {
        name: symbol.name,
        kind: kindOf(ts, target),
        type: type ? checker.typeToString(type, undefined, ts.TypeFormatFlags.UseFullyQualifiedType) : "",
        deprecated: target.getJsDocTags(checker).some((tag) => tag.name === "deprecated"),
      };
    };

    const topLevel = exportsOf(moduleSymbol).filter((symbol) => symbol.name !== "__esModule");
    if (!symbolPath) return { ...base, exports: topLevel.map(describe) };

    // Walk "z.object" or "Client.prototype.send"-style paths through exports and members.
    const parts = symbolPath.split(".").filter((part) => part && part !== "prototype");
    let current: TS.Symbol | undefined;
    let candidates = topLevel;
    for (const [index, part] of parts.entries()) {
      current = candidates.find((symbol) => symbol.name === part);
      if (!current) {
        return {
          ...base,
          symbol: {
            path: parts.slice(0, index + 1).join("."),
            missing: true,
            similar: similarNames(
              part,
              candidates.map((symbol) => symbol.name)
            ),
          },
        };
      }
      const target = current.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(current) : current;
      const declaration = target.declarations?.[0];
      const children: TS.Symbol[] = [];
      if (target.flags & (ts.SymbolFlags.Module | ts.SymbolFlags.Namespace)) children.push(...exportsOf(target));
      if (declaration) {
        const type = checker.getTypeOfSymbolAtLocation(target, declaration);
        children.push(...type.getProperties());
        if (target.flags & ts.SymbolFlags.Class) {
          const instance = checker.getDeclaredTypeOfSymbol(target);
          children.push(...instance.getProperties());
        }
        if (target.flags & ts.SymbolFlags.Interface || target.flags & ts.SymbolFlags.TypeAlias) {
          children.push(...checker.getDeclaredTypeOfSymbol(target).getProperties());
        }
      }
      candidates = children;
      current = target;
    }
    if (!current) return { ...base, exports: topLevel.map(describe) };
    const declarations = (current.declarations ?? []).slice(0, 3).map((declaration) => {
      const file = declaration.getSourceFile();
      const line = file.getLineAndCharacterOfPosition(declaration.getStart()).line + 1;
      return {
        file: file.fileName,
        line,
        text: clip(declaration.getText(), MAX_DECLARATION_LINES, MAX_DECLARATION_CHARS),
      };
    });
    const documentation = ts.displayPartsToString(current.getDocumentationComment(checker)).trim();
    const tags = current
      .getJsDocTags(checker)
      .map((tag) => `@${tag.name} ${ts.displayPartsToString(tag.text ?? [])}`.trim());
    return {
      ...base,
      symbol: {
        path: parts.join("."),
        missing: false,
        kind: kindOf(ts, current),
        documentation: clip(documentation, 30, 3000),
        tags: tags.slice(0, 10),
        declarations,
        members: [...new Set(candidates.map((symbol) => symbol.name))]
          .filter((member) => !member.startsWith("__"))
          .slice(0, 80),
      },
    };
  }
}

const MAX_DECLARATION_LINES = 80;
const MAX_DECLARATION_CHARS = 6000;

function clip(text: string, maxLines: number, maxChars: number): string {
  let result = text;
  const lines = result.split("\n");
  if (lines.length > maxLines) result = `${lines.slice(0, maxLines).join("\n")}\n…`;
  if (result.length > maxChars) result = `${result.slice(0, maxChars)}…`;
  return result;
}

function kindOf(ts: TsModule, symbol: TS.Symbol): string {
  const flags = symbol.flags;
  if (flags & ts.SymbolFlags.Class) return "class";
  if (flags & ts.SymbolFlags.Function) return "function";
  if (flags & ts.SymbolFlags.Method) return "method";
  if (flags & ts.SymbolFlags.Interface) return "interface";
  if (flags & ts.SymbolFlags.TypeAlias) return "type";
  if (flags & ts.SymbolFlags.Enum) return "enum";
  if (flags & (ts.SymbolFlags.Module | ts.SymbolFlags.Namespace)) return "namespace";
  if (flags & ts.SymbolFlags.Property) return "property";
  if (flags & ts.SymbolFlags.Variable) return "variable";
  return "other";
}

function editDistance(a: string, b: string): number {
  const previous = Array.from({ length: b.length + 1 }, (_value, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const saved = previous[j];
      previous[j] = Math.min(previous[j] + 1, previous[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = saved;
    }
  }
  return previous[b.length];
}

/** Names close to the one asked for: same letters in another case, a substring, or a small typo. */
export function similarNames(wanted: string, names: readonly string[], limit = 8): string[] {
  const lower = wanted.toLowerCase();
  const scored = [...new Set(names)]
    .map((name) => {
      const candidate = name.toLowerCase();
      const distance = editDistance(lower, candidate);
      const contains = candidate.includes(lower) || lower.includes(candidate);
      // A close typo ranks above a mere substring: "parseDat" means parseDate more than parse.
      return { name, score: contains ? Math.min(distance, 2) : distance };
    })
    .filter((item) => item.score <= Math.max(2, Math.floor(wanted.length / 3)))
    .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name));
  return scored.slice(0, limit).map((item) => item.name);
}

export type ExportSummary = { name: string; kind: string; type: string; deprecated: boolean };

export type SymbolDetail =
  | { path: string; missing: true; similar: string[] }
  | {
      path: string;
      missing: false;
      kind: string;
      documentation: string;
      tags: string[];
      declarations: Array<{ file: string; line: number; text: string }>;
      members: string[];
    };

export type PackageLookup =
  | { found: false }
  | {
      found: true;
      version?: string;
      /** File the import resolves to: a declaration file when the package is typed. */
      entry: string;
      typed: boolean;
      exports?: ExportSummary[];
      symbol?: SymbolDetail;
    };

/** Message added to an edit's result. Written for the model, so it stays in English. */
export function formatEditCheckFeedback(file: string, introduced: readonly CodeDiagnostic[], total: number): string {
  const lines = introduced.map((item) => `- ${file}:${item.line}:${item.column} TS${item.code}: ${item.message}`);
  return [
    `Type check: this change introduced ${total} type error(s) in ${file}:`,
    ...lines,
    ...(total > introduced.length ? [`- …and ${total - introduced.length} more.`] : []),
    "Fix them before you go on. If one is about a library's API, check it with LookupLibrary instead of guessing a new name.",
  ].join("\n");
}
