// Planning tasks: a feature across several files whose rules are all written in the request, some
// easy to skip when coding straight away. They measure whether a plan written before the first edit
// (Colmena's automatic plan) gets more of the rules right.
const pkg = (name) =>
  JSON.stringify({ name, version: "1.0.0", private: true, scripts: { test: "node --test" } }, null, 2) + "\n";

const carrito = `class Carrito {
  constructor() {
    this.items = new Map();
  }

  agregar(sku, precio, cantidad = 1) {
    const actual = this.items.get(sku);
    this.items.set(sku, { precio, cantidad: (actual ? actual.cantidad : 0) + cantidad });
  }

  quitar(sku, cantidad = 1) {
    const actual = this.items.get(sku);
    if (!actual || cantidad > actual.cantidad) throw new Error("no hay suficientes unidades");
    if (actual.cantidad === cantidad) this.items.delete(sku);
    else actual.cantidad -= cantidad;
  }

  subtotal() {
    let suma = 0;
    for (const { precio, cantidad } of this.items.values()) suma += precio * cantidad;
    return Math.round(suma * 100) / 100;
  }
}

module.exports = { Carrito };
`;

const pedido = `const IMPUESTO = 0.19;
const redondear = (monto) => Math.round(monto * 100) / 100;

function crearPedido(carrito) {
  const items = [...carrito.items].map(([sku, { precio, cantidad }]) => ({ sku, precio, cantidad }));
  const subtotal = carrito.subtotal();
  const impuesto = redondear(subtotal * IMPUESTO);
  return { items, subtotal, impuesto, total: redondear(subtotal + impuesto) };
}

module.exports = { crearPedido };
`;

const smoke = `const test = require("node:test");
const assert = require("node:assert/strict");
const { Carrito } = require("../src/carrito");
const { crearPedido } = require("../src/pedido");
test("el pedido suma el impuesto", () => {
  const c = new Carrito();
  c.agregar("a", 100);
  assert.deepEqual(crearPedido(c).total, 119);
});
`;

export const planTasks = [
  {
    id: "T16-coupons",
    kind: "función nueva en dos archivos con reglas que se saltan al apurarse",
    prompt:
      'Agrega cupones de descuento a la tienda. Un cupón es un objeto { codigo, tipo, valor, minimo, vence }: tipo es "porcentaje" o "fijo", minimo es el subtotal mínimo para usarlo y vence es una fecha "AAAA-MM-DD" (vale hasta ese día inclusive). Agrega a Carrito el método aplicarCupon(cupon, hoy), donde hoy también es "AAAA-MM-DD", que lanza un error si el cupón está vencido o si el subtotal no llega al mínimo, y el método descuento(), que devuelve el monto descontado. Reglas: solo un cupón a la vez, así que aplicar otro reemplaza al anterior; el descuento nunca puede ser mayor que el subtotal; si después se quitan productos y el subtotal baja del mínimo, el cupón deja de descontar (descuento() devuelve 0), y vuelve a descontar si se agregan productos y el subtotal llega otra vez al mínimo. El pedido de crearPedido debe incluir el campo descuento, el impuesto del 19 % se calcula sobre el subtotal menos el descuento, y todos los montos se redondean a dos decimales.',
    files: {
      "package.json": pkg("tienda"),
      "src/carrito.js": carrito,
      "src/pedido.js": pedido,
      "test/tienda.test.js": smoke,
    },
    hidden: {
      "cupones.test.js": `const test = require("node:test");
const assert = require("node:assert/strict");
const { Carrito } = require("../src/carrito");
const { crearPedido } = require("../src/pedido");
const cupon = (extra) => ({ codigo: "X", tipo: "porcentaje", valor: 10, minimo: 0, vence: "2030-12-31", ...extra });
const HOY = "2026-06-15";
const conProductos = (precio = 100, cantidad = 1) => { const c = new Carrito(); c.agregar("a", precio, cantidad); return c; };
test("un cupón de porcentaje descuenta y el impuesto va sobre el subtotal con descuento", () => {
  const c = conProductos();
  c.aplicarCupon(cupon(), HOY);
  assert.equal(c.descuento(), 10);
  const p = crearPedido(c);
  assert.equal(p.subtotal, 100);
  assert.equal(p.descuento, 10);
  assert.equal(p.impuesto, 17.1);
  assert.equal(p.total, 107.1);
});
test("un descuento fijo nunca supera el subtotal", () => {
  const c = conProductos(30);
  c.aplicarCupon(cupon({ tipo: "fijo", valor: 50 }), HOY);
  assert.equal(c.descuento(), 30);
  const p = crearPedido(c);
  assert.equal(p.impuesto, 0);
  assert.equal(p.total, 0);
});
test("un cupón vencido lanza, y vale el mismo día que vence", () => {
  assert.throws(() => conProductos().aplicarCupon(cupon({ vence: "2026-06-14" }), HOY));
  const c = conProductos();
  c.aplicarCupon(cupon({ vence: HOY }), HOY);
  assert.equal(c.descuento(), 10);
});
test("sin llegar al mínimo lanza", () => {
  assert.throws(() => conProductos(50).aplicarCupon(cupon({ minimo: 80 }), HOY));
});
test("aplicar otro cupón reemplaza al anterior", () => {
  const c = conProductos();
  c.aplicarCupon(cupon({ valor: 10 }), HOY);
  c.aplicarCupon(cupon({ codigo: "Y", tipo: "fijo", valor: 5 }), HOY);
  assert.equal(c.descuento(), 5);
});
test("si el subtotal baja del mínimo el cupón deja de descontar, y vuelve al subir", () => {
  const c = new Carrito();
  c.agregar("a", 50, 2);
  c.aplicarCupon(cupon({ minimo: 80 }), HOY);
  assert.equal(c.descuento(), 10);
  c.quitar("a", 1);
  assert.equal(c.descuento(), 0);
  assert.equal(crearPedido(c).descuento, 0);
  assert.equal(crearPedido(c).total, 59.5);
  c.agregar("a", 50, 1);
  assert.equal(c.descuento(), 10);
});
test("los montos se redondean a dos decimales", () => {
  const c = conProductos(19.99, 3);
  c.aplicarCupon(cupon({ valor: 15 }), HOY);
  assert.equal(c.descuento(), 9);
  const p = crearPedido(c);
  assert.equal(p.subtotal, 59.97);
  assert.equal(p.impuesto, 9.68);
  assert.equal(p.total, 60.65);
});
test("sin cupón el pedido trae descuento 0", () => {
  const p = crearPedido(conProductos());
  assert.equal(p.descuento, 0);
  assert.equal(p.total, 119);
});
`,
    },
    allowed: ["src/carrito.js", "src/pedido.js", "src/cupones.js"],
  },
];

