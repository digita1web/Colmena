/**
 * Automatic review: when a task changes enough code, Colmena itself starts a review subagent once
 * the project's checks pass, and hands its findings to the agent. Small changes skip it, because a
 * review costs several times the task.
 */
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
