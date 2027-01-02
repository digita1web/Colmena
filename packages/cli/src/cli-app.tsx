import { getUserConfigDir } from "colmena-core/common/paths";
import { render } from "ink";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setShellIfWindows, getProjectCode, resolveCurrentSettings, t } from "colmena-core";
import { checkForNpmUpdate, promptForPendingUpdate } from "./common/update-check";
import { AppContainer } from "./ui";
import type { ParsedCliArgs } from "./cli-args";
import { writeStderrLine } from "./utils/stdio-helpers";
import type { PackageJson } from "./utils/package";
import { CLI_VERSION } from "./generated/git-commit";
import { runExecMode } from "./exec-runner";
import { TerminalImages } from "./ui/core/terminal-images";
import { createImageInput } from "./ui/core/terminal-image-input";

export async function runCliApp(parsed: ParsedCliArgs, packageInfo: PackageJson): Promise<void> {
  const projectRoot = process.cwd();
  const settingsFile = parsed.settingsFile === undefined ? undefined : resolve(projectRoot, parsed.settingsFile);
  if (settingsFile !== undefined) {
    try {
      resolveCurrentSettings(projectRoot, settingsFile);
    } catch (error) {
      writeStderrLine(`colmena: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
      return;
    }
  }

  // Configure Windows shell AFTER --version/--help handling.
  // On Windows without Git Bash, setShellIfWindows() throws and calls process.exit(1).
  // If called before argument parsing, --help and --version would fail on those machines.
  configureWindowsShell();

  let initialPrompt = parsed.prompt;
  let resumeSessionId = parsed.resume;
  let forkSessionId = parsed.fork;
  // Resolve --last to the most recent session ID for the current project
  if (parsed.last) {
    const projectCode = getProjectCode(projectRoot);
    const indexPath = join(getUserConfigDir(), "projects", projectCode, "sessions-index.json");
    try {
      const index = JSON.parse(readFileSync(indexPath, "utf-8"));
      const entries: { id: string; updateTime: string }[] = Array.isArray(index?.entries) ? index.entries : [];
      if (entries.length === 0) {
        writeStderrLine(`${t("cliMessages.noPreviousSessions")}\n`);
        process.exit(1);
      }
      const mostRecent = entries.reduce((a, b) => (a.updateTime > b.updateTime ? a : b));
      resumeSessionId = mostRecent.id;
    } catch {
      writeStderrLine(`${t("cliMessages.noPreviousSessions")}\n`);
      process.exit(1);
    }
  }

  if (forkSessionId === true) {
    const projectCode = getProjectCode(projectRoot);
    const indexPath = join(getUserConfigDir(), "projects", projectCode, "sessions-index.json");
    try {
      const index = JSON.parse(readFileSync(indexPath, "utf-8"));
      const entries: { id: string; updateTime: string }[] = Array.isArray(index?.entries) ? index.entries : [];
      if (entries.length === 0) {
        writeStderrLine(`${t("cliMessages.noPreviousSessions")}\n`);
        process.exit(1);
      }
      const mostRecent = entries.reduce((a, b) => (a.updateTime > b.updateTime ? a : b));
      forkSessionId = mostRecent.id;
    } catch {
      writeStderrLine(`${t("cliMessages.noPreviousSessions")}\n`);
      process.exit(1);
    }
  }

  if (parsed.exec) {
    process.exitCode = await runExecMode({
      prompt: parsed.prompt!,
      projectRoot,
      settingsFile,
      sessionId: parsed.sessionId,
      json: parsed.json,
      resumeSessionId: typeof resumeSessionId === "string" ? resumeSessionId : undefined,
      forkSessionId: typeof forkSessionId === "string" ? forkSessionId : undefined,
    });
    return;
  }

  if (!process.stdin.isTTY) {
    writeStderrLine(`${t("cliMessages.needsTty")}\n`);
    process.exit(1);
  }

  // Validate --resume <sessionId> before entering TUI
  if (typeof resumeSessionId === "string") {
    const projectCode = getProjectCode(projectRoot);
    const indexPath = join(getUserConfigDir(), "projects", projectCode, "sessions-index.json");
    try {
      const index = JSON.parse(readFileSync(indexPath, "utf-8"));
      const found =
        Array.isArray(index?.entries) && index.entries.some((e: { id: string }) => e.id === resumeSessionId);
      if (!found) {
        writeStderrLine(`${t("cliMessages.sessionNotFound", { id: resumeSessionId })}\n`);
        process.exit(1);
      }
    } catch {
      writeStderrLine(`${t("cliMessages.sessionNotFound", { id: resumeSessionId })}\n`);
      process.exit(1);
    }
  }

  if (typeof forkSessionId === "string") {
    const projectCode = getProjectCode(projectRoot);
    const indexPath = join(getUserConfigDir(), "projects", projectCode, "sessions-index.json");
    try {
      const index = JSON.parse(readFileSync(indexPath, "utf-8"));
      const found = Array.isArray(index?.entries) && index.entries.some((e: { id: string }) => e.id === forkSessionId);
      if (!found) {
        writeStderrLine(`${t("cliMessages.sessionNotFound", { id: forkSessionId })}\n`);
        process.exit(1);
      }
    } catch {
      writeStderrLine(`${t("cliMessages.sessionNotFound", { id: forkSessionId })}\n`);
      process.exit(1);
    }
  }

  const updatePromptResult = await promptForPendingUpdate(packageInfo);
  if (updatePromptResult.installed) {
    process.exit(0);
  }

  const restartRef: { current: (() => void) | null } = { current: null };

  function startApp(): void {
    let restarting = false;
    const appInitialPrompt = initialPrompt;
    initialPrompt = undefined;
    const appResumeSessionId = resumeSessionId;
    resumeSessionId = undefined;
    const appForkSessionId = forkSessionId;
    forkSessionId = undefined;
    const images = new TerminalImages(process.stdout);
    const imageInput = createImageInput(process.stdin, images);
    const inkInstance = render(
      <AppContainer
        projectRoot={projectRoot}
        settingsFile={settingsFile}
        version={packageInfo?.version ?? CLI_VERSION}
        initialPrompt={appInitialPrompt}
        resumeSessionId={appResumeSessionId}
        forkSessionId={typeof appForkSessionId === "string" ? appForkSessionId : undefined}
        onRestart={() => restartRef.current?.()}
      />,
      {
        exitOnCtrlC: false,
        stdout: images.stdout,
        stdin: imageInput.stdin,
        incrementalRendering: Boolean(images.protocol),
      }
    );
    imageInput.query();

    restartRef.current = () => {
      restarting = true;
      images.stdout.write("\u001B[2J\u001B[3J\u001B[H\n");
      inkInstance.unmount();
      imageInput.dispose();
      images.dispose();
      startApp();
    };

    inkInstance.waitUntilExit().then(() => {
      if (!restarting) {
        imageInput.dispose();
        images.dispose();
        restartRef.current = null;
        process.exit(0);
      }
    });
  }

  // In privacy mode nothing goes out but the masked requests to the model, not even the version check.
  let privacy = false;
  try {
    privacy = resolveCurrentSettings(projectRoot, settingsFile).privacy?.enabled === true;
  } catch {
    privacy = false;
  }
  if (!privacy) void checkForNpmUpdate(packageInfo);

  startApp();
}

/**
 * Configure shell environment for Windows.
 * Sets NoDefaultCurrentDirectoryInExePath and resolves Git Bash path.
 * Must be called after --version/--help handling to avoid blocking those
 * commands on Windows machines without Git Bash installed.
 */
function configureWindowsShell(): void {
  process.env.NoDefaultCurrentDirectoryInExePath = "1";
  try {
    setShellIfWindows();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    writeStderrLine(`colmena: ${message}\n`);
    process.exit(1);
  }
}
