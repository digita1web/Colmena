/**
 * Workspace guard: photographs the project before a read-only subagent runs and puts back anything
 * it changed. The photo is a Git tree kept in a repository of Colmena's own (never the project's),
 * so it works in any folder, respects the project's .gitignore and leaves its Git state untouched.
 */
import { spawnSync } from "child_process";
import fs from "fs";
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

export type GuardChange = { path: string; change: "added" | "modified" | "deleted" };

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

  private git(args: string[]): { ok: boolean; stdout: string } {
    const result = spawnSync(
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
        env: { ...process.env, GIT_INDEX_FILE: this.indexFile, GIT_TERMINAL_PROMPT: "0" },
      }
    );
    return { ok: result.status === 0, stdout: result.stdout ?? "" };
  }

  private ensureRepository(): boolean {
    if (!fs.existsSync(path.join(this.gitDir, "HEAD"))) {
      fs.mkdirSync(this.gitDir, { recursive: true });
      if (!this.git(["init", "--quiet"]).ok) return false;
    }
    fs.mkdirSync(path.join(this.gitDir, "info"), { recursive: true });
    fs.writeFileSync(path.join(this.gitDir, "info", "exclude"), `${EXCLUDED.join("\n")}\n`);
    return true;
  }

  /** A tree of the project as it is now, or null when Git is not available. */
  snapshot(): string | null {
    try {
      if (!this.ensureRepository()) return null;
      const large = this.largeFiles();
      if (!this.git(["add", "--all", ".", ...large.map((file) => `:(exclude)${file}`)]).ok) return null;
      const tree = this.git(["write-tree"]);
      return tree.ok ? tree.stdout.trim() : null;
    } catch {
      return null;
    }
  }

  /** Files that differ between two snapshots. */
  changes(before: string, after: string): GuardChange[] {
    if (before === after) return [];
    const diff = this.git(["diff-tree", "-r", "--no-renames", "--name-status", "-z", before, after]);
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
  restore(before: string, changes: readonly GuardChange[]): void {
    const back = changes.filter((change) => change.change !== "added").map((change) => change.path);
    for (let start = 0; start < back.length; start += 100) {
      this.git(["checkout", before, "--", ...back.slice(start, start + 100)]);
    }
    for (const change of changes) {
      if (change.change === "added") fs.rmSync(path.join(this.projectRoot, change.path), { force: true });
    }
  }

  private largeFiles(): string[] {
    const listed = this.git(["ls-files", "--others", "--cached", "--exclude-standard", "-z"]);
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