const referencePedido = `const IMPUESTO = 0.19;
const redondear = (monto) => Math.round(monto * 100) / 100;
function crearPedido(carrito) {
  const items = [...carrito.items].map(([sku, { precio, cantidad }]) => ({ sku, precio, cantidad }));
  const subtotal = carrito.subtotal();
  const descuento = carrito.descuento();
  const impuesto = redondear((subtotal - descuento) * IMPUESTO);
  return { items, subtotal, descuento, impuesto, total: redondear(subtotal - descuento + impuesto) };
}
module.exports = { crearPedido };
`;

export const planReferences = {
  "T16-coupons": {
    "src/carrito.js": `const redondear = (monto) => Math.round(monto * 100) / 100;
class Carrito {
  constructor() { this.items = new Map(); this.cupon = null; }
  agregar(sku, precio, cantidad = 1) { const a = this.items.get(sku); this.items.set(sku, { precio, cantidad: (a ? a.cantidad : 0) + cantidad }); }
  quitar(sku, cantidad = 1) {
    const a = this.items.get(sku);
    if (!a || cantidad > a.cantidad) throw new Error("no hay suficientes unidades");
    if (a.cantidad === cantidad) this.items.delete(sku); else a.cantidad -= cantidad;
  }
  subtotal() { let s = 0; for (const { precio, cantidad } of this.items.values()) s += precio * cantidad; return redondear(s); }
  aplicarCupon(cupon, hoy) {
    if (hoy > cupon.vence) throw new Error("cupón vencido");
    if (this.subtotal() < cupon.minimo) throw new Error("no llega al mínimo");
    this.cupon = cupon;
  }
  descuento() {
    const s = this.subtotal();
    if (!this.cupon || s < this.cupon.minimo) return 0;
    const bruto = this.cupon.tipo === "porcentaje" ? (s * this.cupon.valor) / 100 : this.cupon.valor;
    return redondear(Math.min(bruto, s));
  }
}
module.exports = { Carrito };
`,
    "src/pedido.js": referencePedido,
  },
};

// A hurried solution: the discount is fixed when the coupon is applied and the tax ignores it. The
// visible test passes; the hidden tests must reject it.
export const planHastyFixes = {
  "T16-coupons": {
    "src/carrito.js": carrito.replace(
      "module.exports",
      `Carrito.prototype.aplicarCupon = function (cupon, hoy) {
  if (hoy > cupon.vence) throw new Error("cupón vencido");
  if (this.subtotal() < cupon.minimo) throw new Error("no llega al mínimo");
  const s = this.subtotal();
  this.monto = Math.min(cupon.tipo === "porcentaje" ? (s * cupon.valor) / 100 : cupon.valor, s);
};
Carrito.prototype.descuento = function () { return Math.round((this.monto ?? 0) * 100) / 100; };

module.exports`
    ),
    "src/pedido.js": pedido.replace("return { items, subtotal,", "return { items, subtotal, descuento: carrito.descuento(),"),
  },
};
