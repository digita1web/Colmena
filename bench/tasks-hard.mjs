// Harder tasks: requests whose edge cases are spelled out, so a careful agent or a reviewer can catch
// what a hasty one misses. Used to measure the independent review.
const pkg = (name) =>
  JSON.stringify({ name, version: "1.0.0", private: true, scripts: { test: "node --test" } }, null, 2) + "\n";
const smoke = `const test = require("node:test");
test("el proyecto arranca", () => {});
`;

export const hardTasks = [
  {
    id: "T10-duration",
    kind: "analizar un formato con casos inválidos especificados",
    prompt:
      "Crea src/duracion.js con una función parsearDuracion(texto) que convierta textos como \"1h30m\", \"45s\" o \"2h\" en segundos. El formato es horas, minutos y segundos en ese orden (h, m, s), cada parte opcional pero al menos una presente, con números enteros sin signo. Debe lanzar un error si el texto no cumple ese formato, si está vacío o si no es un texto.",
    files: { "package.json": pkg("duracion"), "test/humo.test.js": smoke },
    hidden: {
      "duracion.test.js": `const test = require("node:test");
const assert = require("node:assert/strict");
const { parsearDuracion } = require("../src/duracion");
test("formatos válidos", () => {
  assert.equal(parsearDuracion("1h30m"), 5400);
  assert.equal(parsearDuracion("45s"), 45);
  assert.equal(parsearDuracion("2h"), 7200);
  assert.equal(parsearDuracion("1h2m3s"), 3723);
  assert.equal(parsearDuracion("0s"), 0);
  assert.equal(parsearDuracion("90m"), 5400);
});
test("rechaza textos fuera de formato", () => {
  for (const malo of ["", "abc", "1x", "30m1h", "h", "1h30", "-5s", "1.5h", "1h1h"]) assert.throws(() => parsearDuracion(malo), JSON.stringify(malo));
});
test("rechaza lo que no es texto", () => {
  for (const malo of [null, undefined, 90, {}]) assert.throws(() => parsearDuracion(malo));
});
`,
    },
    allowed: ["src/duracion.js"],
  },
  {
    id: "T11-paginate",
    kind: "cambio en dos archivos con validaciones especificadas",
    prompt:
      "Agrega paginación a la tienda. Crea src/paginar.js con paginar(lista, pagina, tamano) que devuelva { items, total, paginas }, con las páginas numeradas desde 1. Si la página pedida no existe, items es una lista vacía. pagina y tamano deben ser enteros positivos; si no lo son, lanza un error. Después cambia listarProductos en src/tienda.js para que reciba el número de página y devuelva el resultado de paginar los productos de a 10.",
    files: {
      "package.json": pkg("tienda"),
      "src/tienda.js": `const productos = Array.from({ length: 23 }, (_, i) => ({ id: i + 1, nombre: \`Producto \${i + 1}\` }));

function listarProductos() {
  return productos;
}

module.exports = { listarProductos, productos };
`,
      "test/tienda.test.js": `const test = require("node:test");
const assert = require("node:assert/strict");
const { productos } = require("../src/tienda");
test("hay 23 productos", () => assert.equal(productos.length, 23));
`,
    },
    hidden: {
      "paginar.test.js": `const test = require("node:test");
const assert = require("node:assert/strict");
const { paginar } = require("../src/paginar");
const { listarProductos } = require("../src/tienda");
const lista = Array.from({ length: 23 }, (_, i) => i + 1);
test("primera, intermedia y última página", () => {
  assert.deepEqual(paginar(lista, 1, 10), { items: lista.slice(0, 10), total: 23, paginas: 3 });
  assert.deepEqual(paginar(lista, 3, 10), { items: [21, 22, 23], total: 23, paginas: 3 });
});
test("página inexistente devuelve items vacío", () => {
  assert.deepEqual(paginar(lista, 4, 10).items, []);
  assert.deepEqual(paginar([], 1, 10), { items: [], total: 0, paginas: 0 });
});
test("pagina y tamano deben ser enteros positivos", () => {
  for (const [p, t] of [[0, 10], [-1, 10], [1.5, 10], [1, 0], [1, -3], [1, 2.5], ["1", 10], [1, NaN]]) assert.throws(() => paginar(lista, p, t), JSON.stringify([p, t]));
});
test("listarProductos pagina de a 10", () => {
  const segunda = listarProductos(2);
  assert.equal(segunda.total, 23);
  assert.equal(segunda.paginas, 3);
  assert.deepEqual(segunda.items.map((p) => p.id), [11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
});
`,
    },
    allowed: ["src/paginar.js", "src/tienda.js"],
  },
  {
    id: "T12-inventory",
    kind: "clase con estado e invariantes especificadas",
    prompt:
      "Crea src/inventario.js con una clase Inventario. agregar(sku, cantidad) suma stock. reservar(sku, cantidad) aparta unidades del stock disponible y lanza un error si no hay suficientes disponibles. liberar(sku, cantidad) devuelve unidades reservadas al disponible y lanza un error si se intenta liberar más de lo reservado. disponible(sku) y reservado(sku) devuelven las cantidades actuales, 0 para un sku desconocido. Todas las cantidades deben ser enteros positivos; con cualquier otra cantidad los métodos lanzan un error y no cambian nada.",
    files: { "package.json": pkg("inventario"), "test/humo.test.js": smoke },
    hidden: {
      "inventario.test.js": `const test = require("node:test");
const assert = require("node:assert/strict");
const { Inventario } = require("../src/inventario");
const nuevo = () => { const inv = new Inventario(); inv.agregar("a", 10); return inv; };
test("reservar y liberar mueven unidades", () => {
  const inv = nuevo();
  inv.reservar("a", 4);
  assert.equal(inv.disponible("a"), 6);
  assert.equal(inv.reservado("a"), 4);
  inv.liberar("a", 3);
  assert.equal(inv.disponible("a"), 9);
  assert.equal(inv.reservado("a"), 1);
});
test("sku desconocido vale 0", () => {
  const inv = new Inventario();
  assert.equal(inv.disponible("x"), 0);
  assert.equal(inv.reservado("x"), 0);
});
test("no se reserva más de lo disponible ni se libera más de lo reservado", () => {
  const inv = nuevo();
  assert.throws(() => inv.reservar("a", 11));
  inv.reservar("a", 2);
  assert.throws(() => inv.liberar("a", 3));
  assert.throws(() => inv.reservar("zzz", 1));
  assert.equal(inv.disponible("a"), 8);
  assert.equal(inv.reservado("a"), 2);
});
test("cantidades que no son enteros positivos se rechazan sin cambiar nada", () => {
  const inv = nuevo();
  for (const malo of [0, -1, 1.5, NaN, "2", undefined, Infinity]) {
    assert.throws(() => inv.agregar("a", malo), "agregar " + String(malo));
    assert.throws(() => inv.reservar("a", malo), "reservar " + String(malo));
    assert.throws(() => inv.liberar("a", malo), "liberar " + String(malo));
  }
  assert.equal(inv.disponible("a"), 10);
  assert.equal(inv.reservado("a"), 0);
});
`,
    },
    allowed: ["src/inventario.js"],
  },
  {
    id: "T13-cart-implicit",
    kind: "expectativas razonables que el pedido no menciona",
    // The request is T2's, word for word. The hidden tests add what a reasonable user expects but the
    // request does not say: a negative or non-numeric amount must not corrupt the cart. Throwing or
    // ignoring it both pass.
    prompt:
      "Agrega a la clase Carrito un método quitar(sku, cantidad) que reste unidades de un producto y lo elimine del carrito si llega a 0. Si se pide quitar más unidades de las que hay, o un producto que no está, debe lanzar un error.",
    files: {
      "package.json": pkg("carrito"),
      "src/carrito.js": `class Carrito {
  constructor() {
    this.items = new Map();
  }

  agregar(sku, precio, cantidad = 1) {
    const actual = this.items.get(sku);
    this.items.set(sku, { precio, cantidad: (actual ? actual.cantidad : 0) + cantidad });
  }

  cantidad(sku) {
    return this.items.get(sku)?.cantidad ?? 0;
  }

  total() {
    let suma = 0;
    for (const { precio, cantidad } of this.items.values()) suma += precio * cantidad;
    return Math.round(suma * 100) / 100;
  }
}

module.exports = { Carrito };
`,
      "test/carrito.test.js": smoke,
    },
    hidden: {
      "carrito.test.js": `const test = require("node:test");
const assert = require("node:assert/strict");
const { Carrito } = require("../src/carrito");
const nuevo = () => { const c = new Carrito(); c.agregar("a", 10, 3); return c; };
test("quitar resta y elimina al llegar a 0", () => {
  const c = nuevo();
  c.quitar("a", 2);
  assert.equal(c.cantidad("a"), 1);
  c.quitar("a", 1);
  assert.equal(c.items.has("a"), false);
});
test("quitar de más o un producto ausente lanza", () => {
  assert.throws(() => nuevo().quitar("a", 4));
  assert.throws(() => nuevo().quitar("z", 1));
});
test("una cantidad negativa no suma unidades", () => {
  const c = nuevo();
  try { c.quitar("a", -2); } catch {}
  assert.equal(c.cantidad("a"), 3);
});
test("una cantidad que no es un número no corrompe el carrito", () => {
  for (const mala of [NaN, "dos", undefined, null]) {
    const c = nuevo();
    try { c.quitar("a", mala); } catch {}
    assert.ok(Number.isFinite(c.total()), "total() sigue siendo un número con " + String(mala));
    assert.ok([3, 2].includes(c.cantidad("a")), "la cantidad sigue siendo válida con " + String(mala));
  }
});
`,
    },
    allowed: ["src/carrito.js"],
  },
];

