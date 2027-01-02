#!/usr/bin/env node
// Turns the built CLI (packages/cli/dist, from `npm run build`) into the package published on npm.
// The bundle already contains colmena-core and every library except sharp, which stays a dependency
// so npm installs the native binary for each platform. The workspace keeps its internal name; only
// the published package is called @digita1web/colmena.
//
//   node scripts/pack-cli.mjs           write dist/package.json, README, LICENSE and NOTICE, then check
//   node scripts/pack-cli.mjs --check   only check what `npm pack` would include
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cliRoot = join(root, "packages", "cli");
const distDir = join(cliRoot, "dist");
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

export const PUBLISHED_NAME = "@digita1web/colmena";

function fail(message) {
  console.error(`pack-cli: ${message}`);
  process.exit(1);
}

export function prepareCliDist() {
  for (const required of ["cli.js", "chunks", "templates", "bundled", "code-intel-worker.cjs", "ts-lib"]) {
    if (!existsSync(join(distDir, required))) fail(`dist/${required} is missing; run "npm run build" first.`);
  }
  const cli = readJson(join(cliRoot, "package.json"));
  const sharp = cli.dependencies?.sharp ?? readJson(join(root, "packages", "core", "package.json")).dependencies?.sharp;
  if (!sharp) fail("no sharp version found in packages/cli or packages/core.");

  const manifest = {
    name: PUBLISHED_NAME,
    version: cli.version,
    description:
      "Agente de programación para DeepSeek, Claude, GPT y más, en la terminal. No te entrega trabajo a medias: corre las pruebas de tu proyecto antes de decir que terminó",
    keywords: [
      "colmena",
      "deepseek",
      "coding-agent",
      "ai-coding-assistant",
      "ai-agent",
      "cli",
      "terminal",
      "code-review",
      "testing",
      "openrouter",
      "claude",
      "gpt",
      "gemini",
      "mcp",
      "subagents",
      "privacy",
      "tor",
      "vscode",
      "espanol",
      "spanish",
    ],
    license: "Apache-2.0",
    author: "digita1web",
    homepage: "https://digita1web.github.io/Colmena/",
    bugs: { url: "https://github.com/digita1web/Colmena/issues" },
    // npm provenance checks that the package was built from this repository.
    repository: { type: "git", url: "git+https://github.com/digita1web/Colmena.git", directory: "packages/cli" },
    type: "module",
    main: "cli.js",
    bin: { colmena: "cli.js" },
    files: [
      "cli.js",
      "chunks/**",
      "templates/**",
      "bundled/**",
      // The TypeScript compiler for LookupLibrary and the type check on edit, and its lib files.
      "code-intel-worker.cjs",
      "ts-lib/**",
      "README.md",
      "LICENSE",
      "NOTICE",
    ],
    engines: cli.engines,
    dependencies: { sharp },
    publishConfig: { access: "public" },
  };
  writeFileSync(join(distDir, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  copyFileSync(join(cliRoot, "README.npm.md"), join(distDir, "README.md"));
  copyFileSync(join(root, "LICENSE"), join(distDir, "LICENSE"));
  copyFileSync(join(root, "NOTICE"), join(distDir, "NOTICE"));
  return manifest;
}

/** Fails unless `npm pack` would include the files a working installation needs. */
export function checkCliPackage() {
  const result = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
    cwd: distDir,
    encoding: "utf8",
  });
  if (result.status !== 0) fail(`npm pack failed:\n${result.stderr}`);
  const [pack] = JSON.parse(result.stdout);
  const files = new Set(pack.files.map((file) => file.path));
  const missing = ["cli.js", "code-intel-worker.cjs", "README.md", "LICENSE", "NOTICE", "package.json"].filter(
    (file) => !files.has(file)
  );
  for (const prefix of ["chunks/", "templates/", "bundled/", "ts-lib/"]) {
    if (![...files].some((file) => file.startsWith(prefix))) missing.push(`${prefix}**`);
  }
  if (missing.length > 0) fail(`the package would be missing: ${missing.join(", ")}`);
  if (pack.name !== PUBLISHED_NAME) fail(`the package is named ${pack.name}, expected ${PUBLISHED_NAME}`);
  return pack;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (!process.argv.includes("--check")) prepareCliDist();
  const pack = checkCliPackage();
  console.log(
    `${pack.name}@${pack.version}: ${pack.entryCount} files, ${(pack.unpackedSize / 1024 / 1024).toFixed(1)} MB unpacked`
  );
}
