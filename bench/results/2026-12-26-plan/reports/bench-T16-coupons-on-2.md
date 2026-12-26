# Informe de calidad

- Fecha: 2026-12-26T16:14:32.873Z
- Proyecto: /tmp/claude-29999/-home-oem/7c854c11-ac98-42dd-9055-7490c3048dbd/scratchpad/bench-plan/bench-T16-coupons-on-2
- Sesión: 4ce9fe69-d23d-465a-9172-c509c8e75047 (deepseek-flash)
- Pedido: Agrega cupones de descuento a la tienda. Un cupón es un objeto { codigo, tipo, valor, minimo, vence }: tipo es "porcentaje" o "fijo", minimo es el subtotal mínimo para usarlo y vence es una fecha "AAAA-MM-DD" (vale hasta ese día inclusive). Agrega a Carrito el método aplicarCupon(cupon, hoy), donde hoy también es "AAAA-MM-DD", que lanza un error si el cupón está vencido o si el subtotal no llega al mínimo, y el método descuento(), que devuelve el monto descontado. Reglas: solo un cupón a la vez,

## Veredicto: verificado

## Archivos cambiados

- src/carrito.js
- src/pedido.js
- test/tienda.test.js

## Comprobaciones del proyecto

| Comando | Veces | Resultado |
|---|---|---|
| `npm test` | 1 | pasó después de la última edición |

## Revisión estática

aislop revisó las líneas cambiadas en 0 ronda(s): 0 problema(s) devueltos al agente, 0 pendientes.

## ISO/IEC 25010:2023

| Característica | Evaluación | Evidencia |
|---|---|---|
| Adecuación funcional | Cumple | npm test: pasó después de la última edición. 1 archivo(s) de pruebas agregados o modificados. |
| Seguridad | Cumple | Corrieron las reglas de seguridad de aislop y el detector de claves de Colmena sobre las líneas cambiadas. No cubre: amenazas fuera de las líneas cambiadas, inyección de shell que el revisor no detecta, ni dependencias fuera de npm. |
| Mantenibilidad | Cumple | aislop: 0 problema(s) pendientes en las líneas cambiadas. |
| Eficiencia de desempeño | No evaluado | Colmena no mide esto. |
| Compatibilidad | No evaluado | Colmena no mide esto. |
| Capacidad de interacción | No evaluado | Colmena no mide esto. |
| Fiabilidad | No evaluado | Colmena no mide esto. |
| Flexibilidad | No evaluado | Colmena no mide esto. |
| Protección | No evaluado | Colmena no mide esto. |

## Revisión independiente

El agente pidió una revisión con deepseek-v4-pro. Veredicto: aprobado.

## Plan

Antes de empezar, un subagente de planificación con deepseek-v4-pro escribió un plan que el agente siguió.

## Respuesta final del agente

> Implementados los cupones en `Carrito` y su integración en `crearPedido`.
> 
> - `src/carrito.js`: `Carrito` guarda `this.cupon`, agrega `aplicarCupon(cupon, hoy)` (lanza error si `hoy > cupon.vence` o si el subtotal no alcanza `minimo`, sin reemplazar el cupón anterior en caso de error) y `descuento()`, que recalcula contra el subtotal actual, devuelve 0 bajo el mínimo, soporta `"porcentaje"` y `"fijo"`, acota al subtotal y redondea a dos decimales.
> - `src/pedido.js`: `crearPedido` incluye `descuento`, calcula el impuesto del 19 % sobre `subtotal - descuento` y redondea base, impuesto y total.
> - `test/tienda.test.js`: 11 pruebas nuevas cubren porcentaje, fijo, vencimiento inclusivo, mínimo, desactivación/reactivación, tope, reemplazo, redondeo y pedido con descuento.
> 
> Verificación: `npm test` pasa 12/12. No hay linter ni verificador de tipos configurados en `package.json`.
> 
> Nota: no agregué validación de formato para `hoy`/`vence`; si se llama `aplicarCupon` sin `hoy`, la comparación de vencimiento no detecta el vencido. El contrato asume fechas `"AAAA-MM-DD"`, así que lo dejé fuera para no ampliar el alcance.

_Evidencia automática reunida por Colmena a partir de los comandos que ejecutó el agente. No es una certificación ni reemplaza una revisión humana o una auditoría externa._
