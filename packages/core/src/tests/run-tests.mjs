// Test runner for @vegamo/deepcode-core
import { globSync } from "glob";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";
import * as path from "path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const testFiles = globSync("*.test.ts", { cwd: __dirname });

// Existing tests assert English text; Spanish has its own tests. Set COLMENA_LANGUAGE to override.
const result = spawnSync(process.execPath, ["--import", "tsx", "--test", "--test-concurrency=1", ...testFiles], {
  env: { ...process.env, COLMENA_LANGUAGE: process.env.COLMENA_LANGUAGE ?? "en" },
  stdio: "inherit",
  cwd: __dirname,
});

process.exit(result.status ?? 1);
