import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import * as os from "node:os";
import { quoteForCmd, resolveExecutable, type SharpLoader } from "colmena-core";
import type sharp from "sharp";

type SharpModule = typeof sharp;

export type SharpLoaderOptions = {
  workspaceRoot: string;
  storageRoot: string;
  sharpVersion: string;
  notifyInstalling: <T>(task: (report: SharpInstallProgressReporter) => Promise<T>) => Promise<T>;
};

export type SharpInstallProgress = {
  percent: number;
  message: string;
};

type SharpInstallProgressReporter = (progress: SharpInstallProgress) => void;

type SharpLoaderDependencies = {
  findCliAnchors: (workspaceRoot: string) => string[];
  loadSharpFromAnchor: (anchor: string) => SharpModule | null;
  installSharp: (installRoot: string, version: string, report: SharpInstallProgressReporter) => Promise<void>;
};

export function createSharpLoader(
  options: SharpLoaderOptions,
  overrides: Partial<SharpLoaderDependencies> = {}
): SharpLoader {
  const dependencies: SharpLoaderDependencies = {
    findCliAnchors,
    loadSharpFromAnchor,
    installSharp,
    ...overrides,
  };
  const installRoot = path.join(options.storageRoot, "sharp", options.sharpVersion);
  const cacheAnchor = path.join(installRoot, "node_modules", "sharp", "package.json");
  let pending: ReturnType<SharpLoader> | undefined;

  return () => {
    if (!pending) {
      pending = loadSharp().catch((error) => {
        pending = undefined;
        throw error;
      });
    }
    return pending;
  };

  async function loadSharp(): ReturnType<SharpLoader> {
    const workspace = realOrSelf(options.workspaceRoot);
    for (const anchor of [...dependencies.findCliAnchors(options.workspaceRoot), cacheAnchor]) {
      // A CLI installed from a checkout of the open folder (npm link) resolves into the workspace,
      // where a project could have planted its own sharp: such anchors are never used.
      if (resolvesInto(workspace, anchor)) continue;
      const sharp = dependencies.loadSharpFromAnchor(anchor);
      if (sharp) {
        return sharp;
      }
    }

    return options.notifyInstalling(async (report) => {
      report({ percent: 10, message: "Preparing installation..." });
      await dependencies.installSharp(installRoot, options.sharpVersion, report);
      report({ percent: 95, message: "Verifying installation..." });
      const installed = dependencies.loadSharpFromAnchor(cacheAnchor);
      if (!installed) {
        throw new Error("Sharp was installed but could not be loaded.");
      }
      report({ percent: 100, message: "Installation complete." });
      return installed;
    });
  }
}

/** The official registry: Sharp is a native module, and a mirror could serve a different build. */
export const SHARP_REGISTRY = "https://registry.npmjs.org/";

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === "" || (!/^\.\.(?:[\\/]|$)/.test(relative) && !path.isAbsolute(relative));
}

/**
 * Where an installed Colmena CLI keeps a Sharp to reuse. Never the workspace: loading a module from
 * the open folder would run code from whatever repository the user opened, in the extension host.
 */
