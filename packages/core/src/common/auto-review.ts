/**
 * Automatic review: when a task changes enough code, Colmena itself starts a review subagent once
 * the project's checks pass, and hands its findings to the agent. Small changes skip it, because a
 * review costs several times the task.
 */
import { spawnSync } from "child_process";
import { readFileSync } from "fs";
import { join } from "path";
import { needsVerification } from "./verification-gate";

export type AutoReviewSettings = { enabled: boolean; minFiles: number; minLines: number };

export const DEFAULT_AUTO_REVIEW: AutoReviewSettings = { enabled: true, minFiles: 3, minLines: 80 };

/** Size of the change in files that can change behavior; documentation does not count. */
export function changeSize(lines: ReadonlyMap<string, number>): { files: number; lines: number } {
  let files = 0;
  let total = 0;
  for (const [file, count] of lines) {
    if (!needsVerification(file) || count === 0) continue;
    files += 1;
    total += count;
  }
  return { files, lines: total };
}

export function isLargeChange(size: { files: number; lines: number }, settings: AutoReviewSettings): boolean {
  return size.files >= settings.minFiles || size.lines >= settings.minLines;
}

const MAX_FILES_IN_PROMPT = 30;

/** The reviewer's task: the user's request and what changed. The reviewer reads the diff itself. */
export function buildAutoReviewPrompt(request: string, lines: ReadonlyMap<string, number>): string {
  const files = [...lines].filter(([file, count]) => needsVerification(file) && count > 0);
  const listed = files.slice(0, MAX_FILES_IN_PROMPT).map(([file, count]) => `- ${file} (${count} changed lines)`);
  return [
    "The user asked for:",
    "",
    request.trim() ? request.trim() : "(the request was not recorded)",
    "",
    "Files the agent changed:",
    "",
    ...listed,
    ...(files.length > listed.length ? [`- …and ${files.length - listed.length} more`] : []),
    "",
    "Review whether the change does what the user asked, correctly and without edits outside the request. The project's checks passed after the last edit.",
  ].join("\n");
}

/** First line of a review answer when it is a verdict. */
export function reviewVerdict(answer: string): "approve" | "changes" | "unknown" {
  const first = answer.trim().split(/\r?\n/)[0]?.toUpperCase() ?? "";
  if (first.includes("CHANGES REQUESTED")) return "changes";
  if (first.includes("APPROVE")) return "approve";
  return "unknown";
}

/** Message that hands the review to the model. Written for the model, so it stays in English. */
export function formatAutoReviewFeedback(answer: string, size: { files: number; lines: number }): string {
  return [
    `Automatic independent review: your change touches ${size.files} file(s) and ${size.lines} changed line(s), so a reviewer with a clean context checked it. Its answer:`,
    "",
    answer.trim(),
    "",
    "Fix the findings that are real, then run the project's checks again. A finding you do not act on: say in one sentence why. Do not ask for another review; report to the user what the review found and what you changed.",
  ].join("\n");
}

/** Largest diff handed to the reviewer; a larger change is reviewed from the files themselves. */
export const MAX_REVIEW_DIFF_CHARS = 20_000;

/**
 * The change as a diff, so the reviewer does not spend requests finding it: `git diff` against HEAD
 * for tracked files and the content of new ones. Null outside a Git repository or when too large.
 */
export function collectChangeDiff(projectRoot: string, files: readonly string[]): string | null {
  if (files.length === 0) return null;
  const git = (args: string[]) =>
    // The project's .git/config cannot run code through fsmonitor or hooks.
    spawnSync("git", ["-C", projectRoot, "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", ...args], {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    });
  const inside = git(["rev-parse", "--is-inside-work-tree"]);
  if (inside.status !== 0 || inside.stdout.trim() !== "true") return null;
  const tracked = git(["diff", "--no-color", "--no-ext-diff", "HEAD", "--", ...files]);
  const hasHead = tracked.status === 0;
  const untracked = git(["ls-files", "--others", "--exclude-standard", "--", ...files]);
  let diff = hasHead ? tracked.stdout : "";
  const newFiles = untracked.status === 0 ? untracked.stdout.split("\n").filter(Boolean) : [];
  for (const file of newFiles) {
    let content: string;
    try {
      content = readFileSync(join(projectRoot, file), "utf8");
    } catch {
      continue;
    }
    diff += `\n--- /dev/null\n+++ b/${file} (new file)\n${content
      .split("\n")
      .map((line) => `+${line}`)
      .join("\n")}\n`;
    if (diff.length > MAX_REVIEW_DIFF_CHARS) return null;
  }
  diff = diff.trim();
  return diff && diff.length <= MAX_REVIEW_DIFF_CHARS ? diff : null;
}

/** The diff section added to a review task. */
export function reviewDiffSection(diff: string): string {
  return [
    "",
    "## The change",
    "",
    "This is the current diff of the changed files against the last commit, with new files in full. Start from it; read other files only when you need more context.",
    "",
    "```diff",
    diff,
    "```",
  ].join("\n");
}
