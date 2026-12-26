# Plan automático: qué midió el banco

Fecha: 26 de diciembre de 2026. Modelo principal: `deepseek-flash`; el plan lo escribe `deepseek-v4-pro`. Corridas: 16, todas válidas. Costo total: 1,27 USD.

## Qué se probó

La medición del 25 de diciembre mostró que flash no pide un plan por su cuenta, ni siquiera en tareas difíciles. Colmena ahora puede pedirlo por él: una consulta corta al modelo principal decide si el pedido necesita un plan, y si lo necesita, un subagente de solo lectura con pro lee el código y escribe el enfoque, los pasos con cómo comprobar cada uno y los casos límite. El agente recibe el plan antes de su primer paso, lo lleva como lista de tareas y, antes de cerrar, Colmena le pide terminar los pasos que quedaron sin marcar.

Se compararon dos brazos: `on` (plan automático encendido) y `noplan` (apagado), en tres tareas:

- **T16-coupons**, nueva: cupones de descuento repartidos entre el carrito y el pedido, con reglas escritas en el pedido que se saltan al apurarse (el cupón deja de descontar si el subtotal baja del mínimo y vuelve a valer si sube; el impuesto va sobre el subtotal con descuento; el descuento no supera el subtotal). `bench/validate.mjs` comprueba que una solución apurada pasa la prueba visible y falla 4 de las 8 ocultas. Cuatro corridas por brazo.
- **T11-paginate** y **T12-inventory**, las tareas difíciles que ya existían. Dos corridas por brazo.

## Resultados

| Tarea | Brazo | Todas las ocultas pasan | Plan hecho | Costo medio | Tiempo medio |
|---|---|---|---|---|---|
| T16-coupons | con plan | 4/4 | 4/4 | 0,140 USD | 483 s |
| T16-coupons | sin plan | 4/4 | 0/4 | 0,077 USD | 411 s |
| T11-paginate | con plan | 2/2 | 2/2 | 0,073 USD | 200 s |
| T11-paginate | sin plan | 2/2 | 0/2 | 0,036 USD | 103 s |
| T12-inventory | con plan | 2/2 | 0/2 | 0,037 USD | 117 s |
| T12-inventory | sin plan | 2/2 | 0/2 | 0,056 USD | 174 s |

Las 16 corridas pasaron todas sus pruebas ocultas. En total, con plan la tarea costó en promedio 0,098 USD y sin plan 0,061 USD, un 60 % más, y tardó un 17 % más. En T16 el plan casi duplicó el costo. En T12 la consulta decidió las dos veces que no hacía falta plan, aunque en la prueba piloto de la mañana sí lo había pedido para la misma tarea: la decisión no es del todo estable. Dos corridas de T16 sin plan llegaron al límite de 10 minutos del banco y aun así dejaron la tarea resuelta; durante esas horas la máquina corría a la vez las pruebas de otro cambio, así que los tiempos están inflados y sirven solo para comparar a grandes rasgos.

## Qué quiere decir

En estas tareas flash no necesita un plan: acierta igual con y sin él, y el plan solo suma costo. La tarea nueva estaba pensada para que una implementación apurada fallara, y flash no la apuró. Con lo medido no hay motivo para cobrar un 60 % más en cada tarea grande, así que el plan automático queda apagado por defecto (`"subagents": { "autoPlan": true }` lo enciende) y sigue disponible para quien trabaje en proyectos donde flash sí se equivoque.

Para saber si el plan ayuda hace falta una tarea donde flash falle de verdad sin él, igual que pasó con la depuración automática el 25 de diciembre. Queda pendiente en el banco.

## Para reproducirlo

```bash
node bench/validate.mjs
node bench/run.mjs --reps 4 --work <carpeta> --tasks T16-coupons --arms plan,noplan --out bench/results/<fecha>-plan
node bench/run.mjs --reps 2 --work <carpeta> --tasks T11-paginate,T12-inventory --arms plan,noplan --out bench/results/<fecha>-plan
node bench/summary.mjs bench/results/<fecha>-plan
```

En esta medición el brazo con plan se llamaba `on`, porque entonces el plan venía encendido por defecto; ahora se llama `plan`.
