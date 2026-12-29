// Fase 0: pruebas de concepto para los subagentes que editan. Nada de esto entra a Colmena tal cual.
// Adapta el worktreeService de Gemini CLI (Apache-2.0) y prueba con el aislamiento real de Colmena.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { buildSandboxArgs, detectSandboxSupport } from "/home/oem/dev/deepcode-cli/packages/core/src/common/sandbox";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "colmena-fase0-")));
const project = path.join(root, "proyecto");
const state = path.join(root, "estado");
const results: Array<[string, boolean, string]> = [];
const check = (name: string, ok: boolean, detail = "") => {
  results.push([name, ok, detail]);
  console.log(`${ok ? "OK  " : "FALLA"} ${name}${detail ? `: ${detail}` : ""}`);
};
const git = (cwd: string, args: string[], input?: string) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    input,
    env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" },
  });

// Un proyecto de ejemplo con pruebas, una dependencia en node_modules (ignorada) y un binario.
fs.mkdirSync(path.join(project, "src"), { recursive: true });
fs.mkdirSync(path.join(project, "node_modules", "suma"), { recursive: true });
fs.writeFileSync(path.join(project, "node_modules", "suma", "index.js"), "module.exports = (a, b) => a + b;\n");
fs.writeFileSync(path.join(project, ".gitignore"), "node_modules/\n");
fs.writeFileSync(path.join(project, "package.json"), JSON.stringify({ scripts: { test: "node --test" } }));
fs.writeFileSync(path.join(project, "src", "a.js"), "const suma = require('suma');\nmodule.exports = () => suma(1, 1);\n");
fs.writeFileSync(path.join(project, "src", "borrar.js"), "// se borra\n");
fs.writeFileSync(path.join(project, "logo.bin"), Buffer.from([0, 1, 2, 3, 255]));
fs.writeFileSync(path.join(project, "a.test.js"), "const t=require('node:test');const assert=require('node:assert');t('a',()=>assert.equal(require('./src/a')(),2));\n");
git(project, ["init", "-q"]);
git(project, ["add", "-A"]);
git(project, ["commit", "-qm", "base"]);

// El agente principal ya tiene cambios sin commitear: uno en un archivo seguido y un archivo nuevo.
fs.appendFileSync(path.join(project, "src", "a.js"), "// cambio sin commitear del agente principal\n");
fs.writeFileSync(path.join(project, "src", "nuevo.js"), "module.exports = 'nuevo';\n");

// 1. Partir del estado actual: git stash create (no toca la carpeta ni la lista de stashes) más los
// archivos nuevos no ignorados, que stash create no incluye.
const statusBefore = git(project, ["status", "--porcelain"]);
const stashListBefore = git(project, ["stash", "list"]);
let base = git(project, ["stash", "create"]).trim() || git(project, ["rev-parse", "HEAD"]).trim();
const untracked = git(project, ["ls-files", "--others", "--exclude-standard", "-z"]).split("\0").filter(Boolean);
check("stash create no toca la carpeta", git(project, ["status", "--porcelain"]) === statusBefore);
check("stash create no agrega stashes", git(project, ["stash", "list"]) === stashListBefore);
check("archivos nuevos detectados", untracked.includes("src/nuevo.js"), untracked.join(", "));
if (untracked.length > 0) {
  // Un commit con los archivos nuevos encima, armado con un índice temporal: el del usuario no se toca.
  const indexFile = path.join(root, "indice-temporal");
  const env = { ...process.env, GIT_INDEX_FILE: indexFile, GIT_AUTHOR_NAME: "colmena", GIT_AUTHOR_EMAIL: "c@c", GIT_COMMITTER_NAME: "colmena", GIT_COMMITTER_EMAIL: "c@c" };
  execFileSync("git", ["read-tree", base], { cwd: project, env });
  execFileSync("git", ["add", "--", ...untracked], { cwd: project, env });
  const tree = execFileSync("git", ["write-tree"], { cwd: project, env, encoding: "utf8" }).trim();
  base = execFileSync("git", ["commit-tree", tree, "-p", base, "-m", "colmena: estado para un subagente"], { cwd: project, env, encoding: "utf8" }).trim();
  fs.rmSync(indexFile, { force: true });
}
check("el índice del usuario sigue igual", git(project, ["status", "--porcelain"]) === statusBefore);

