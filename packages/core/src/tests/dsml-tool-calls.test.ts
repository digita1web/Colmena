import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDsmlToolCalls } from "../common/dsml-tool-calls";

const TC_START = "<｜DSML｜tool_calls>";
const TC_END = "</｜DSML｜tool_calls>";
const call = (name: string, params: Record<string, string>, string = "true") =>
  `<｜DSML｜invoke name="${name}">\n` +
  Object.entries(params)
    .map(([key, value]) => `<｜DSML｜parameter name="${key}" string="${string}">${value}</｜DSML｜parameter>\n`)
    .join("") +
  "</｜DSML｜invoke>";

test("a DSML tool call written as text is read back, with the text around it", () => {
  const parsed = parseDsmlToolCalls(`Let me check. ${TC_START}\n${call("bash", { command: "ls -la" })}\n${TC_END}`);
  assert.equal(parsed.status, "calls");
  if (parsed.status !== "calls") return;
  assert.equal(parsed.text, "Let me check.");
  assert.deepEqual(parsed.calls, [{ name: "bash", arguments: JSON.stringify({ command: "ls -la" }) }]);
});

test("without the opening wrapper (long context, vLLM #48931) the call is still found", () => {
  const parsed = parseDsmlToolCalls(`${call("read", { path: "a.ts" })}\n${TC_END}`);
  assert.equal(parsed.status, "calls");
  if (parsed.status === "calls") assert.equal(parsed.text, "");
});

test("V3.2's function_calls wrapper and an ASCII bar are accepted", () => {
  const v32 = parseDsmlToolCalls(`${TC_START.replace("tool_calls", "function_calls")}${call("read", { path: "a" })}`);
  assert.equal(v32.status, "calls");
  const ascii = parseDsmlToolCalls(call("read", { path: "a" }).replace(/｜/g, "|"));
  assert.equal(ascii.status, "calls");
});

test("a value with > inside (a shell redirect) is kept whole, and no marker leaks into the arguments", () => {
  const parsed = parseDsmlToolCalls(call("bash", { command: "echo hi > out.txt && cat <in.txt" }));
  assert.equal(parsed.status, "calls");
  if (parsed.status !== "calls") return;
  assert.equal(JSON.parse(parsed.calls[0]!.arguments).command, "echo hi > out.txt && cat <in.txt");
  assert.doesNotMatch(parsed.calls[0]!.arguments, /DSML/);
});

test("values not marked as strings are JSON; several calls keep their order", () => {
  const parsed = parseDsmlToolCalls(
    call("read", { path: '"a.ts"', limit: "20" }, "false") + "\n" + call("bash", { command: "npm test" })
  );
  assert.equal(parsed.status, "calls");
  if (parsed.status !== "calls") return;
  assert.deepEqual(JSON.parse(parsed.calls[0]!.arguments), { path: "a.ts", limit: 20 });
  assert.deepEqual(
    parsed.calls.map((c) => c.name),
    ["read", "bash"]
  );
});

test("half a call runs nothing: an invoke or a parameter cut short is incomplete", () => {
  assert.equal(
    parseDsmlToolCalls(
      `${TC_START}<｜DSML｜invoke name="bash">\n<｜DSML｜parameter name="command" string="true">rm -rf`
    ).status,
    "incomplete"
  );
  assert.equal(
    parseDsmlToolCalls(
      `<｜DSML｜invoke name="bash"><｜DSML｜parameter name="command" string="true">ls</｜DSML｜invoke>`
    ).status,
    "incomplete"
  );
  assert.equal(
    parseDsmlToolCalls(`<｜DSML｜invoke name="rm -rf /">x</｜DSML｜invoke>`).status,
    "incomplete",
    "a strange tool name is not a call"
  );
});

test("text without DSML is left alone", () => {
  assert.equal(parseDsmlToolCalls("Done. The tests pass.").status, "none");
  assert.equal(parseDsmlToolCalls("Use <invoke> tags in XML").status, "none");
});

test("only a block that ends the answer, outside a code fence, counts (review)", () => {
  const block = call("bash", { command: "echo hi > out.txt" });
  assert.equal(parseDsmlToolCalls(`Example:\n\`\`\`\n${block}\n\`\`\``).status, "none", "inside a code fence");
  assert.equal(parseDsmlToolCalls(`${block}\nand then some prose after it`).status, "none", "followed by prose");
  assert.equal(parseDsmlToolCalls('use <|DSML|invoke name="x"> in the docs').status, "none", "a mention in prose");
  assert.equal(parseDsmlToolCalls(`Sure. ${block}`).status, "calls", "a real call at the end");
});

test("a call cut short keeps the answer text unchanged", () => {
  const text =
    'Running it now. <｜DSML｜invoke name="bash">\n<｜DSML｜parameter name="command" string="true">rm -rf build';
  const parsed = parseDsmlToolCalls(text);
  assert.equal(parsed.status, "incomplete");
  if (parsed.status === "incomplete") assert.equal(parsed.text, text);
});
