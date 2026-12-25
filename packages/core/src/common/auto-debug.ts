/**
 * Automatic debugging: when a project check still fails after the verification gate already sent the
 * agent back once, Colmena hands the failure to a debugging subagent on a stronger model and passes
 * its diagnosis to the agent with the next round. A model that is stuck on a failure tends to keep
 * trying variations of the same wrong idea; a fresh look on a stronger model breaks that loop.
 */
import { STUCK_FAILURES, type PendingCheck } from "./verification-gate";

/**
 * Whether the gate should ask for a diagnosis before sending this round: the agent was already sent
 * back at least once, a check failed (not merely went unrun), and no diagnosis was asked for yet.
 */
export function shouldAutoDebug(
  pending: readonly PendingCheck[],
  roundsSent: number,
  alreadyDebugged: boolean
): boolean {
  return !alreadyDebugged && roundsSent >= 1 && pending.some((item) => item.reason === "failed");
}

const MAX_FILES_IN_PROMPT = 30;

/** The debugger's task: the user's request, the failing checks and the files the agent changed. */
export function buildAutoDebugPrompt(
  request: string,
  pending: readonly PendingCheck[],
  changedFiles: readonly string[]
): string {
  const failing = pending.filter((item) => item.reason === "failed").map((item) => `- \`${item.command}\``);
  const listed = changedFiles.slice(0, MAX_FILES_IN_PROMPT).map((file) => `- ${file}`);
  return [
    "The user asked for:",
    "",
    request.trim() ? request.trim() : "(the request was not recorded)",
    "",
    "Another agent changed the code for this request, and these project checks still fail after it tried to fix them:",
    "",
    ...failing,
    "",
    ...(listed.length > 0
      ? [
          "Files it changed:",
          "",
          ...listed,
          ...(changedFiles.length > listed.length ? [`- …and ${changedFiles.length - listed.length} more`] : []),
          "",
        ]
      : []),
    "Find why they fail. The other agent will apply the fix.",
  ].join("\n");
}

/** Message for a check the agent keeps failing inside one turn. Written for the model, so it stays in English. */
export function formatStuckDebugFeedback(answer: string, model: string, commands: readonly string[]): string {
  return [
    `Colmena noticed that ${commands.map((command) => `\`${command}\``).join(", ")} failed ${STUCK_FAILURES} times in a row, each time after a new edit.`,
    formatAutoDebugSection(answer, model),
  ].join("\n");
}

/** Section added to the verification feedback. Written for the model, so it stays in English. */
export function formatAutoDebugSection(answer: string, model: string): string {
  return [
    "",
    `A debugging subagent on ${model}, with a clean context, investigated the failure. Its diagnosis:`,
    "",
    answer.trim(),
    "",
    "Check the diagnosis against the code before acting on it. If it is right, fix the cause it names instead of trying variations of your earlier attempts.",
  ].join("\n");
}