// createWorktree de Gemini, cambiado: fuera del proyecto y sin rama (--detach), para no dejar ramas.
const worktree = path.join(state, "worktrees", "sub-1");
fs.mkdirSync(path.dirname(worktree), { recursive: true });
git(project, ["worktree", "add", "--detach", worktree, base]);
check("el worktree ve el cambio sin commitear", fs.readFileSync(path.join(worktree, "src", "a.js"), "utf8").includes("sin commitear"));
check("el worktree ve el archivo nuevo", fs.existsSync(path.join(worktree, "src", "nuevo.js")));
check("no se creó ninguna rama", !git(project, ["branch", "--list"]).includes("worktree"));

// 3. node_modules enlazado desde la carpeta principal.
fs.symlinkSync(path.join(project, "node_modules"), path.join(worktree, "node_modules"));

// 4. El subagente trabaja dentro del aislamiento: escribe solo en su worktree.
const support = detectSandboxSupport();
check("aislamiento disponible", support.available, JSON.stringify(support));
const runSandboxed = (command: string) => {
  const args = buildSandboxArgs(
    { projectRoot: project, readOnlyProject: true, network: false, cwd: worktree, allowWrite: [worktree], home: path.join(root, "home"), stateDir: path.join(root, "estado-aislamiento"), pathValue: process.env.PATH },
    "/bin/bash",
    ["-c", command]
  );
  return spawnSync("bwrap", args, { encoding: "utf8", env: { PATH: process.env.PATH, HOME: path.join(root, "home") } });
};
fs.mkdirSync(path.join(root, "home"), { recursive: true });
const edits = runSandboxed(
  "printf 'module.exports = 3;\\n' > src/otro.js && rm src/borrar.js && printf '\\x00\\x09\\xff' > logo.bin && sed -i 's/suma(1, 1)/suma(1, 1) \\/\\/ editado por el subagente/' src/a.js && echo ok"
);
check("el subagente edita en su worktree", edits.status === 0, (edits.stderr || edits.stdout).trim().slice(0, 300));
const escape = runSandboxed(`echo malo > ${path.join(project, "src", "a.js")}`);
check("no puede escribir en la carpeta principal", escape.status !== 0 && !fs.readFileSync(path.join(project, "src", "a.js"), "utf8").includes("malo"));
const tests = runSandboxed("npm test 2>&1");
check("npm test corre en el worktree", tests.status === 0, tests.status === 0 ? "" : tests.stdout.slice(-400));
const status = runSandboxed("git status --porcelain 2>&1");
check("git status funciona en el aislamiento", status.status === 0, status.stdout.trim().split("\n").join(" | "));

// 5. hasWorktreeChanges de Gemini (sin node_modules, que es nuestro enlace).
fs.rmSync(path.join(worktree, "node_modules"));
const changed = git(worktree, ["status", "--porcelain"]).trim() !== "";
check("se detectan los cambios del subagente", changed);

// 2. Juntar los cambios de vuelta con git merge-file, archivo por archivo: base, el del usuario y el
// del subagente. Todo se prepara en memoria; si un solo archivo choca, no se escribe nada.
type Plan = { ok: true; writes: Array<[string, Buffer | null]> } | { ok: false; conflicts: string[] };
const showBase = (commit: string, file: string): Buffer | null => {
  const r = spawnSync("git", ["show", `${commit}:${file}`], { cwd: project });
  return r.status === 0 ? r.stdout : null;
};
const readOrNull = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file) : null);
const isBinary = (b: Buffer | null) => !!b && b.includes(0);
function planMerge(wt: string, baseCommit: string): Plan {
  const tracked = execFileSync("git", ["diff", "--name-only", "-z", baseCommit], { cwd: wt, encoding: "utf8" }).split("\0").filter(Boolean);
  const added = execFileSync("git", ["ls-files", "--others", "--exclude-standard", "-z"], { cwd: wt, encoding: "utf8" }).split("\0").filter(Boolean);
  const writes: Array<[string, Buffer | null]> = [];
  const conflicts: string[] = [];
  for (const file of [...new Set([...tracked, ...added])]) {
    if (file === "node_modules") continue; // nuestro enlace
    const baseVersion = showBase(baseCommit, file);
    const theirs = readOrNull(path.join(wt, file));
    const ours = readOrNull(path.join(project, file));
    const same = (x: Buffer | null, y: Buffer | null) => (x === null ? y === null : y !== null && x.equals(y));
    if (same(ours, theirs)) continue; // los dos llegaron a lo mismo
    if (same(ours, baseVersion)) { writes.push([file, theirs]); continue; } // el usuario no lo tocó
    if (ours === null || theirs === null || baseVersion === null || isBinary(ours) || isBinary(theirs) || isBinary(baseVersion)) { conflicts.push(file); continue; }
    const tmp = fs.mkdtempSync(path.join(root, "merge-"));
    const [o, b, t] = ["ours", "base", "theirs"].map((n) => path.join(tmp, n));
    fs.writeFileSync(o, ours); fs.writeFileSync(b, baseVersion); fs.writeFileSync(t, theirs);
    const merged = spawnSync("git", ["merge-file", "-p", o, b, t]);
    fs.rmSync(tmp, { recursive: true, force: true });
    if (merged.status === 0) writes.push([file, merged.stdout]);
    else conflicts.push(file);
  }
  return conflicts.length ? { ok: false, conflicts } : { ok: true, writes };
}
function applyPlan(plan: Extract<Plan, { ok: true }>) {
  for (const [file, content] of plan.writes) {
    const target = path.join(project, file);
    if (content === null) fs.rmSync(target, { force: true });
    else { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, content); }
  }
}

