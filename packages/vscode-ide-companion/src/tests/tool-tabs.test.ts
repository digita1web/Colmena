import { test } from "node:test";
import assert from "node:assert/strict";
import { planToolTab } from "../tool-tabs.js";

const labels = {
  output: (tool: string) => `${tool}: output`,
  diff: (file: string) => `${file} (change)`,
  snippet: (file: string) => `${file} (part)`,
};
const tool = (name: string, args: Record<string, unknown>, result: Record<string, unknown>) => ({
  role: "tool",
  content: JSON.stringify({ ok: true, name, ...result }),
  meta: { function: { name, arguments: JSON.stringify(args) }, paramsMd: String(args.file_path ?? args.command ?? "") },
});

test("an edit opens a diff of the whole file, rebuilt from the file as it is now", () => {
  const file = "/p/src/cart.js";
  const now = "const a = 1;\nconst total = subtotal * (1 - d);\nmodule.exports = a;\n";
  const plan = planToolTab(
    tool(
      "edit",
      { file_path: file, old_string: "const total = subtotal;", new_string: "const total = subtotal * (1 - d);" },
      { metadata: { file_path: file } }
    ),
    (path) => (path === file ? now : null),
    labels
  );
  assert.deepEqual(plan, {
    kind: "diff",
    title: "cart.js (change)",
    fileName: "cart.js",
    before: "const a = 1;\nconst total = subtotal;\nmodule.exports = a;\n",
    afterPath: file,
  });
});

test("an edit that cannot be rebuilt unambiguously shows only the edited part", () => {
  const file = "/p/a.js";
  const ambiguous = planToolTab(
    tool("edit", { file_path: file, old_string: "x", new_string: "y" }, {}),
    () => "y y",
    labels
  );
  assert.deepEqual(ambiguous, { kind: "diff", title: "a.js (part)", fileName: "a.js", before: "x", after: "y" });
  const gone = planToolTab(tool("edit", { file_path: file, old_string: "x", new_string: "y" }, {}), () => null, labels);
  assert.equal(gone?.kind === "diff" && gone.after, "y");
});

test("a new file opens against nothing; an overwritten file and a read open the file", () => {
  assert.deepEqual(
    planToolTab(
      tool("write", { file_path: "/p/new.js", content: "x" }, { metadata: { type: "create", file_path: "/p/new.js" } }),
      () => "x",
      labels
    ),
    {
      kind: "diff",
      title: "new.js (change)",
      fileName: "new.js",
      before: "",
      afterPath: "/p/new.js",
    }
  );
  assert.deepEqual(
    planToolTab(
      tool("write", { file_path: "/p/old.js" }, { metadata: { type: "update", file_path: "/p/old.js" } }),
      () => "",
      labels
    ),
    {
      kind: "file",
      path: "/p/old.js",
      line: 1,
    }
  );
  assert.deepEqual(
    planToolTab(tool("read", { file_path: "/p/r.js", offset: 40 }, {}), () => "", labels),
    { kind: "file", path: "/p/r.js", line: 40 }
  );
});

test("a command opens with its full output; a failed tool shows its error", () => {
  assert.deepEqual(
    planToolTab(tool("bash", { command: "npm test" }, { output: "# pass 3" }), () => null, labels),
    {
      kind: "text",
      title: "Bash: output",
      content: "$ npm test\n\n# pass 3",
      language: "shellscript",
    }
  );
  const failed = {
    role: "tool",
    content: JSON.stringify({ ok: false, name: "WebSearch", error: "offline" }),
    meta: { paramsMd: "colmena" },
  };
  assert.deepEqual(
    planToolTab(failed, () => null, labels),
    { kind: "text", title: "WebSearch: output", content: "colmena\n\noffline", language: "plaintext" }
  );
  assert.equal(
    planToolTab({ role: "user", content: "hi" }, () => null, labels),
    null
  );
});
