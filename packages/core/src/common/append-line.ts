/**
 * Appending a line to a JSON Lines file that a write cut short may have left without its final
 * newline (Colmena killed halfway, a power cut). The new line starts on a line of its own; otherwise
 * it would join the broken one and be dropped with it when the file is read.
 */
import fs from "fs";

/** Whether a file's last byte is something other than a newline (an empty or missing file is not). */
export function endsMidLine(file: string): boolean {
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, "r");
    const size = fs.fstatSync(fd).size;
    if (size === 0) return false;
    const last = Buffer.alloc(1);
    fs.readSync(fd, last, 0, 1, size - 1);
    return last[0] !== 0x0a;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** Appends `value` as one JSON line, after a newline when the last line was cut short. */
export function appendJsonLine(file: string, value: unknown, mode = 0o600): void {
  const separator = endsMidLine(file) ? "\n" : "";
  fs.appendFileSync(file, `${separator}${JSON.stringify(value)}\n`, { encoding: "utf8", mode });
}