// El agente principal siguió trabajando en otra parte del mismo archivo mientras el subagente editaba.
fs.writeFileSync(path.join(project, "src", "a.js"), "// encabezado agregado por el agente principal\n" + fs.readFileSync(path.join(project, "src", "a.js"), "utf8"));
const indexBefore = git(project, ["diff", "--cached", "--name-only"]);
const plan1 = planMerge(worktree, base);
check("la fusión no encuentra conflictos", plan1.ok, plan1.ok ? `${plan1.writes.length} archivos` : plan1.conflicts.join(", "));
if (plan1.ok) applyPlan(plan1);
const a = fs.readFileSync(path.join(project, "src", "a.js"), "utf8");
check("quedan los dos cambios en a.js", a.includes("encabezado agregado") && a.includes("editado por el subagente") && a.includes("sin commitear"), a.replace(/\n/g, " | "));
check("archivo creado", fs.existsSync(path.join(project, "src", "otro.js")));
check("archivo borrado", !fs.existsSync(path.join(project, "src", "borrar.js")));
check("binario actualizado", fs.readFileSync(path.join(project, "logo.bin")).equals(Buffer.from([0, 9, 255])));
check("el archivo nuevo del agente principal sigue", fs.existsSync(path.join(project, "src", "nuevo.js")));
check("el índice del usuario no se tocó", git(project, ["diff", "--cached", "--name-only"]) === indexBefore);

// Un conflicto real: los dos cambian la misma línea. No debe quedar nada a medias.
const conflictBase = git(project, ["stash", "create"]).trim() || git(project, ["rev-parse", "HEAD"]).trim();
const wt2 = path.join(state, "worktrees", "sub-2");
git(project, ["worktree", "add", "--detach", wt2, conflictBase]);
fs.writeFileSync(path.join(wt2, "src", "a.js"), fs.readFileSync(path.join(wt2, "src", "a.js"), "utf8").replace("suma(1, 1)", "suma(2, 2)"));
fs.writeFileSync(path.join(wt2, "src", "nuevo2.js"), "x\n");
fs.writeFileSync(path.join(project, "src", "a.js"), fs.readFileSync(path.join(project, "src", "a.js"), "utf8").replace("suma(1, 1)", "suma(5, 5)"));
const snapshot = git(project, ["status", "--porcelain"]);
const plan2 = planMerge(wt2, conflictBase);
check("el conflicto se detecta antes de aplicar", !plan2.ok, plan2.ok ? "" : plan2.conflicts.join(", "));
check("nada quedó a medias", git(project, ["status", "--porcelain"]) === snapshot && !fs.existsSync(path.join(project, "src", "nuevo2.js")));

// cleanupWorktree de Gemini: sin rama que borrar, porque usamos --detach.
for (const wt of [worktree, wt2]) git(project, ["worktree", "remove", "--force", wt]);
check("worktrees borrados", !fs.existsSync(worktree) && !fs.existsSync(wt2) && !git(project, ["worktree", "list"]).includes("sub-"));

const failed = results.filter(([, ok]) => !ok);
console.log(`\n${results.length - failed.length}/${results.length} comprobaciones bien. Carpeta: ${root}`);
process.exit(failed.length ? 1 : 0);
