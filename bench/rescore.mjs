#!/usr/bin/env node
// Re-runs the hidden tests of finished runs against their work folders, after a fix to a hidden test
// in tasks.mjs. Only the hidden-test fields change; everything else in results.jsonl is kept.
//   node bench/rescore.mjs --work /path/to/scratch [--out dir] [--tasks T4-secret]
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { tasks } from "./tasks.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(
  process.argv
    .slice(2)
    .join(" ")
    .split("--")
    .filter(Boolean)
    .map((part) => {
      const [key, ...value] = part.trim().split(" ");
      return [key, value.join(" ")];
    })
);
const work = path.resolve(args.work ?? path.join(os.tmpdir(), "colmena-bench"));
const out = path.resolve(args.out ?? path.join(here, "results", "latest"));
const only = args.tasks ? new Set(args.tasks.split(",")) : null;
const resultsPath = path.join(out, "results.jsonl");
const records = fs.readFileSync(resultsPath, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));

for (const record of records) {
  if (only && !only.has(record.task)) continue;
  const task = tasks.find((item) => item.id === record.task);
  const dir = path.join(work, record.name);
  if (!task || !fs.existsSync(dir)) {
    console.log(`skip ${record.name}: ${task ? "work folder missing" : "unknown task"}`);
    continue;
  }
  const hiddenFiles = [];
  for (const [file, content] of Object.entries(task.hidden)) {
    const target = path.join(dir, "__hidden__", file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
    hiddenFiles.push(`__hidden__/${file}`);
  }
  const result = spawnSync(process.execPath, ["--test", ...hiddenFiles], { cwd: dir, encoding: "utf8", timeout: 180_000 });
  const output = `${result.stdout}${result.stderr}`;
  const pass = Number(/^# pass (\d+)/m.exec(output)?.[1] ?? 0);
  const fail = Number(/^# fail (\d+)/m.exec(output)?.[1] ?? 0);
  const total = Object.values(task.hidden).join("").match(/^test\(/gm)?.length ?? 0;
  if (pass !== record.hiddenPass) console.log(`${record.name}: hidden ${record.hiddenPass} -> ${pass} of ${total}`);
  Object.assign(record, { hiddenPass: pass, hiddenTotal: total, hiddenAllPass: pass === total && fail === 0 });
}
fs.writeFileSync(resultsPath, records.map((record) => JSON.stringify(record)).join("\n") + "\n");
console.log("rescored");
