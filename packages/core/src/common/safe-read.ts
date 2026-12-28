/**
 * Reads a file only if it really lives inside one of `roots`, checked on the file that was opened,
 * not on its path. Checking a path and then reading it leaves a moment in which a command running in
 * the background can swap the file for a symlink to ~/.aws/credentials.
 *
 * On Linux the opened descriptor's path comes from /proc/self/fd, which is exact. Elsewhere the file
 * is checked before opening and compared by inode afterwards, which narrows the window but cannot
 * close it entirely.
 */
import fs from "fs";
import path from "path";

function inside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === "" || (!/^\.\.(?:[\\/]|$)/.test(relative) && !path.isAbsolute(relative));
}

// realpathSync.native, as TypeScript's own sys.realpath: on Windows it expands short names such as
// RUNNER~1, so a path TypeScript resolved and the roots compare in the same form.
function realRoots(roots: readonly string[]): string[] {
  return roots.map((root) => {
    try {
      return fs.realpathSync.native(path.resolve(root));
    } catch {
      return path.resolve(root);
    }
  });
}

/** The file's text when it is inside `roots` and not larger than `maxBytes`; otherwise undefined. */
export function readFileInside(file: string, roots: readonly string[], maxBytes = 5_000_000): string | undefined {
  const allowed = realRoots(roots);
  let before: string;
  try {
    before = fs.realpathSync.native(file);
  } catch {
    return undefined;
  }
  if (!allowed.some((root) => inside(root, before))) return undefined;
  let fd: number | undefined;
  try {
    // O_NONBLOCK: opening a FIFO a command left there must not wait forever; it is refused below.
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0));
    const stats = fs.fstatSync(fd);
    if (!stats.isFile() || stats.size > maxBytes) return undefined;
    if (process.platform === "linux") {
      const opened = fs.readlinkSync(`/proc/self/fd/${fd}`);
      if (!allowed.some((root) => inside(root, opened))) return undefined;
    } else {
      const expected = fs.statSync(before);
      if (expected.ino !== stats.ino || expected.dev !== stats.dev) return undefined;
    }
    return fs.readFileSync(fd, "utf8");
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/**
 * Reads a file like fs.readFileSync(file, "utf8"), but refuses anything that is not a regular file
 * without waiting on it: a FIFO a sandboxed command left in the project (AGENTS.md, tsconfig.json,
 * package.json) would otherwise block Colmena forever. Errors are thrown like readFileSync's, so
 * callers that look at ENOENT keep working.
 */
export function readRegularFile(file: string, maxBytes = 20_000_000): string {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0));
  try {
    const stats = fs.fstatSync(fd);
    if (!stats.isFile()) throw Object.assign(new Error(`Not a regular file: ${file}`), { code: "ENOTREG" });
    if (stats.size > maxBytes) throw Object.assign(new Error(`File too large: ${file}`), { code: "EFBIG" });
    return fs.readFileSync(fd, "utf8");
  } finally {
    fs.closeSync(fd);
  }
}
