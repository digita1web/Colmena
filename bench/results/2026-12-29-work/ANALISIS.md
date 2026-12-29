# Subagentes que editan: medición del 29 de diciembre de 2026

Dos tareas que se reparten naturalmente en tres archivos independientes (`bench/tasks-work.mjs`), con la rama de la 0.9.8 y `deepseek-flash` como modelo principal. En el brazo `work` el pedido agrega que reparta el trabajo en tres subagentes `work` en segundo plano; en el brazo `solo` los subagentes están apagados. Mismas pruebas ocultas. Una repetición por brazo, por el saldo disponible: es una muestra chica.

| Tarea | Brazo | Pruebas ocultas | Tiempo | Costo |
| --- | --- | --- | --- | --- |
| W1, tres utilidades nuevas | work | 12 de 12 | 443 s | 0,154 USD |
| W1 | solo | 12 de 12 | 355 s | 0,085 USD |
| W2, validar tres manejadores | work | 13 de 13 | 900 s (cortada por tiempo) | 0,182 USD |
| W2 | solo | 13 de 13 | 457 s | 0,109 USD |
| W2, repetida conservando la sesión | work | 13 de 13 | 1163 s | 0,331 USD |

La primera corrida de W1 fue el piloto, antes de un arreglo: su costo se leyó a mano del índice de sesiones, porque el banco no encontraba la carpeta del proyecto (arreglado). Total gastado: 0,74 USD.

## Qué pasó

Los subagentes que editan funcionaron en todas las corridas: el agente lanzó tres en paralelo, uno por archivo, Colmena juntó sus cambios y el resultado pasó todas las pruebas ocultas, sin tocar nada fuera de lo pedido. En la corrida repetida, los tres terminaron en unos dos minutos y medio.

El tiempo y el costo de más no salen de los subagentes que editan, sino de lo que vino después:

- El agente esperó a los subagentes con `sleep` y `git status`, gastando pedidos, cuando sus respuestas le llegaban solas. Se le agregó a las instrucciones de la herramienta `Agent` que no lo haga.
- Pidió una revisión con `deepseek-v4-pro`, corrigió dos pruebas y eso disparó la revisión automática completa, porque hubo cambios después de la revisión. En la repetida, la revisión pedida tardó 4 minutos y medio y la automática 11 minutos: `deepseek-v4-pro` pensando al máximo tardó 5 minutos y medio en dar su primera respuesta. Los subagentes escriben más código que el agente solo (334 líneas en la repetida), así que el cambio cuenta como grande y la revisión automática se activa.

Durante el piloto apareció un fallo que venía de la 0.9.7: un subagente revisor que necesitaba un permiso que la configuración del usuario hacía preguntar se detenía con `ask_permission`, sin responder. Ahora recibe un rechazo claro y sigue. En la repetida se ve: los revisores recibieron esos rechazos y terminaron su revisión.

## Conclusión

En tareas de tres archivos chicos, el agente solo resolvió igual de bien, en menos tiempo y por menos de la mitad del costo. Los subagentes que editan tienen sentido en trabajos más grandes, donde cada parte lleva varios pasos y el arranque de cada subagente (leer el proyecto, la skill, las instrucciones) pesa menos.

Mejora anotada para después: que la revisión automática no se repita entera cuando, después de una revisión, el agente solo tocó pruebas o pocas líneas.