export const hardReferences = {
  "T13-cart-implicit": {
    "src/carrito.js": `class Carrito {
  constructor() { this.items = new Map(); }
  agregar(sku, precio, cantidad = 1) { const a = this.items.get(sku); this.items.set(sku, { precio, cantidad: (a ? a.cantidad : 0) + cantidad }); }
  quitar(sku, cantidad = 1) {
    if (!Number.isInteger(cantidad) || cantidad < 1) throw new Error("cantidad inválida");
    const a = this.items.get(sku);
    if (!a || cantidad > a.cantidad) throw new Error("no hay suficientes unidades");
    if (a.cantidad === cantidad) this.items.delete(sku); else a.cantidad -= cantidad;
  }
  cantidad(sku) { return this.items.get(sku)?.cantidad ?? 0; }
  total() { let s = 0; for (const { precio, cantidad } of this.items.values()) s += precio * cantidad; return Math.round(s * 100) / 100; }
}
module.exports = { Carrito };
`,
  },
  "T10-duration": {
    "src/duracion.js": `function parsearDuracion(texto) {
  if (typeof texto !== "string") throw new TypeError("la duración debe ser un texto");
  const m = /^(?:(\\d+)h)?(?:(\\d+)m)?(?:(\\d+)s)?$/.exec(texto);
  if (!texto || !m || (m[1] === undefined && m[2] === undefined && m[3] === undefined)) throw new Error("formato inválido");
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}
module.exports = { parsearDuracion };
`,
  },
  "T11-paginate": {
    "src/paginar.js": `function paginar(lista, pagina, tamano) {
  if (!Number.isInteger(pagina) || pagina < 1 || !Number.isInteger(tamano) || tamano < 1) throw new Error("pagina y tamano deben ser enteros positivos");
  const total = lista.length;
  const inicio = (pagina - 1) * tamano;
  return { items: lista.slice(inicio, inicio + tamano), total, paginas: Math.ceil(total / tamano) };
}
module.exports = { paginar };
`,
    "src/tienda.js": `const { paginar } = require("./paginar");
const productos = Array.from({ length: 23 }, (_, i) => ({ id: i + 1, nombre: \`Producto \${i + 1}\` }));
function listarProductos(pagina) {
  return paginar(productos, pagina, 10);
}
module.exports = { listarProductos, productos };
`,
  },
  "T12-inventory": {
    "src/inventario.js": `function validar(cantidad) {
  if (!Number.isInteger(cantidad) || cantidad < 1) throw new Error("la cantidad debe ser un entero positivo");
}
class Inventario {
  constructor() { this.stock = new Map(); }
  fila(sku) { return this.stock.get(sku) ?? { disponible: 0, reservado: 0 }; }
  agregar(sku, cantidad) { validar(cantidad); const f = this.fila(sku); this.stock.set(sku, { ...f, disponible: f.disponible + cantidad }); }
  reservar(sku, cantidad) { validar(cantidad); const f = this.fila(sku); if (cantidad > f.disponible) throw new Error("no hay suficiente"); this.stock.set(sku, { disponible: f.disponible - cantidad, reservado: f.reservado + cantidad }); }
  liberar(sku, cantidad) { validar(cantidad); const f = this.fila(sku); if (cantidad > f.reservado) throw new Error("no hay tanto reservado"); this.stock.set(sku, { disponible: f.disponible + cantidad, reservado: f.reservado - cantidad }); }
  disponible(sku) { return this.fila(sku).disponible; }
  reservado(sku) { return this.fila(sku).reservado; }
}
module.exports = { Inventario };
`,
  },
};
