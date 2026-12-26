/**
 * Worker thread that owns the TypeScript compiler, so type checks and library lookups never block
 * the terminal or VS Code. Built as its own file (code-intel-worker.cjs) next to the bundle, with
 * the compiler's lib.*.d.ts files copied to ts-lib/ beside it.
 */
import path from "path";
import { parentPort } from "worker_threads";
import * as ts from "typescript";
import { CodeIntel } from "./code-intel";
import type { CodeIntelRequest, CodeIntelResponse } from "./code-intel-client";

const intel = new CodeIntel(ts, path.join(__dirname, "ts-lib"));

parentPort?.on("message", (request: CodeIntelRequest) => {
  let response: CodeIntelResponse;
  try {
    const result =
      request.op === "check"
        ? intel.checkFile(request.projectRoot, request.file, request.before, request.after)
        : intel.lookupPackage(request.projectRoot, request.fromDir, request.name, request.symbol);
    response = { id: request.id, result };
  } catch (error) {
    response = { id: request.id, error: error instanceof Error ? error.message : String(error) };
  }
  parentPort?.postMessage(response);
});
