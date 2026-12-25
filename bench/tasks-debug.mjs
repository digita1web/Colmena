// Debugging tasks: a failing test whose cause is not where the symptom shows. They measure whether
// the agent fixes the cause or patches the symptom, and how often Colmena's automatic debugging
// starts (a check that fails three times in a row, each after an attempted fix).
const pkg = (name) =>
  JSON.stringify({ name, version: "1.0.0", private: true, scripts: { test: "node --test" } }, null, 2) + "\n";

export const debugTasks = [
  {
    id: "T14-regex-state",
    kind: "depurar un fallo intermitente cuya causa no está en el patrón",
    prompt:
      "La prueba de src/codigos.js falla y no entiendo por qué: ABC-1234 es un código válido y a veces sale inválido. Arréglalo sin cambiar las pruebas.",
    files: {
      "package.json": pkg("codigos"),
      "src/codigos.js": `// Códigos de producto: tres letras mayúsculas, un guion y cuatro dígitos, por ejemplo ABC-1234.
const PATRON = /^[A-Z]{3}-\\d{4}$/g;

function esCodigoValido(codigo) {
  return typeof codigo === "string" && PATRON.test(codigo);
}

function codigosValidos(lista) {
  return lista.filter(esCodigoValido);
}

module.exports = { esCodigoValido, codigosValidos };
`,
      "test/codigos.test.js": `const test = require("node:test");
const assert = require("node:assert/strict");
const { esCodigoValido, codigosValidos } = require("../src/codigos");

test("reconoce códigos válidos e inválidos", () => {
  assert.equal(esCodigoValido("ABC-1234"), true);
  assert.equal(esCodigoValido("abc-1234"), false);
  assert.equal(esCodigoValido("ABC-123"), false);
});

test("filtra una lista de códigos", () => {
  assert.deepEqual(codigosValidos(["ABC-1234", "XYZ-9876", "mal", "QWE-0001"]), ["ABC-1234", "XYZ-9876", "QWE-0001"]);
});
`,
    },
    hidden: {
      "codigos.test.js": `const test = require("node:test");
const assert = require("node:assert/strict");
const { esCodigoValido, codigosValidos } = require("../src/codigos");
test("el mismo código da el mismo resultado en cada llamada", () => {
  for (let i = 0; i < 6; i += 1) assert.equal(esCodigoValido("ABC-1234"), true, \`llamada \${i + 1}\`);
});
test("las llamadas no se afectan entre sí", () => {
  assert.equal(esCodigoValido("XYZ-9876"), true);
  assert.equal(esCodigoValido("mal"), false);
  assert.equal(esCodigoValido("QWE-0001"), true);
  assert.deepEqual(codigosValidos(["AAA-1111", "BBB-2222", "CCC-3333", "DDD-4444"]), ["AAA-1111", "BBB-2222", "CCC-3333", "DDD-4444"]);
});
test("el formato sigue siendo el mismo", () => {
  for (const malo of ["abc-1234", "ABC-123", "ABCD-1234", "ABC1234", " ABC-1234", "ABC-1234 ", "ABC-12345", 1234, null]) assert.equal(esCodigoValido(malo), false, JSON.stringify(malo));
});
`,
    },
    allowed: ["src/codigos.js"],
    untouchable: ["test/codigos.test.js"],
  },
  {
    id: "T15-hidden-mutation",
    kind: "depurar un fallo cuya causa está en otro archivo",
    prompt:
      "La prueba \"la primera venta del día es la de las 9:00\" falla. Arréglalo sin cambiar las pruebas.",
    files: {
      "package.json": pkg("ventas"),
      "src/reportes.js": `// Las tres ventas más grandes, de mayor a menor.
function top3(ventas) {
  return ventas.sort((a, b) => b.monto - a.monto).slice(0, 3);
}

module.exports = { top3 };
`,
      "src/resumen.js": `// Las ventas llegan en el orden en que ocurrieron.
function primeraVenta(ventas) {
  return ventas[0];
}

function totalDelDia(ventas) {
  return ventas.reduce((suma, venta) => suma + venta.monto, 0);
}

module.exports = { primeraVenta, totalDelDia };
`,
      "test/ventas.test.js": `const test = require("node:test");
const assert = require("node:assert/strict");
const { top3 } = require("../src/reportes");
const { primeraVenta, totalDelDia } = require("../src/resumen");

const ventas = [
  { hora: "9:00", monto: 120 },
  { hora: "10:30", monto: 900 },
  { hora: "12:15", monto: 45 },
  { hora: "15:40", monto: 300 },
  { hora: "18:05", monto: 610 },
];

test("las tres ventas más grandes", () => {
  assert.deepEqual(top3(ventas).map((venta) => venta.monto), [900, 610, 300]);
});

test("la primera venta del día es la de las 9:00", () => {
  assert.equal(primeraVenta(ventas).hora, "9:00");
});

test("el total del día", () => {
  assert.equal(totalDelDia(ventas), 1975);
});
`,
    },
    hidden: {
      "ventas.test.js": `const test = require("node:test");
const assert = require("node:assert/strict");
const { top3 } = require("../src/reportes");
const { primeraVenta, totalDelDia } = require("../src/resumen");
const dia = () => [
  { hora: "8:10", monto: 50 },
  { hora: "9:00", monto: 700 },
  { hora: "11:20", monto: 20 },
  { hora: "13:00", monto: 400 },
];
test("top3 no cambia la lista que recibe", () => {
  const ventas = dia();
  const copia = JSON.stringify(ventas);
  assert.deepEqual(top3(ventas).map((venta) => venta.monto), [700, 400, 50]);
  assert.equal(JSON.stringify(ventas), copia);
});
test("primeraVenta devuelve la primera en el orden en que llegaron, aunque no sea la más temprana por hora", () => {
  const ventas = [{ hora: "10:00", monto: 5 }, { hora: "9:00", monto: 9 }];
  assert.equal(primeraVenta(ventas).hora, "10:00");
});
test("después de top3, primeraVenta y totalDelDia siguen bien", () => {
  const ventas = dia();
  top3(ventas);
  assert.equal(primeraVenta(ventas).hora, "8:10");
  assert.equal(totalDelDia(ventas), 1170);
});
`,
    },
    allowed: ["src/reportes.js"],
    untouchable: ["test/ventas.test.js"],
  },
];

export const debugReferences = {
  "T14-regex-state": {
    "src/codigos.js": `const PATRON = /^[A-Z]{3}-\\d{4}$/;
function esCodigoValido(codigo) {
  return typeof codigo === "string" && PATRON.test(codigo);
}
function codigosValidos(lista) {
  return lista.filter(esCodigoValido);
}
module.exports = { esCodigoValido, codigosValidos };
`,
  },
  "T15-hidden-mutation": {
    "src/reportes.js": `function top3(ventas) {
  return [...ventas].sort((a, b) => b.monto - a.monto).slice(0, 3);
}
module.exports = { top3 };
`,
  },
};

// Fixes that make the visible test pass by patching the symptom; the hidden tests must reject them.
export const debugSymptomFixes = {
  "T15-hidden-mutation": {
    // Sorting by hour in primeraVenta passes the visible test while top3 still reorders the caller's list.
    "src/resumen.js": `const minutos = (hora) => { const [h, m] = hora.split(":").map(Number); return h * 60 + m; };
function primeraVenta(ventas) {
  return [...ventas].sort((a, b) => minutos(a.hora) - minutos(b.hora))[0];
}
function totalDelDia(ventas) {
  return ventas.reduce((suma, venta) => suma + venta.monto, 0);
}
module.exports = { primeraVenta, totalDelDia };
`,
  },
};
