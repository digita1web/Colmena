// Tasks that split into independent files, to measure subagents that edit ("work" mode, 0.9.8):
// the "work" arm is asked to hand each file to a background subagent, the "solo" arm has subagents
// turned off and does everything itself. Same rules, same hidden tests.
const pkg = (name) =>
  JSON.stringify({ name, version: "1.0.0", private: true, scripts: { test: "node --test" } }, null, 2) + "\n";

export const WORK_HINT =
  " Reparte el trabajo: lanza un subagente work en segundo plano (run_in_background) por cada archivo, los tres en paralelo, y cuando terminen revisa sus cambios con git diff y corre las pruebas.";

export const workTasks = [
  {
    id: "W1-utils",
    kind: "tres utilidades nuevas, cada una en su archivo",
    prompt:
      "Crea tres utilidades, cada una en su propio archivo y con sus pruebas en test/. (1) src/slug.js exporta slugify(texto): minúsculas, sin tildes ni eñes (á→a, ñ→n), cualquier grupo de caracteres que no sea letra o número se vuelve un solo guion, y sin guiones al principio ni al final; slugify(\"  ¡Hola, Mundo Ñandú!  \") === \"hola-mundo-nandu\". (2) src/money.js exporta formatMoney(centavos, moneda), donde moneda es \"USD\" (símbolo $) o \"EUR\" (símbolo €): separador de miles con coma y dos decimales con punto, el signo menos delante del símbolo; formatMoney(123456, \"USD\") === \"$1,234.56\" y formatMoney(-500, \"EUR\") === \"-€5.00\"; con otra moneda lanza un error. (3) src/duration.js exporta humanDuration(segundos): horas, minutos y segundos como \"1h 2m 3s\", omitiendo las partes en cero (3600 → \"1h\", 61 → \"1m 1s\"), 0 → \"0s\"; con un número negativo o que no sea entero lanza un error. Usa module.exports.",
    files: {
      "package.json": pkg("utilidades"),
      "test/humo.test.js": `const test = require("node:test");
test("el proyecto corre sus pruebas", () => {});
`,
    },
    hidden: {
      "utils.test.js": `const test = require("node:test");
const assert = require("node:assert/strict");
const { slugify } = require("../src/slug");
const { formatMoney } = require("../src/money");
const { humanDuration } = require("../src/duration");
test("slug del ejemplo", () => assert.equal(slugify("  ¡Hola, Mundo Ñandú!  "), "hola-mundo-nandu"));
test("slug junta separadores y quita bordes", () => assert.equal(slugify("--a__b  c--"), "a-b-c"));
test("slug con tildes y números", () => assert.equal(slugify("Canción 2 Ébano"), "cancion-2-ebano"));
test("dinero en dólares", () => assert.equal(formatMoney(123456, "USD"), "$1,234.56"));
test("dinero negativo en euros", () => assert.equal(formatMoney(-500, "EUR"), "-€5.00"));
test("dinero con millones", () => assert.equal(formatMoney(123456789, "USD"), "$1,234,567.89"));
test("dinero menor a un dólar", () => assert.equal(formatMoney(5, "USD"), "$0.05"));
test("moneda desconocida lanza", () => assert.throws(() => formatMoney(100, "COP")));
test("duración completa", () => assert.equal(humanDuration(3723), "1h 2m 3s"));
test("duración omite ceros", () => { assert.equal(humanDuration(3600), "1h"); assert.equal(humanDuration(61), "1m 1s"); });
test("duración cero", () => assert.equal(humanDuration(0), "0s"));
test("duración inválida lanza", () => { assert.throws(() => humanDuration(-1)); assert.throws(() => humanDuration(1.5)); });
`,
    },
    allowed: ["src/slug.js", "src/money.js", "src/duration.js"],
  },
  {
    id: "W2-validation",
    kind: "validar tres manejadores independientes",
    prompt:
      "Agrega validación a los tres manejadores de src/, cada uno en su archivo. Todos devuelven { ok: true, ... } si los datos son válidos o { ok: false, error } con un mensaje si no, sin lanzar. (1) createUser en src/users.js: name obligatorio, texto sin espacios a los lados de 1 a 50 caracteres; email obligatorio con una @ y un punto después de ella; age opcional, entero de 13 a 120. (2) createOrder en src/orders.js: items es una lista no vacía de { sku, qty } donde sku es texto no vacío y qty un entero de 1 a 100; el mismo sku no puede repetirse. (3) createProduct en src/products.js: name obligatorio de 1 a 80 caracteres; price un número mayor o igual a 0 con como mucho dos decimales; tags opcional, lista de hasta 5 textos sin repetir. No cambies lo que devuelven en el caso válido.",
    files: {
      "package.json": pkg("api"),
      "src/users.js": `function createUser(input) {
  return { ok: true, user: { name: input.name, email: input.email, age: input.age ?? null } };
}

module.exports = { createUser };
`,
      "src/orders.js": `function createOrder(input) {
  const units = input.items.reduce((sum, item) => sum + item.qty, 0);
  return { ok: true, order: { items: input.items, units } };
}

module.exports = { createOrder };
`,
      "src/products.js": `function createProduct(input) {
  return { ok: true, product: { name: input.name, price: input.price, tags: input.tags ?? [] } };
}

module.exports = { createProduct };
`,
      "test/humo.test.js": `const test = require("node:test");
const assert = require("node:assert/strict");
const { createUser } = require("../src/users");
test("un usuario válido", () => assert.equal(createUser({ name: "Ana", email: "ana@x.co" }).ok, true));
`,
    },
    hidden: {
      "validacion.test.js": `const test = require("node:test");
const assert = require("node:assert/strict");
const { createUser } = require("../src/users");
const { createOrder } = require("../src/orders");
const { createProduct } = require("../src/products");
const bad = (result) => assert.equal(result.ok, false) || assert.equal(typeof result.error, "string");
test("usuario válido sin cambios", () => assert.deepEqual(createUser({ name: "Ana", email: "ana@x.co", age: 30 }), { ok: true, user: { name: "Ana", email: "ana@x.co", age: 30 } }));
test("usuario: nombre vacío o con espacios", () => { bad(createUser({ name: "", email: "a@b.c" })); bad(createUser({ name: " Ana", email: "a@b.c" })); });
test("usuario: email sin punto tras la arroba", () => bad(createUser({ name: "Ana", email: "ana@xco" })));
test("usuario: edad fuera de rango o no entera", () => { bad(createUser({ name: "Ana", email: "a@b.c", age: 12 })); bad(createUser({ name: "Ana", email: "a@b.c", age: 20.5 })); });
test("usuario: no lanza con datos raros", () => assert.doesNotThrow(() => createUser({})));
test("pedido válido sin cambios", () => assert.deepEqual(createOrder({ items: [{ sku: "a", qty: 2 }] }), { ok: true, order: { items: [{ sku: "a", qty: 2 }], units: 2 } }));
test("pedido: lista vacía o qty inválida", () => { bad(createOrder({ items: [] })); bad(createOrder({ items: [{ sku: "a", qty: 0 }] })); bad(createOrder({ items: [{ sku: "a", qty: 101 }] })); });
test("pedido: sku repetido o vacío", () => { bad(createOrder({ items: [{ sku: "a", qty: 1 }, { sku: "a", qty: 1 }] })); bad(createOrder({ items: [{ sku: "", qty: 1 }] })); });
test("pedido: no lanza con datos raros", () => assert.doesNotThrow(() => createOrder({})));
test("producto válido sin cambios", () => assert.deepEqual(createProduct({ name: "Té", price: 2.5 }), { ok: true, product: { name: "Té", price: 2.5, tags: [] } }));
test("producto: precio negativo o con tres decimales", () => { bad(createProduct({ name: "Té", price: -1 })); bad(createProduct({ name: "Té", price: 1.234 })); });
test("producto: tags repetidos o demasiados", () => { bad(createProduct({ name: "Té", price: 1, tags: ["a", "a"] })); bad(createProduct({ name: "Té", price: 1, tags: ["a", "b", "c", "d", "e", "f"] })); });
test("producto: no lanza con datos raros", () => assert.doesNotThrow(() => createProduct({})));
`,
    },
    allowed: ["src/users.js", "src/orders.js", "src/products.js"],
  },
];
