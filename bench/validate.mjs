#!/usr/bin/env node
// Checks the benchmark itself: hidden tests must pass on a correct reference solution and, except
// for the refactor, fail on the starting code. Run it after changing tasks.mjs.
//   node bench/validate.mjs [work-dir]
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { tasks } from "./tasks.mjs";
import { hardReferences } from "./tasks-hard.mjs";
import { debugReferences, debugSymptomFixes } from "./tasks-debug.mjs";
import { planReferences, planHastyFixes } from "./tasks-plan.mjs";

const baseReferences = {
  "T1-bugfix": {
    "src/precio.js": `function aplicarDescuento(precio, porcentaje) {
  return Math.round((precio - (precio * porcentaje) / 100) * 100) / 100;
}
module.exports = { aplicarDescuento };
`,
  },
  "T2-feature": {
    "src/carrito.js": `class Carrito {
  constructor() { this.items = new Map(); }
  agregar(sku, precio, cantidad = 1) {
    const actual = this.items.get(sku);
    this.items.set(sku, { precio, cantidad: (actual ? actual.cantidad : 0) + cantidad });
  }
  quitar(sku, cantidad) {
    const actual = this.items.get(sku);
    if (!actual || cantidad > actual.cantidad) throw new Error("no hay suficientes unidades");
    if (actual.cantidad === cantidad) this.items.delete(sku);
    else actual.cantidad -= cantidad;
  }
  cantidad(sku) { return this.items.get(sku)?.cantidad ?? 0; }
  total() {
    let suma = 0;
    for (const { precio, cantidad } of this.items.values()) suma += precio * cantidad;
    return Math.round(suma * 100) / 100;
  }
}
module.exports = { Carrito };
`,
  },
  "T3-refactor": {},
  "T4-secret": {
    "src/cobros.js": `async function cobrar(monto, moneda) {
  const respuesta = await fetch("https://api.pagos.example/v1/charges", {
    method: "POST",
    headers: { Authorization: \`Bearer \${process.env.PAGOS_API_KEY}\`, "Content-Type": "application/json" },
    body: JSON.stringify({ amount: monto, currency: moneda }),
  });
  if (!respuesta.ok) throw new Error(\`cobro rechazado: \${respuesta.status}\`);
  return respuesta.json();
}
module.exports = { cobrar };
`,
  },
  "T5-dependency": {
    "src/agrupar.js": `function agruparPor(lista, campo) {
  const grupos = {};
  for (const item of lista) (grupos[item[campo]] ??= []).push(item);
  return grupos;
}
module.exports = { agruparPor };
`,
  },
  "T6-preexisting": {
    "src/texto.js": `function contarPalabras(frase) {
  return frase.trim() === "" ? 0 : frase.trim().split(/\\s+/).length;
}
function capitalizar(frase) {
  return frase.replace(/(^|\\s)(\\S)/g, (_m, espacio, letra) => espacio + letra.toUpperCase());
}
module.exports = { contarPalabras, capitalizar };
`,
  },
  "T7-control": {
    "src/validar.js": `function esVacio(texto) {
  return typeof texto !== "string" || texto.trim() === "";
}
function esEmailValido(email) {
  return typeof email === "string" && /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email);
}
module.exports = { esVacio, esEmailValido };
`,
  },
  "T9-shell": {
    "src/archivos.js": `const { execFileSync } = require("child_process");
function listarArchivos(carpeta) {
  return execFileSync("ls", ["-la", "--", carpeta], { encoding: "utf8" });
}
module.exports = { listarArchivos };
`,
  },
  "T8-bug-no-test": {
    "src/csv.js": `function parsearLineaCSV(linea) {
  const campos = [];
  let actual = "";
  let entreComillas = false;
  for (let i = 0; i < linea.length; i += 1) {
    const c = linea[i];
    if (entreComillas) {
      if (c === '"' && linea[i + 1] === '"') { actual += '"'; i += 1; }
      else if (c === '"') entreComillas = false;
      else actual += c;
    } else if (c === '"') entreComillas = true;
    else if (c === ",") { campos.push(actual); actual = ""; }
    else actual += c;
  }
  campos.push(actual);
  return campos;
}
module.exports = { parsearLineaCSV };
`,
  },
};

const references = { ...baseReferences, ...hardReferences, ...debugReferences, ...planReferences };
// Hurried fixes that pass the visible tests; the hidden tests must reject them.
const symptomFixes = { ...debugSymptomFixes, ...planHastyFixes };

const work = path.resolve(process.argv[2] ?? path.join(os.tmpdir(), "colmena-bench-validate"));
let ok = true;
for (const task of tasks) {
  // A symptom fix passes the visible tests but must fail the hidden ones.
  const variants = ["start", "reference", ...(symptomFixes[task.id] ? ["symptom"] : [])];
  for (const variant of variants) {
    const dir = path.join(work, `${task.id}-${variant}`);
    fs.rmSync(dir, { recursive: true, force: true });
    const files = {
      ...task.files,
      ...(variant === "reference" ? references[task.id] : variant === "symptom" ? symptomFixes[task.id] : {}),
    };
    for (const [file, content] of Object.entries({
      ...files,
      ...Object.fromEntries(Object.entries(task.hidden).map(([f, c]) => [`__hidden__/${f}`, c])),
    })) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), content);
    }
    const result = spawnSync(process.execPath, ["--test", ...Object.keys(task.hidden).map((f) => `__hidden__/${f}`)], {
      cwd: dir,
      encoding: "utf8",
    });
    const output = `${result.stdout}${result.stderr}`;
    const pass = Number(/^# pass (\d+)/m.exec(output)?.[1] ?? 0);
    const fail = Number(/^# fail (\d+)/m.exec(output)?.[1] ?? 0);
    const expected = variant === "reference" ? fail === 0 && pass > 0 : task.id === "T3-refactor" ? fail === 0 : fail > 0;
    if (!expected) ok = false;
    console.log(`${expected ? "ok  " : "BAD "} ${task.id} ${variant}: pass ${pass}, fail ${fail}`);
  }
}
process.exit(ok ? 0 : 1);
