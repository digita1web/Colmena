import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");

function run(command, args, label) {
  process.stdout.write(`\n[${label}] ${command} ${args.join(" ")}\n`);
  const result = spawnSync(command, args, { stdio: "inherit", cwd: root, shell: true });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

console.log("=========================================");
console.log("  Deep Code CLI — Build");
console.log("=========================================");

// tsc never removes output whose source is gone: a stale file (an old module that called a removed
// service, say) would otherwise stay in packages/core/dist.
rmSync(join(root, "packages", "core", "dist"), { recursive: true, force: true });
run("npm", ["run", "build", "--workspace=colmena-core"], "1/3");
run("node", ["scripts/rewrite-esm-imports.js"], "2/3");
run("npm", ["run", "bundle"], "3/3");

console.log("\n✅  Build complete.\n\n");
