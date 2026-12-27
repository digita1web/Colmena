/**
 * Files a shell command changed in the project, found by modification time. The agent can edit with
 * `sed -i`, `cat >`, a formatter or a codegen script instead of the edit tools, and those changes
 * must count for the verification gate and the quality report just like the tool's.
 *
 * A bounded walk of the file system, not `git status`: git would run the filters, fsmonitor and
 * other programs a repository's config names. Folders of dependencies, build output and caches are
 * skipped, so a build or an install does not look like the agent editing thousands of files.
 */
import fs from "fs";
import path from "path";

const SKIPPED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "out",
  "target",
  "coverage",
  ".next",
  ".nuxt",
  ".turbo",
  ".cache",
  ".venv",
  "venv",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".tox",
  ".gradle",
  "vendor",
]);
const MAX_DEPTH = 12;
const MAX_ENTRIES = 100_000;
const MAX_RESULTS = 500;
/**
 * A few milliseconds for clock rounding. Not more: a file the user saved just before the command
 * must not count as the agent's edit. (File systems with one-second timestamps, such as FAT, can
 * miss an edit made in the command's first second; ext4, APFS, NTFS and btrfs keep finer ones.)
 */
const MTIME_SLACK_MS = 5;

/** Project-relative paths ("/" separators) of files modified at or after `sinceMs`. */
export function filesModifiedSince(projectRoot: string, sinceMs: number): string[] {
  const root = path.resolve(projectRoot);
  const threshold = sinceMs - MTIME_SLACK_MS;
  const found: string[] = [];
  let visited = 0;
  const walk = (dir: string, depth: number) => {
    if (depth > MAX_DEPTH || visited > MAX_ENTRIES || found.length >= MAX_RESULTS) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      visited += 1;
      if (visited > MAX_ENTRIES || found.length >= MAX_RESULTS) return;
      const full = path.join(dir, entry.name);
      // Symlinks are not followed: they could lead out of the project or into a loop.
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) walk(full, depth + 1);
      } else if (entry.isFile()) {
        try {
          // ctime too: touch -d can set the modification time back, but not the change time.
          const stats = fs.statSync(full);
          if (Math.max(stats.mtimeMs, stats.ctimeMs) >= threshold)
            found.push(path.relative(root, full).split(path.sep).join("/"));
        } catch {
          // Gone in the meantime.
        }
      }
    }
  };
  walk(root, 0);
  return found;
}
