# Informe de calidad

- Fecha: 2026-12-26T15:55:18.311Z
- Proyecto: /tmp/claude-29999/-home-oem/7c854c11-ac98-42dd-9055-7490c3048dbd/scratchpad/bench-plan/bench-T16-coupons-noplan-1
- Sesión: f26167b5-5289-4b0b-aa1c-ac8886ee1eb5 (deepseek-flash)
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

Colmena lanzó una revisión automática con deepseek-v4-pro porque el cambio era grande. Veredicto: aprobado.

## Respuesta final del agente

> Implementé los cupones de descuento.
> 
> - `src/carrito.js`:
>   - `aplicarCupon(cupon, hoy)` valida vencimiento (válido hasta `vence` inclusive), tipo de cupón y subtotal mínimo; reemplaza cualquier cupón anterior.
>   - `descuento()` calcula el descuento para cupones `"porcentaje"` o `"fijo"`, lo limita al subtotal, lo redondea a dos decimales y devuelve `0` si el subtotal actual no alcanza el mínimo. Al volver a alcanzarlo, el cupón vuelve a descontar.
> - `src/pedido.js`: `crearPedido` incluye el campo `descuento`, calcula el impuesto del 19 % sobre `subtotal - descuento` y redondea los montos a dos decimales.
> - `test/tienda.test.js`: agregué pruebas para porcentaje, fijo, vencimiento inclusive, mínimo, tope al subtotal, reemplazo, baja y recuperación del subtotal, e impuesto/redondeo en el pedido.
> 
> `npm test` pasa las 10 pruebas. No hay linter ni verificador de tipos configurados en el proyecto.

_Evidencia automática reunida por Colmena a partir de los comandos que ejecutó el agente. No es una certificación ni reemplaza una revisión humana o una auditoría externa._