function findCliAnchors(workspaceRoot: string): string[] {
  const anchors: string[] = [];
  const executableNames =
    process.platform === "win32"
      ? ["colmena.cmd", "colmena.exe", "colmena.bat", "deepcode.cmd", "deepcode.exe", "deepcode.bat"]
      : ["colmena", "deepcode"];
  for (const directory of (process.env.PATH ?? "").split(path.delimiter).filter(Boolean)) {
    if (!path.isAbsolute(directory) || isInside(path.resolve(workspaceRoot), path.resolve(directory))) continue;
    for (const executableName of executableNames) {
      const executable = path.join(directory, executableName);
      if (!fs.existsSync(executable)) {
        continue;
      }
      try {
        anchors.push(fs.realpathSync(executable));
      } catch {
        anchors.push(executable);
      }
      if (process.platform === "win32") {
        anchors.push(path.join(directory, "node_modules", "@vegamo", "deepcode-cli", "package.json"));
      }
    }
  }

  try {
    const npm = buildNpmInvocation(["root", "-g"]);
    const globalRoot = execFileSync(npm.command, npm.args, {
      cwd: os.homedir(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5_000,
      windowsHide: true,
      shell: npm.shell,
    }).trim();
    if (globalRoot) {
      // The CLI as installed from npm, and as linked from a source checkout.
      anchors.push(path.join(globalRoot, "@digita1web", "colmena", "package.json"));
      anchors.push(path.join(globalRoot, "colmena-cli", "package.json"));
    }
  } catch {
    // npm is optional when an existing CLI or cache supplies Sharp.
  }

  return [...new Set(anchors)];
}

function realOrSelf(target: string): string {
  try {
    return fs.realpathSync(target);
  } catch {
    return path.resolve(target);
  }
}

/** Whether an anchor, or the sharp it would load, really lives inside the workspace. */
function resolvesInto(workspace: string, anchor: string): boolean {
  if (!path.isAbsolute(anchor)) return false;
  if (isInside(workspace, realOrSelf(anchor))) return true;
  try {
    return isInside(workspace, realOrSelf(createRequire(anchor).resolve("sharp")));
  } catch {
    return false;
  }
}

function loadSharpFromAnchor(anchor: string): SharpModule | null {
  if (!fs.existsSync(anchor)) {
    return null;
  }
  try {
    const require = createRequire(anchor);
    const loaded = require(require.resolve("sharp")) as SharpModule | { default?: SharpModule };
    const sharp = typeof loaded === "function" ? loaded : loaded.default;
    return typeof sharp === "function" ? sharp : null;
  } catch {
    return null;
  }
}

export function buildSharpInstallArgs(installRoot: string, version: string): string[] {
  return [
    "install",
    "--no-save",
    "--no-package-lock",
    "--omit=dev",
    "--loglevel=http",
    "--registry",
    SHARP_REGISTRY,
    "--prefix",
    installRoot,
    `sharp@${version}`,
  ];
}

export type NpmInvocation = {
  command: string;
  args: string[];
  shell: boolean;
};

/**
 * Node >= 18.20 / 20.12 refuses to spawn `.cmd` / `.bat` files without a shell (CVE-2024-27980) and
 * throws `EINVAL` synchronously instead, so `npm.cmd` can only run through the shell on Windows.
 * Arguments are folded into the command string because shell mode concatenates them unescaped
 * (Node DEP0190) — quoting each one keeps paths with spaces, such as the VS Code storage root, intact.
 */
export function buildNpmInvocation(
  args: string[],
  platform: NodeJS.Platform = process.platform,
  // Resolved to an absolute path outside the workspace, so an npm planted there cannot run instead.
  program: string = resolveExecutable(platform === "win32" ? "npm.cmd" : "npm", os.homedir())
): NpmInvocation {
  if (platform !== "win32") {
    return { command: program, args, shell: false };
  }
  return {
    command: [
      program.includes("\\") || program.includes("/") ? quoteForCmd(program) : program,
      ...args.map((arg) => `"${arg}"`),
    ].join(" "),
    args: [],
    shell: true,
  };
}

function spawnNpm(npm: NpmInvocation) {
  try {
    return spawn(npm.command, npm.args, {
      cwd: os.homedir(),
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      shell: npm.shell,
    });
  } catch (error) {
    // Spawn failures that are raised synchronously never reach `child.on("error")`, so surface them
    // through the promise instead of letting a bare `EINVAL` escape to the caller.
    throw new Error(`Failed to start npm: ${(error as Error).message}`, { cause: error });
  }
}

async function installSharp(installRoot: string, version: string, report: SharpInstallProgressReporter): Promise<void> {
  fs.mkdirSync(installRoot, { recursive: true });
  const npm = buildNpmInvocation(buildSharpInstallArgs(installRoot, version));
  report({ percent: 20, message: "Downloading from the npm registry..." });

  await new Promise<void>((resolve, reject) => {
    const child = spawnNpm(npm);
    let percent = 20;
    let errorOutput = "";
    const reportActivity = (): void => {
      percent = Math.min(90, percent + 5);
      report({ percent, message: "Downloading and installing packages..." });
    };
    child.stdout.on("data", reportActivity);
    child.stderr.on("data", (chunk: Buffer) => {
      reportActivity();
      if (errorOutput.length < 8_192) {
        errorOutput += chunk.toString("utf8").slice(0, 8_192 - errorOutput.length);
      }
    });
    child.on("error", (error) => reject(new Error(`Failed to start npm: ${error.message}`, { cause: error })));
    child.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      const detail = errorOutput.trim();
      reject(new Error(`npm install exited with code ${code ?? "unknown"}${detail ? `: ${detail}` : "."}`));
    });
  });
}
