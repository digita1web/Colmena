# Informe de calidad

- Fecha: 2026-12-26T16:01:03.913Z
- Proyecto: /tmp/claude-29999/-home-oem/7c854c11-ac98-42dd-9055-7490c3048dbd/scratchpad/bench-plan/bench-T16-coupons-on-1
- Sesión: 87db2f9a-613d-47c7-8668-4f9402785c78 (deepseek-flash)
- Pedido: Agrega cupones de descuento a la tienda. Un cupón es un objeto { codigo, tipo, valor, minimo, vence }: tipo es "porcentaje" o "fijo", minimo es el subtotal mínimo para usarlo y vence es una fecha "AAAA-MM-DD" (vale hasta ese día inclusive). Agrega a Carrito el método aplicarCupon(cupon, hoy), donde hoy también es "AAAA-MM-DD", que lanza un error si el cupón está vencido o si el subtotal no llega al mínimo, y el método descuento(), que devuelve el monto descontado. Reglas: solo un cupón a la vez,

## Veredicto: verificado

## Archivos cambiados

- src/carrito.js
- src/pedido.js
- test/tienda.test.js

## Comprobaciones del proyecto

| Comando | Veces | Resultado |
|---|---|---|
| `npm test` | 5 | pasó después de la última edición |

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

Colmena lanzó una revisión automática con deepseek-v4-pro porque el cambio era grande. Veredicto: aprobado.

## Plan

Antes de empezar, un subagente de planificación con deepseek-v4-pro escribió un plan que el agente siguió.

## Respuesta final del agente

> Listo. Implementé los cupones en `src/carrito.js` y actualicé `src/pedido.js` con tests en `test/tienda.test.js`.
> 
> En `Carrito`:
> - `this.cupon` arranca en `null`.
> - `aplicarCupon(cupon, hoy)` lanza error si `hoy > cupon.vence` ("el cupón está vencido") o si el subtotal no llega a `minimo` ("el subtotal no alcanza el mínimo"). Si falla, el cupón anterior queda vigente; si pasa, reemplaza al anterior. El día `hoy === vence` es válido.
> - `descuento()` recalcula en cada llamada desde el subtotal actual. Devuelve `0` sin cupón o si el subtotal bajó del mínimo, y vuelve a descontar si el subtotal se recupera. Soporta `"porcentaje"` y `"fijo"`, redondea a dos decimales y limita el resultado al subtotal. Un `tipo` desconocido lanza error en lugar de producir `NaN`.
> 
> En `crearPedido`, el resultado ahora incluye `descuento`, el impuesto se calcula sobre `subtotal - descuento` redondeado, y el total sobre esa base más el impuesto.
> 
> Verificación: `npm test` pasa los 16 tests (el original y 15 nuevos que cubren vencimiento, mínimo, reemplazo, ambos tipos de cupón, tope, desactivación/reactivación, redondeo y el pedido con y sin descuento). El proyecto no tiene linter ni verificador de tipos configurados en `package.json`. No se revalida el vencimiento al crear el pedido porque `descuento()` no recibe `hoy`, tal como pide la firma.

_Evidencia automática reunida por Colmena a partir de los comandos que ejecutó el agente. No es una certificación ni reemplaza una revisión humana o una auditoría externa._
