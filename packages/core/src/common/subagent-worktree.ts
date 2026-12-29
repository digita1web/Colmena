/**
 * A worktree of its own for a "work" subagent in the background, so it edits while the agent keeps
 * working without touching the same files. Its changes come back file by file when it finishes.
 *
 * Creating and cleaning up the worktree adapts Gemini CLI's worktree service
 * (packages/core/src/services/worktreeService.ts, Apache-2.0, see NOTICE), with two changes: it lives
 * outside the project, in the sandbox's state folder, and it is detached (no branch is created in the
 * user's repository). The starting point is the project as it is now, uncommitted changes and new files
 * included: `git stash create` (which touches neither the folder nor the stash list) plus the new files,
 * added through a temporary index. Merging back uses `git merge-file` on each file, because
 * `git apply --3way` refuses a folder with uncommitted changes. Both were tried first in
 * docs/investigacion/pruebas/subagentes-fase0.ts.
 *
 * These git commands run outside the sandbox, on the user's repository, so git is kept from running
 * programs: no hooks, no fsmonitor, no transport. A repository with filters configured (filter.*, as
 * Git LFS sets) gets no worktree: filters run when files are hashed or checked out.
 */
import { spawnSync, type SpawnSyncReturns } from "child_process";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { childProcessEnv } from "./child-env";
import { resolveExecutable } from "./executable";
import { PROTECTED_PROJECT_PATHS } from "./sandbox";

export type SubagentWorktree = {
  /** The repository's top folder. */
  repoRoot: string;
  /** The worktree's top folder. */
  worktree: string;
  /** The project's folder inside the worktree (the project may be a subfolder of the repository). */
  projectPath: string;
  /** The commit the worktree started from. */
  base: string;
  /** node_modules linked from the project, left out of the changes. */
  linkedPaths: string[];
};

const GIT_GUARDS = ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "protocol.allow=never"];

function git(
  cwd: string,
  args: string[],
  options: { input?: string; env?: Record<string, string>; binary?: boolean } = {}
): SpawnSyncReturns<string | Buffer> {
  return spawnSync(resolveExecutable("git", cwd), ["-C", cwd, ...GIT_GUARDS, ...args], {
    encoding: options.binary ? "buffer" : "utf8",
    input: options.input,
    maxBuffer: 64 * 1024 * 1024,
    timeout: 60_000,
    env: childProcessEnv(process.env, {
      GIT_NO_LAZY_FETCH: "1",
      GIT_TERMINAL_PROMPT: "0",
      GIT_CONFIG_NOSYSTEM: "1",
      ...options.env,
    }),
  });
}

function text(result: SpawnSyncReturns<string | Buffer>): string {
  return typeof result.stdout === "string" ? result.stdout : result.stdout.toString("utf8");
}

/**
 * Whether any attributes file git reads for this repository assigns a filter (`filter=...`). Only
 * then does git run a filter driver; one that is merely configured, as Git LFS installs itself
 * globally, runs for nothing else. Read: every .gitattributes in the repository (tracked or new), the
 * repository's info/attributes, and the user's own attributes file.
 */
function assignsFilters(repoRoot: string): boolean {
  const files = text(
    git(repoRoot, ["ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", ":(glob)**/.gitattributes"])
  )
    .split("\0")
    .filter(Boolean)
    .map((file) => path.join(repoRoot, file));
  const gitDir = text(git(repoRoot, ["rev-parse", "--git-common-dir"])).trim();
  if (gitDir) files.push(path.join(path.resolve(repoRoot, gitDir), "info", "attributes"));
  const configured = text(git(repoRoot, ["config", "--get", "core.attributesFile"])).trim();
  const home = process.env.HOME ?? process.env.USERPROFILE ?? "";
  if (configured) files.push(configured.startsWith("~/") ? path.join(home, configured.slice(2)) : configured);
  files.push(path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), "git", "attributes"));
  return files.some((file) => {
    try {
      return /(^|\s)filter=\S/m.test(fs.readFileSync(file, "utf8"));
    } catch {
      return false;
    }
  });
}

