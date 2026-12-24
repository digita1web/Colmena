# Medición del revisor, 24 de diciembre de 2026

Medimos el revisor independiente en dos etapas, con deepseek-flash como modelo principal. Los costos se calculan con el precio de cada modelo a la hora pico.

## Cuando el pedido especifica los casos límite (T10 a T12)

En [2026-12-24-review](../2026-12-24-review) corrimos tres tareas cuyos pedidos dicen qué entradas son inválidas: leer duraciones como `1h30m`, paginar una lista en dos archivos y un inventario con reservas. Cada una dos veces sin revisión, con revisión forzada en flash y con revisión forzada en pro.

| | Pasan todas las pruebas ocultas | Revisiones que pidieron cambios | Costo por tarea | Tiempo |
|---|---|---|---|---|
| Sin revisión | 6 de 6 | — | 0,016 USD | 50 s |
| Revisión con flash | 6 de 6 | 0 de 6 | 0,029 USD | 99 s |
| Revisión con pro | 6 de 6 | 0 de 6 | 0,080 USD | 285 s |

DeepSeek resolvió bien las tres tareas sin ayuda, y ningún revisor encontró nada que corregir. Cuando el pedido es claro, la revisión es costo puro: casi el doble con flash y cinco veces más con pro.

## Cuando el pedido deja fuera lo que una persona esperaría (T13)

T13 repite el pedido del carrito (agregar `quitar(sku, cantidad)`), y sus pruebas ocultas comprueban algo que el pedido no dice pero cualquiera espera: una cantidad negativa no debe sumar unidades y un valor que no es un número no debe dañar el carrito. Lanzar un error o ignorar el valor pasan por igual. Cada configuración corrió tres veces.

| | Pasan todas las pruebas ocultas | Revisiones que pidieron cambios | Costo por tarea |
|---|---|---|---|
| Colmena tal como está (cambio chico, sin revisión) | 2 de 3 | — | 0,010 USD |
| Sin revisión | 3 de 3 | — | 0,016 USD |
| Revisión forzada con flash | 2 de 3 | 1 de 3 | 0,036 USD |
| Revisión forzada con pro | 3 de 3 | 0 de 3 | 0,035 USD |

Las dos corridas que fallaron tienen la misma versión ingenua de `quitar`, sin validar la cantidad. En una no hubo revisión. En la otra la revisó flash, que la aprobó sin ver el error. Sin revisión, el agente escribió esa versión en una de seis corridas; en las otras cinco validó la cantidad por su cuenta. En las tres corridas con pro el agente ya había escrito las validaciones, así que pro no tuvo errores que atrapar.

## Qué decidimos

El revisor sigue siendo deepseek-v4-pro. Flash es más barato, pero aprobó código con un error real, y un revisor que aprueba código malo da una confianza que no corresponde. A favor de pro, aunque fuera de esta tabla, están las dos pruebas reales con el carrito del mismo día, en las que pro encontró justo estos errores.

La revisión automática sigue limitada a los cambios grandes. En los cambios chicos, DeepSeek acierta solo la mayoría de las veces, y revisar cada tarea multiplica el costo entre dos y cinco veces.

Con el diff incluido en la tarea del revisor y el tope de 40 peticiones, una revisión con pro costó unos 0,035 USD por tarea en T13.

## Límites

Son muestras chicas: tres o seis corridas por configuración. Bastan para ver que flash puede dejar pasar un error y que la revisión no aporta cuando el pedido es claro, pero no para medir con precisión cuánto mejora pro el resultado. Para eso harían falta muchas más corridas de T13 o tareas donde el agente se equivoque más seguido.
