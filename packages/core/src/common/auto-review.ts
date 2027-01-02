/**
 * Automatic review: when a task changes enough code, Colmena itself starts a review subagent once
 * the project's checks pass, and hands its findings to the agent. Small changes skip it, because a
 * review costs several times the task.
 */
import { readRegularFile } from "./safe-read";
import { spawnSync } from "child_process";
import { join } from "path";
import { isTestFile, needsVerification } from "./verification-gate";
import { resolveExecutable } from "./executable";
import { buildFileDiff } from "./file-utils";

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

/**
 * What is left to review after a review already ran: only the files edited since. Tests alone need
 * no second review (the project's checks already ran them), and neither does a change that is small
 * on its own. Returns the lines to review, or null to skip. Measured in the bench of 29 December
 * (bench/results/2026-12-29-work-repetida): a full second review after two test edits took 11
 * minutes and doubled the task's cost.
 */
export function linesToReviewAfterReview(
  lines: ReadonlyMap<string, number>,
  editedSinceReview: ReadonlySet<string>,
  settings: AutoReviewSettings
): Map<string, number> | null {
  const since = new Map([...lines].filter(([file]) => editedSinceReview.has(file) && !isTestFile(file)));
  return isLargeChange(changeSize(since), settings) ? since : null;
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
 * The change as a diff, so the reviewer does not spend requests finding it: each changed file against
 * its version in HEAD, and new files in full. Null outside a Git repository or when too large.
 *
 * The project's repository is not trusted. `git diff` would run the clean filters and textconv
 * programs its config and .gitattributes name, and a repository that arrived with its .git folder,
 * or one an agent command rewrote, can name any program. So git only reads objects here (cat-file
 * runs no filter), every transport is refused so a partial clone cannot fetch through a configured
 * command, and the diff itself is computed in Colmena.
 */
export function collectChangeDiff(projectRoot: string, files: readonly string[]): string | null {
  if (files.length === 0) return null;
  const git = (args: string[]) =>
    spawnSync(
      resolveExecutable("git", projectRoot),
      [
        "-C",
        projectRoot,
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "protocol.allow=never",
        ...args,
      ],
      {
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
        env: { ...process.env, GIT_NO_LAZY_FETCH: "1", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" },
      }
    );
  const inside = git(["rev-parse", "--is-inside-work-tree"]);
  if (inside.status !== 0 || inside.stdout.trim() !== "true") return null;
  let diff = "";
  for (const file of files) {
    let current: string | null;
    try {
      current = readRegularFile(join(projectRoot, file));
    } catch {
      current = null;
    }
    const committed = git(["cat-file", "-p", `HEAD:./${file.replace(/\\/g, "/")}`]);
    const before = committed.status === 0 ? committed.stdout : null;
    if (before === null && current === null) continue;
    if (current === null) {
      diff += `\n--- a/${file}\n+++ /dev/null (deleted)\n`;
      continue;
    }
    if (before === null) {
      diff += `\n--- /dev/null\n+++ b/${file} (new file)\n${current
        .split("\n")
        .map((line) => `+${line}`)
        .join("\n")}\n`;
    } else {
      const preview = buildFileDiff(file, before, current, Number.MAX_SAFE_INTEGER).preview;
      if (preview) diff += `\n${preview}\n`;
    }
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