/** Creates the worktree, or says why it cannot (not a repository, filters configured, git failed). */
export function createSubagentWorktree(
  projectRoot: string,
  parentDir: string
): { ok: true; worktree: SubagentWorktree } | { ok: false; reason: string } {
  const top = git(projectRoot, ["rev-parse", "--show-toplevel"]);
  if (top.status !== 0) return { ok: false, reason: "the project is not a Git repository" };
  const repoRoot = fs.realpathSync.native(text(top).trim());
  const relative = path.relative(repoRoot, fs.realpathSync.native(projectRoot));
  if (git(repoRoot, ["rev-parse", "--verify", "HEAD"]).status !== 0) {
    return { ok: false, reason: "the repository has no commit yet" };
  }
  if (assignsFilters(repoRoot)) {
    return { ok: false, reason: "the repository uses Git filters (such as Git LFS), which Colmena does not run" };
  }

  // The project as it is now: uncommitted changes (stash create), then new files that are not ignored.
  let base = text(git(repoRoot, ["stash", "create"])).trim();
  if (!base) base = text(git(repoRoot, ["rev-parse", "HEAD"])).trim();
  const untracked = text(git(repoRoot, ["ls-files", "--others", "--exclude-standard", "-z"]))
    .split("\0")
    .filter(Boolean);
  fs.mkdirSync(parentDir, { recursive: true, mode: 0o700 });
  if (untracked.length > 0) {
    const index = path.join(parentDir, `index-${crypto.randomBytes(6).toString("hex")}`);
    const env = {
      GIT_INDEX_FILE: index,
      GIT_AUTHOR_NAME: "Colmena",
      GIT_AUTHOR_EMAIL: "colmena@localhost",
      GIT_COMMITTER_NAME: "Colmena",
      GIT_COMMITTER_EMAIL: "colmena@localhost",
    };
    try {
      if (git(repoRoot, ["read-tree", base], { env }).status !== 0)
        return { ok: false, reason: "git read-tree failed" };
      if (git(repoRoot, ["add", "--", ...untracked], { env }).status !== 0)
        return { ok: false, reason: "git add failed" };
      const tree = text(git(repoRoot, ["write-tree"], { env })).trim();
      const commit = git(repoRoot, ["commit-tree", tree, "-p", base, "-m", "Colmena: the project for a subagent"], {
        env,
      });
      if (commit.status !== 0) return { ok: false, reason: "git commit-tree failed" };
      base = text(commit).trim();
    } finally {
      fs.rmSync(index, { force: true });
    }
  }

  const worktree = path.join(parentDir, `sub-${crypto.randomBytes(6).toString("hex")}`);
  const added = git(repoRoot, ["worktree", "add", "--detach", worktree, base]);
  if (added.status !== 0) return { ok: false, reason: `git worktree add failed: ${String(added.stderr).trim()}` };
  const projectPath = path.join(worktree, relative);
  const linkedPaths: string[] = [];
  // Dependencies are not in the repository: the worktree reads the project's own (tests need them).
  const modules = path.join(projectRoot, "node_modules");
  if (fs.existsSync(modules) && !fs.existsSync(path.join(projectPath, "node_modules"))) {
    fs.symlinkSync(modules, path.join(projectPath, "node_modules"), "junction");
    linkedPaths.push(path.join(relative, "node_modules").split(path.sep).join("/"));
  }
  return { ok: true, worktree: { repoRoot, worktree, projectPath, base, linkedPaths } };
}

export type WorktreeMerge =
  | { ok: true; writes: Array<{ file: string; content: Buffer | null }> }
  | { ok: false; conflicts: string[] };

const isBinary = (content: Buffer | null) => content !== null && content.includes(0);
const same = (a: Buffer | null, b: Buffer | null) => (a === null ? b === null : b !== null && a.equals(b));

function readFile(file: string): Buffer | null | "link" {
  try {
    const stats = fs.lstatSync(file);
    if (stats.isSymbolicLink()) return "link";
    return stats.isFile() ? fs.readFileSync(file) : null;
  } catch {
    return null;
  }
}

/**
 * What the subagent changed, merged with what the project has now, file by file. Nothing is written:
 * one file that cannot merge cleanly (both changed the same lines, a binary both changed, a link)
 * makes the whole merge a conflict.
 */
