/**
 * Builds the code intelligence worker (packages/core/src/common/code-intel-worker.ts) into
 * `<outDir>/code-intel-worker.cjs`, with the TypeScript compiler inside it, and copies the
 * compiler's lib.*.d.ts files to `<outDir>/ts-lib/`. The terminal and the VS Code extension both
 * start it from the folder of their own bundle.
 */
import { build } from "esbuild";
import { cpSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

export async function buildCodeIntelWorker(outDir) {
  await build({
    entryPoints: [join(root, "packages", "core", "src", "common", "code-intel-worker.ts")],
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node18",
    outfile: join(outDir, "code-intel-worker.cjs"),
    minify: true,
    logOverride: { "empty-import-meta": "silent" },
  });
  const libSource = dirname(createRequire(join(root, "packages", "core", "package.json")).resolve("typescript"));
  const libDest = join(outDir, "ts-lib");
  rmSync(libDest, { recursive: true, force: true });
  mkdirSync(libDest, { recursive: true });
  for (const file of readdirSync(libSource)) {
    if (/^lib\..*\.d\.ts$/.test(file)) cpSync(join(libSource, file), join(libDest, file));
  }
  // TypeScript is Apache 2.0: its license and third-party notices travel with the files we ship.
  for (const notice of ["LICENSE.txt", "ThirdPartyNoticeText.txt"]) {
    cpSync(join(dirname(libSource), notice), join(libDest, notice));
  }
}
