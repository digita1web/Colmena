import { build } from "esbuild";
import { chmodSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildCodeIntelWorker } from "./build-code-intel-worker.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");

const cliRoot = join(root, "packages", "cli");
const entry = join(cliRoot, "src", "cli.tsx");

// Chunk names carry a content hash, so chunks from earlier builds would pile up in dist/chunks and
// end up in the published package. Start from an empty folder.
rmSync(join(cliRoot, "dist"), { recursive: true, force: true });

await build({
  entryPoints: [entry],
  bundle: true,
  outdir: join(cliRoot, "dist"),
  entryNames: "[name]",
  chunkNames: "chunks/[name]-[hash]",
  splitting: true,
  platform: "node",
  format: "esm",
  target: "node22",
  banner: { js: "#!/usr/bin/env node" },
  jsx: "automatic",
  jsxImportSource: "react",
  packages: "bundle",
  external: ["sharp"],
  inject: [join(__dirname, "esbuild-shims.js")],
  alias: {
    // react-devtools-core is a browser-only package pulled in by ink's
    // devtools support.  It cannot run in a Node.js CLI, so we replace it
    // with an empty shim so esbuild doesn't bundle the real (broken) code.
    "react-devtools-core": join(__dirname, "empty-shim.js"),
  },
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
  logOverride: {
    "empty-import-meta": "silent",
  },
  metafile: true,
  write: true,
  keepNames: true,
});

await buildCodeIntelWorker(join(cliRoot, "dist"));

// The folder was emptied above, so the entry point is a new file: make it executable again for the
// linked `colmena` command and for the published bin.
chmodSync(join(cliRoot, "dist", "cli.js"), 0o755);

console.log(`\n✅  ${join(cliRoot, "dist", "cli.js")}  built successfully\n\n`);