export function planWorktreeMerge(worktree: SubagentWorktree): WorktreeMerge {
  // The git commands below run outside the sandbox on the subagent's worktree. One that assigns a
  // filter in its own .gitattributes would make them run that filter driver: refused before touching it.
  if (assignsFilters(worktree.worktree)) return { ok: false, conflicts: [".gitattributes (assigns a Git filter)"] };
  const changed = text(git(worktree.worktree, ["diff", "--name-only", "-z", worktree.base])).split("\0");
  const added = text(git(worktree.worktree, ["ls-files", "--others", "--exclude-standard", "-z"])).split("\0");
  const files = [...new Set([...changed, ...added])].filter((file) => file && !worktree.linkedPaths.includes(file));
  const writes: Array<{ file: string; content: Buffer | null }> = [];
  const conflicts: string[] = [];
  const realRoot = fs.realpathSync.native(worktree.repoRoot);
  for (const file of files) {
    // Files that make git, an editor or a tool run programs are never brought back, whatever the
    // sandbox let happen in the worktree: .git, .vscode, .envrc, .husky and the like, at any depth.
    if (isProtectedName(file)) {
      conflicts.push(file);
      continue;
    }
    // Colmena writes the result outside the sandbox: a folder of the project that is a link pointing
    // elsewhere must not carry the write out of the repository.
    if (!insideRepository(realRoot, path.join(worktree.repoRoot, file))) {
      conflicts.push(file);
      continue;
    }
    const shown = git(worktree.repoRoot, ["cat-file", "blob", `${worktree.base}:${file}`], { binary: true });
    const base = shown.status === 0 ? (shown.stdout as Buffer) : null;
    const theirs = readFile(path.join(worktree.worktree, file));
    const ours = readFile(path.join(worktree.repoRoot, file));
    if (theirs === "link" || ours === "link") {
      conflicts.push(file);
      continue;
    }
    if (same(ours, theirs)) continue;
    if (same(ours, base)) {
      writes.push({ file, content: theirs });
      continue;
    }
    if (ours === null || theirs === null || base === null || isBinary(ours) || isBinary(theirs) || isBinary(base)) {
      conflicts.push(file);
      continue;
    }
    const scratch = fs.mkdtempSync(path.join(path.dirname(worktree.worktree), "merge-"));
    try {
      const [oursFile, baseFile, theirsFile] = ["ours", "base", "theirs"].map((name) => path.join(scratch, name));
      fs.writeFileSync(oursFile!, ours);
      fs.writeFileSync(baseFile!, base);
      fs.writeFileSync(theirsFile!, theirs);
      const merged = spawnSync(resolveExecutable("git"), ["merge-file", "-p", oursFile!, baseFile!, theirsFile!], {
        maxBuffer: 64 * 1024 * 1024,
        env: childProcessEnv(process.env, { GIT_CONFIG_NOSYSTEM: "1" }),
      });
      if (merged.status === 0) writes.push({ file, content: merged.stdout });
      else conflicts.push(file);
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  }
  return conflicts.length > 0 ? { ok: false, conflicts } : { ok: true, writes };
}

const PROTECTED_NAMES = new Set(PROTECTED_PROJECT_PATHS.map((name) => name.toLowerCase()));

function isProtectedName(file: string): boolean {
  const parts = file.split("/").map((part) => part.toLowerCase());
  return parts.some((part) => part === ".git" || PROTECTED_NAMES.has(part) || part.endsWith(".code-workspace"));
}

/**
 * Writes (or, with null, deletes) one merged file in the repository. A command still running in the
 * project could swap a folder for a link between the merge plan and this write: every folder on the
 * way is checked to be a real folder inside the repository right before, and the file itself is opened
 * without following a link.
 */
export function applyWorktreeWrite(repoRoot: string, file: string, content: Buffer | null): void {
  const realRoot = fs.realpathSync.native(repoRoot);
  const parts = file.split("/").filter(Boolean);
  if (parts.length === 0 || parts.some((part) => part === ".." || part === "."))
    throw new Error(`Refused path: ${file}`);
  let current = realRoot;
  for (const part of parts.slice(0, -1)) {
    current = path.join(current, part);
    let stats: fs.Stats | null = null;
    try {
      stats = fs.lstatSync(current);
    } catch {
      stats = null;
    }
    if (stats === null) {
      if (content === null) return;
      fs.mkdirSync(current);
      continue;
    }
    if (stats.isSymbolicLink() || !stats.isDirectory())
      throw new Error(`Refused: ${file} goes through a link or a file`);
  }
  const target = path.join(current, parts[parts.length - 1]!);
  if (content === null) {
    const stats = fs.lstatSync(target, { throwIfNoEntry: false });
    if (stats && !stats.isDirectory()) fs.unlinkSync(target);
    return;
  }
  const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | (fs.constants.O_NOFOLLOW ?? 0);
  const fd = fs.openSync(target, flags, 0o644);
  try {
    fs.writeFileSync(fd, content);
  } finally {
    fs.closeSync(fd);
  }
}

function insideRepository(realRoot: string, target: string): boolean {
  let existing = path.dirname(target);
  while (!fs.existsSync(existing) && path.dirname(existing) !== existing) existing = path.dirname(existing);
  let real: string;
  try {
    real = fs.realpathSync.native(existing);
  } catch {
    return false;
  }
  const relative = path.relative(realRoot, real);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

/** Whether the subagent changed anything in its worktree. */
export function worktreeHasChanges(worktree: SubagentWorktree): boolean {
  const merge = planWorktreeMerge(worktree);
  return !merge.ok || merge.writes.length > 0;
}

/** Removes the worktree (detached: no branch to delete). False when git could not. */
export function removeSubagentWorktree(worktree: SubagentWorktree): boolean {
  for (const linked of worktree.linkedPaths) fs.rmSync(path.join(worktree.worktree, linked), { force: true });
  return git(worktree.repoRoot, ["worktree", "remove", "--force", worktree.worktree]).status === 0;
}
