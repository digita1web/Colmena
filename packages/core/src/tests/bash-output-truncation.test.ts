import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import type { ToolExecutionContext } from "../tools/executor";
import { handleBashTool, truncateOutput } from "../tools/bash-handler";

const tempDirs: string[] = [];
const savedOutputs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  for (const file of savedOutputs.splice(0)) fs.rmSync(file, { force: true });
});

function createContext(sessionId: string, projectRoot: string): ToolExecutionContext {
  return {
    sessionId,
    projectRoot,
    toolCall: { id: "test-tool-call", type: "function", function: { name: "test", arguments: "{}" } },
  };
}

function createTempWorkspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "deepcode-trunc-"));
  tempDirs.push(dir);
  return dir;
}

test("truncateOutput leaves short output untouched", () => {
  const result = truncateOutput("hello\nworld");
  assert.deepEqual(result, { text: "hello\nworld", truncated: false });
});

test("truncateOutput keeps both the head and the tail of long output", () => {
  const output = `HEAD-START${"m".repeat(50_000)}TAIL-END`;
  const result = truncateOutput(output);
  assert.equal(result.truncated, true);
  assert.ok(result.text.startsWith("HEAD-START"));
  assert.ok(result.text.endsWith("TAIL-END"));
  assert.ok(result.text.length < 16_500, `expected a bounded result, got ${result.text.length}`);
  assert.match(result.text, /\d+ characters omitted from the middle/);
  assert.doesNotMatch(result.text, /Full output saved/);
});

test("truncateOutput reports the exact number of omitted characters", () => {
  const output = "x".repeat(20_000);
  const result = truncateOutput(output);
  assert.match(result.text, /\.\.\. 4000 characters omitted from the middle\./);
});

test("truncateOutput points the model to the saved full output", () => {
  const result = truncateOutput("y".repeat(20_000), "/tmp/deepcode-output/abc.log");
  assert.match(result.text, /Full output saved to \/tmp\/deepcode-output\/abc\.log/);
});

test("Bash keeps a failure printed at the end of long output and saves the full output", async () => {
  const workspace = createTempWorkspace();
  const result = await handleBashTool(
    {
      command:
        "printf 'first-line\\n'; for i in $(seq 1 6000); do printf 'noise line %s\\n' $i; done; printf 'FINAL ERROR: boom\\n' >&2; exit 3",
    },
    createContext("bash-truncation-tail", workspace)
  );

  assert.equal(result.ok, false);
  assert.equal(result.metadata?.exitCode, 3);
  assert.equal(result.metadata?.truncated, true);
  const output = result.output ?? "";
  assert.match(output, /first-line/);
  assert.match(output, /FINAL ERROR: boom/);
  assert.doesNotMatch(output, /noise line 3000\n/);

  const fullOutputPath = result.metadata?.fullOutputPath;
  assert.equal(typeof fullOutputPath, "string");
  savedOutputs.push(fullOutputPath as string);
  assert.match(
    output,
    new RegExp(`Full output saved to ${(fullOutputPath as string).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`)
  );
  const saved = fs.readFileSync(fullOutputPath as string, "utf8");
  assert.match(saved, /noise line 3000\n/);
  assert.match(saved, /FINAL ERROR: boom/);
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(fullOutputPath as string).mode & 0o777, 0o600);
  }
});

test("Bash does not save a file when output fits", async () => {
  const workspace = createTempWorkspace();
  const result = await handleBashTool(
    { command: "printf 'small\\n'" },
    createContext("bash-truncation-small", workspace)
  );
  assert.equal(result.ok, true);
  assert.equal(result.metadata?.truncated, false);
  assert.equal(result.metadata?.fullOutputPath, undefined);
});
