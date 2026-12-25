# Planear y depurar con pro: qué midió el banco

Fecha: 25 de diciembre de 2026. Modelo principal: `deepseek-flash`. Corridas: 18, en dos partes. Costo total: 0,34 USD.

## Qué se probó

Colmena ahora manda a `deepseek-v4-pro` dos momentos además de la revisión: el plan de una tarea grande, cuando el agente lo pide con la herramienta Agent, y la depuración de una comprobación que sigue fallando, que Colmena lanza por su cuenta cuando una prueba falla tres veces seguidas después de intentos de arreglo, o cuando sigue fallando después de que la puerta de verificación devolvió al agente.

La primera parte (`2026-12-25-debug`) usó dos tareas nuevas de depuración, tres veces cada una, con la depuración automática encendida y apagada:

- **T14-regex-state:** una expresión regular con la bandera `/g` guarda estado entre llamadas, así que un código válido sale inválido una vez sí y otra no. La tentación es retocar el patrón, que no es la causa.
- **T15-hidden-mutation:** la prueba que falla está en `resumen.js`, pero la causa es un `sort()` en `reportes.js` que reordena la lista original. Las pruebas ocultas rechazan el arreglo del síntoma (ordenar por hora en `primeraVenta`), que sí pasa las pruebas visibles; `bench/validate.mjs` lo comprueba.

La segunda parte (`2026-12-25-plan`) repitió las tres tareas difíciles que ya teníamos (T11, T12 y T13), dos veces cada una, con Colmena tal como sale, para ver si flash pide un plan por su cuenta.

## Resultados

En la primera parte, flash arregló las dos tareas en las 12 corridas, con la causa real: 3 de 3 pruebas ocultas en todas, también en T15, donde el arreglo del síntoma habría fallado. La depuración automática no se activó ni una vez, porque flash nunca falló tres veces seguidas ni terminó con pruebas en rojo. El costo fue el mismo en los dos brazos, alrededor de 0,012 USD por tarea, todo en flash.

En la segunda parte, flash no pidió un plan en ninguna de las seis corridas. El contador de llamadas sí funciona: registró dos revisiones que el agente pidió por su cuenta en T13. Todas las corridas pasaron las cuatro pruebas ocultas. `deepseek-v4-pro` apareció solo por la revisión automática de los cambios grandes de T11 y T12, que fue más de la mitad del costo de esas tareas (unos 0,02 USD de 0,035).

## Qué quiere decir

La depuración automática es una red de seguridad que no cuesta nada mientras no hace falta. Estas dos tareas no la pusieron a prueba: flash reconoce bien los errores clásicos y los arregla en el primer o segundo intento. Para medir si ayuda hace falta una tarea donde flash de verdad se atasque, y eso queda pendiente. Las pruebas automáticas del código sí comprueban que, cuando se dispara, el diagnóstico de pro llega al agente antes de su siguiente paso y queda en el informe.

El subagente de plan, en cambio, no sirve si depende de que flash lo pida: en seis tareas difíciles no lo pidió nunca. Si un plan con pro mejora los resultados, Colmena tiene que pedirlo por su cuenta en las tareas grandes. Ese es justamente el siguiente punto de la hoja de ruta, exigir un plan en las tareas grandes, y esta medición lo respalda.

## Para reproducirlo

```bash
node bench/validate.mjs
node bench/run.mjs --reps 3 --work <carpeta> --tasks T14-regex-state,T15-hidden-mutation --arms on,nodebug --out bench/results/2026-12-25-debug
node bench/run.mjs --reps 2 --work <carpeta> --tasks T11-paginate,T12-inventory,T13-cart-implicit --arms on --out bench/results/2026-12-25-plan
node bench/summary.mjs bench/results/2026-12-25-debug
node bench/summary.mjs bench/results/2026-12-25-plan
```
