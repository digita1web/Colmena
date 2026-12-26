# Informe de calidad

- Fecha: 2026-12-26T16:19:50.069Z
- Proyecto: /tmp/claude-29999/-home-oem/7c854c11-ac98-42dd-9055-7490c3048dbd/scratchpad/bench-plan/bench-T16-coupons-noplan-2
- Sesión: ac788939-21eb-401e-8781-d0e63de6eddd (deepseek-flash)
- Pedido: Agrega cupones de descuento a la tienda. Un cupón es un objeto { codigo, tipo, valor, minimo, vence }: tipo es "porcentaje" o "fijo", minimo es el subtotal mínimo para usarlo y vence es una fecha "AAAA-MM-DD" (vale hasta ese día inclusive). Agrega a Carrito el método aplicarCupon(cupon, hoy), donde hoy también es "AAAA-MM-DD", que lanza un error si el cupón está vencido o si el subtotal no llega al mínimo, y el método descuento(), que devuelve el monto descontado. Reglas: solo un cupón a la vez,

## Veredicto: verificado

## Archivos cambiados

- src/carrito.js
- src/pedido.js
- test/tienda.test.js

## Comprobaciones del proyecto

| Comando | Veces | Resultado |
|---|---|---|
| `npm test` | 4 | pasó después de la última edición |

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

## Respuesta final del agente

> Agregué los cupones de descuento a la tienda.
> 
> - `src/carrito.js`: `aplicarCupon(cupon, hoy)` valida el tipo, el vencimiento (inclusive) y el subtotal mínimo, y reemplaza el cupón anterior. `descuento()` calcula el monto según `porcentaje` o `fijo`, lo limita al subtotal, lo redondea a dos decimales y devuelve 0 si el subtotal actual está bajo el mínimo, reanudándose si vuelve a alcanzarlo.
> - `src/pedido.js`: `crearPedido` incluye `descuento`, calcula el impuesto del 19 % sobre `subtotal - descuento` y el total como `subtotal - descuento + impuesto`, con todos los montos redondeados a dos decimales.
> - `test/tienda.test.js`: pruebas para porcentaje, fijo, redondeo, tope al subtotal, vencimiento inclusive, mínimo exacto, reemplazo de cupón y pausa/reanudación del descuento.
> 
> Verificación: `npm test` pasa 12/12 pruebas. Los archivos modificados también pasan `node --check`. El proyecto no tiene linter ni verificador de tipos configurados.

_Evidencia automática reunida por Colmena a partir de los comandos que ejecutó el agente. No es una certificación ni reemplaza una revisión humana o una auditoría externa._
