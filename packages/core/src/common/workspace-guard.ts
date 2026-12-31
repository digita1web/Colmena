/**
 * Workspace guard: photographs the project before a read-only subagent runs and puts back anything
 * it changed. The photo is a Git tree kept in a repository of Colmena's own (never the project's),
 * so it works in any folder, respects the project's .gitignore and leaves its Git state untouched.
 */
import { execFile } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { resolveExecutable } from "./executable";

/** Folders that are generated or too large to restore; changes there are neither tracked nor undone. */
const EXCLUDED = [
  ".git/",
  ".colmena/",
  ".deepcode/",
  "node_modules/",
  "dist/",
  "build/",
  "out/",
  "coverage/",
  ".next/",
  ".turbo/",
  ".cache/",
  "target/",
  ".venv/",
  "venv/",
  "__pycache__/",
  ".pytest_cache/",
  ".mypy_cache/",
  ".ruff_cache/",
];

/** Larger files are left out of the photo: a project rarely keeps them in its source. */
const MAX_FILE_BYTES = 5 * 1024 * 1024;

/**
 * Each Git call gives up after this long. The photo runs before and after every command, so a project
 * too large to photograph quickly (a home folder opened as the project) is left unguarded instead of
 * stalling the subagent. The calls never block the process: the stop button keeps working meanwhile.
 */
const GIT_TIMEOUT_MS = 15_000;

export type GuardChange = { path: string; change: "added" | "modified" | "deleted" };

/**
 * Whether a folder can be photographed: not the home folder, nor a folder that contains it (or the
 * filesystem root). Those hold the user's whole life, not a project, and photographing them takes
 * minutes on every command.
 */
export function isGuardableRoot(projectRoot: string, home = os.homedir()): boolean {
  const root = path.resolve(projectRoot);
  if (root === path.parse(root).root) return false;
  const relative = path.relative(root, path.resolve(home));
  return relative.startsWith("..") || path.isAbsolute(relative);
}

export class WorkspaceGuard {
  private readonly gitDir: string;
  private readonly indexFile: string;

  constructor(
    private readonly projectRoot: string,
    storageDir: string
  ) {
    this.gitDir = path.join(storageDir, "workspace-guard.git");
    this.indexFile = path.join(this.gitDir, "colmena-index");
  }

  private git(args: string[]): Promise<{ ok: boolean; stdout: string }> {
    return new Promise((resolve) => {
      execFile(
        resolveExecutable("git", this.projectRoot),
        [
          `--git-dir=${this.gitDir}`,
          `--work-tree=${this.projectRoot}`,
          "-c",
          "core.autocrlf=false",
          "-c",
          "core.fsmonitor=false",
          ...args,
        ],
        {
          cwd: this.projectRoot,
          encoding: "utf8",
          maxBuffer: 64 * 1024 * 1024,
          timeout: GIT_TIMEOUT_MS,
          killSignal: "SIGKILL",
          env: { ...process.env, GIT_INDEX_FILE: this.indexFile, GIT_TERMINAL_PROMPT: "0" },
        },
        (error, stdout) => resolve({ ok: !error, stdout: stdout ?? "" })
      );
    });
  }

  private async ensureRepository(): Promise<boolean> {
    if (!fs.existsSync(path.join(this.gitDir, "HEAD"))) {
      fs.mkdirSync(this.gitDir, { recursive: true });
      if (!(await this.git(["init", "--quiet"])).ok) return false;
    }
    fs.mkdirSync(path.join(this.gitDir, "info"), { recursive: true });
    fs.writeFileSync(path.join(this.gitDir, "info", "exclude"), `${EXCLUDED.join("\n")}\n`);
    return true;
  }

  /** A tree of the project as it is now, or null when Git is not available or took too long. */
  async snapshot(): Promise<string | null> {
    try {
      if (!(await this.ensureRepository())) return null;
      const large = await this.largeFiles();
      if (!(await this.git(["add", "--all", ".", ...large.map((file) => `:(exclude)${file}`)])).ok) return null;
      const tree = await this.git(["write-tree"]);
      return tree.ok ? tree.stdout.trim() : null;
    } catch {
      return null;
    }
  }

  /** Files that differ between two snapshots. */
  async changes(before: string, after: string): Promise<GuardChange[]> {
    if (before === after) return [];
    const diff = await this.git(["diff-tree", "-r", "--no-renames", "--name-status", "-z", before, after]);
    if (!diff.ok) return [];
    const parts = diff.stdout.split("\0").filter(Boolean);
    const result: GuardChange[] = [];
    for (let index = 0; index + 1 < parts.length; index += 2) {
      const status = parts[index];
      const file = parts[index + 1];
      result.push({ path: file, change: status === "A" ? "added" : status === "D" ? "deleted" : "modified" });
    }
    return result;
  }

  /** Puts the project back as it was in `before` for the given changes. */
  async restore(before: string, changes: readonly GuardChange[]): Promise<void> {
    const back = changes.filter((change) => change.change !== "added").map((change) => change.path);
    for (let start = 0; start < back.length; start += 100) {
      await this.git(["checkout", before, "--", ...back.slice(start, start + 100)]);
    }
    for (const change of changes) {
      if (change.change === "added") fs.rmSync(path.join(this.projectRoot, change.path), { force: true });
    }
  }

  private async largeFiles(): Promise<string[]> {
    const listed = await this.git(["ls-files", "--others", "--cached", "--exclude-standard", "-z"]);
    if (!listed.ok) return [];
    return listed.stdout
      .split("\0")
      .filter(Boolean)
      .filter((file) => {
        try {
          return fs.statSync(path.join(this.projectRoot, file)).size > MAX_FILE_BYTES;
        } catch {
          return false;
        }
      });
  }
}
