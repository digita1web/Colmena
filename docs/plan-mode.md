# Modo plan

El modo plan es una forma de trabajar con Colmena en la que el agente arma contigo un plan detallado **sin tocar el código**. Primero se planea y después se implementa, así cada paso de una tarea compleja tiene un motivo claro.

## Para qué sirve

Pedirle al agente que "lo haga y ya" funciona bien en tareas simples. En una refactorización que cruza varios archivos, una función nueva o un cambio de arquitectura, suelen pasar estas cosas:

- El agente empieza a editar sin tener el panorama completo y toma un camino equivocado.
- No hubo acuerdo antes de empezar, y corregir después sale caro.
- El plan y la implementación se mezclan, y cuesta saber por qué se decidió cada cosa.

El modo plan separa pensar de hacer. Primero se explora, se pregunta y se llega a un acuerdo; cuando el plan ya no deja decisiones abiertas, se pasa a implementar.

## Cómo se activa

| Forma | Qué hacer |
| ----- | --------- |
| Atajo | `Shift+Tab` en el cuadro de texto alterna entre el modo plan y el normal |
| Comando | Escribe `/plan`, o abre el menú con `/` y elige `/plan` |
| VS Code | En el botón de modo, al lado de `/`, elige **Plan**; `Shift+Tab` en la caja de texto recorre Preguntar, Automático y Plan |

Con el modo plan activo aparece el indicador amarillo `💡 Modo plan` en la esquina superior derecha del cuadro de texto.

Para salir, vuelve a pulsar `Shift+Tab`, o elige "volver al modo normal" después de revisar un plan.

## Cómo trabaja el agente en modo plan

### Tres etapas

1. **Conocer el proyecto.** Lee archivos, busca en el código y revisa la configuración para entender cómo está todo. Lo que puede averiguar solo, lo averigua antes de preguntarte.
2. **Entender lo que quieres.** Te pregunta por el objetivo y tus preferencias: qué cuenta como éxito, hasta dónde llega el cambio, qué restricciones hay y qué se sacrifica a cambio de qué.
3. **Acordar cómo hacerlo.** Con el objetivo claro, discute la implementación: el diseño de la API, cómo viajan los datos, los casos límite, cómo se va a probar, hasta que no quede ninguna decisión pendiente.

En cada etapa te pregunta con la herramienta `AskUserQuestion`, con opciones concretas para elegir.

### La regla: no cambiar nada

En modo plan el agente **planea y no toca el código**. Puede:

- Leer y buscar en archivos, configuración, tipos y documentación.
- Analizar el código sin ejecutarlo.
- Correr comandos de prueba en seco que no cambian archivos del repositorio.
- Correr pruebas o compilaciones que escriben en cachés o carpetas generadas (como `target/` o `.cache/`) sin tocar archivos del repositorio.

No puede:

- Editar ni escribir archivos.
- Correr formateadores o linters que reescriben archivos.
- Aplicar parches, migraciones o generadores de código.
- Correr comandos cuyo fin es ejecutar el plan en vez de afinarlo.

### Permisos

Aunque tu `settings.json` permita escribir, borrar o algo parecido sin preguntar, en modo plan **esas acciones siempre preguntan**. Estos alcances piden confirmación la primera vez que se usan en modo plan:

| Alcance | Qué cubre |
| ------- | --------- |
| `write-in-cwd` | Crear o sobrescribir archivos dentro del proyecto |
| `write-out-cwd` | Crear o sobrescribir archivos fuera del proyecto |
| `delete-in-cwd` | Borrar archivos dentro del proyecto |
| `delete-out-cwd` | Borrar archivos fuera del proyecto |
| `mutate-git-log` | Cambiar el historial de Git |

Así, aunque tus permisos sean amplios, el modo plan no cambia tu código sin que lo confirmes.

## El plan propuesto

Cuando el agente considera que el plan está completo, es decir, que quien lo implemente no tendrá que decidir nada más, lo entrega dentro de un bloque `<proposed_plan>`:

```xml
<proposed_plan>
El plan, en Markdown
</proposed_plan>
```

Un plan suele traer:

- **Título**: el nombre del plan.
- **Resumen**: una vista rápida.
- **Cambios principales**: lo que cambia, descrito por su comportamiento y no archivo por archivo.
- **Plan de pruebas**: los casos y escenarios que hay que probar.
- **Supuestos**: lo que se dio por hecho y los valores elegidos por defecto.

Apenas sale el plan, Colmena muestra estas opciones, sin que tengas que escribir nada:

| Opción | Qué pasa |
| ------ | -------- |
| **1. implementar este plan** | Sale del modo plan y le pide al agente que empiece a programar |
| **2. limpiar el contexto e implementar** | Guarda la sesión actual, abre una nueva que solo lleva el plan aprobado y empieza a implementar en el modo normal |
| **3. seguir en modo plan** | Se queda en el modo plan para seguir afinando |
| **4. volver al modo normal** | Sale del modo plan sin empezar a implementar |

Puedes elegir con `1` a `4`, o moverte con `↑` y `↓` y confirmar con `Enter`. `Esc` es lo mismo que "seguir en modo plan". Si limpiaste el contexto, la sesión del plan sigue disponible con `/resume`; la nueva no hereda su conversación.

## Modo plan, la herramienta UpdatePlan y el subagente de plan

El modo plan es una **conversación contigo** cuyo resultado es el plan completo del bloque `<proposed_plan>`.

`UpdatePlan` es la **lista de avance** que el agente usa mientras trabaja para mostrar en qué paso va. No entra ni sale del modo plan y no es el plan final.

El **subagente de plan** es otra cosa: fuera del modo plan, antes de una tarea grande o poco clara, el agente puede pedirle un plan a un subagente de solo lectura que corre con `deepseek-v4-pro`. Ese subagente lee el código y devuelve los pasos, cómo comprobar cada uno y los casos límite que una implementación apurada pasaría por alto. No te pregunta nada; para decidir junto con el agente, usa el modo plan. Más detalles en [calidad.md](calidad.md).

Las tres cosas se complementan: durante la implementación, el agente puede usar `UpdatePlan` para seguir el avance de un plan que ya se acordó en el modo plan.

## Ejemplos

### Una función nueva

```
Agrega paginación y búsqueda a la lista de usuarios.
```

En modo plan, el agente primero entiende la estructura del código, las rutas y los modelos de datos. Después discute el tipo de paginación (por cursor o por desplazamiento), el alcance de la búsqueda y los cambios en la API, y recién entonces entrega el plan completo.

### Una refactorización

```
Separa la lógica de negocio enredada de UserService en servicios independientes.
```

El agente analiza de qué depende `UserService` y quién lo llama, y propone cómo dividirlo, con los pasos de la migración y lo que hay que cuidar para no romper nada.

### Una revisión de arquitectura

```
Analiza el flujo de autenticación actual y sugiere mejoras de seguridad.
```

El agente recorre el código de autenticación, encuentra los riesgos y entrega pasos concretos para mejorarlo, en forma de plan.
