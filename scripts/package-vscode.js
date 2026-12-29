import { spawnSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const vscodeRoot = join(root, "packages", "vscode-ide-companion");
// The extension ships the same third-party notices as the npm package: one file, kept in the root.
copyFileSync(join(root, "NOTICE"), join(vscodeRoot, "NOTICE"));
const result = spawnSync("vsce", ["package", "--no-dependencies"], {
  cwd: vscodeRoot,
  stdio: "inherit",
  shell: true,
});

process.exit(result.status ?? 1);
