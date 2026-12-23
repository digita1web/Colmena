import * as fs from "fs";
// Default import: tests replace os.homedir on this object, which a namespace import would not see.
import os from "os";
import * as path from "path";

/**
 * Where Colmena keeps its files.
 *
 * User data lives in ~/.colmena. Earlier versions used ~/.deepcode; the first time ~/.colmena is
 * needed and only the old folder exists, its contents are copied over, so the API key, sessions and
 * history carry on. The old folder is left untouched.
 *
 * Projects keep their settings, skills and AGENTS.md in .colmena/. A repository that still has only
 * a .deepcode/ folder keeps using it: Colmena never moves folders inside the user's repositories.
 */

export const CONFIG_DIR_NAME = ".colmena";
export const LEGACY_CONFIG_DIR_NAME = ".deepcode";

function copyLegacyUserDir(home: string): void {
  const target = path.join(home, CONFIG_DIR_NAME);
  const legacy = path.join(home, LEGACY_CONFIG_DIR_NAME);
  if (fs.existsSync(target) || !fs.existsSync(legacy)) return;
  // Copy aside and rename into place, so two processes starting together never see half a copy.
  const staging = `${target}.migrating-${process.pid}-${Date.now()}`;
  try {
    fs.cpSync(legacy, staging, { recursive: true, preserveTimestamps: true });
    fs.renameSync(staging, target);
  } catch {
    // Another process finished first, or the copy failed: either way, use whatever is in place now.
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

/** ~/.colmena, after copying the legacy folder into it when needed. */
export function getUserConfigDir(home: string = os.homedir()): string {
  copyLegacyUserDir(home);
  return path.join(home, CONFIG_DIR_NAME);
}

/** The project's config folder: .colmena, or a legacy .deepcode that is already there. */
export function getProjectConfigDir(projectRoot: string): string {
  const current = path.join(projectRoot, CONFIG_DIR_NAME);
  if (fs.existsSync(current)) return current;
  const legacy = path.join(projectRoot, LEGACY_CONFIG_DIR_NAME);
  return fs.existsSync(legacy) ? legacy : current;
}

/** "./.colmena" or "./.deepcode", for messages and skill paths shown to the user. */
export function getProjectConfigDisplayDir(projectRoot: string): string {
  return `./${path.basename(getProjectConfigDir(projectRoot))}`;
}

export const USER_CONFIG_DISPLAY_DIR = `~/${CONFIG_DIR_NAME}`;
