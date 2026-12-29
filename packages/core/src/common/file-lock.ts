/**
 * One lock per file for the write and edit tools: the agent and a subagent that edits ("work" mode)
 * run in the same process, and two edits to the same file must not interleave between the check that
 * the file has not changed since it was read and the write. Edits to different files run freely.
 *
 * Adapted from OpenCode's KeyedMutex (packages/core/src/effect/keyed-mutex.ts, MIT, see NOTICE), which
 * serializes each file mutation the same way; written with plain promises instead of Effect. An entry
 * is removed once nobody holds or waits for it.
 */
import fs from "fs";
import path from "path";

type Entry = { tail: Promise<void>; users: number };

const locks = new Map<string, Entry>();

/** Runs `run` while holding the lock for `key`; calls with the same key wait their turn, in order. */
export async function withKeyedLock<T>(key: string, run: () => Promise<T>): Promise<T> {
  const entry = locks.get(key) ?? { tail: Promise.resolve(), users: 0 };
  if (!locks.has(key)) locks.set(key, entry);
  entry.users += 1;
  const previous = entry.tail;
  let release!: () => void;
  entry.tail = new Promise<void>((resolve) => (release = resolve));
  try {
    await previous;
    return await run();
  } finally {
    release();
    entry.users -= 1;
    if (entry.users === 0) locks.delete(key);
  }
}

/**
 * The key for a file: its real path, so a link and its target share one lock. A file that does not
 * exist yet is keyed by its folder's real path and its name.
 */
export function fileLockKey(filePath: string): string {
  const resolved = path.resolve(filePath);
  try {
    return fs.realpathSync.native(resolved);
  } catch {
    try {
      return path.join(fs.realpathSync.native(path.dirname(resolved)), path.basename(resolved));
    } catch {
      return resolved;
    }
  }
}

export function withFileLock<T>(filePath: string, run: () => Promise<T>): Promise<T> {
  return withKeyedLock(fileLockKey(filePath), run);
}

/** For tests: how many files have a holder or a waiter. */
export function fileLocksInUse(): number {
  return locks.size;
}

/**
 * Runs `run` holding the locks of several files at once, taken in a fixed order so two callers can
 * never wait on each other. A background worker's merge takes every file it will write, so no edit of
 * the agent's can land in the middle of it.
 */
export async function withFileLocks<T>(filePaths: readonly string[], run: () => Promise<T> | T): Promise<T> {
  const keys = [...new Set(filePaths.map(fileLockKey))].sort();
  const take = async (index: number): Promise<T> =>
    index === keys.length ? run() : withKeyedLock(keys[index]!, () => take(index + 1));
  return take(0);
}
