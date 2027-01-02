# Cómo se guardan las sesiones

Colmena guarda el historial de las sesiones de cada proyecto en tu carpeta de usuario. Ese historial es lo que usan `/resume`, `/fork`, `/continue` y `/undo`, y sigue ahí después de cerrar la terminal.

## Dónde se guarda

Cada proyecto tiene su propia carpeta:

```text
~/.colmena/projects/<código-del-proyecto>/
```

El `<código-del-proyecto>` sale de la ruta de la raíz del proyecto, convertida en un nombre de carpeta seguro. Si la ruta es demasiado larga, Colmena conserva parte del nombre del proyecto y le agrega un hash fijo.

Dentro de esa carpeta están:

| Ruta | Qué es |
| ---- | ------ |
| `sessions-index.json` | El índice de las sesiones del proyecto, con la lista y sus datos principales |
| `<id-de-sesión>.jsonl` | Los mensajes de una sesión, un mensaje JSON por línea |
| `file-history/.git` | Un repositorio Git interno con los puntos de control del código que restaura `/undo` |
| `subagents/` | Las sesiones de los subagentes, separadas para que no aparezcan en tu lista |
| `reports/` | Los informes de calidad de cada tarea |

## Qué se guarda

### El índice de sesiones

`sessions-index.json` guarda las sesiones recientes. Cada una tiene:

- El identificador, el título y las fechas de creación y de última actualización.
- El estado, por ejemplo `pending`, `processing`, `completed`, `failed`, `interrupted`, `ask_permission` o `waiting_for_user`.
- La última respuesta del agente, su razonamiento y, si los hubo, el motivo de un rechazo o de un fallo.
- Las últimas llamadas a herramientas, los tokens usados y los tokens del contexto activo.
- Los procesos en segundo plano que la sesión todavía sigue.
- En una copia hecha con `/fork`, de qué sesión y de qué mensaje salió.

Después del primer mensaje, Colmena genera el título de la sesión en segundo plano. Mientras tanto, o si falla, el título son los primeros 100 caracteres de tu primer pedido. Una copia hecha con `/fork` recibe un título nuevo después de su primer mensaje. También puedes renombrar una sesión desde la lista. La pestaña de la terminal muestra el título de la sesión actual.

### Los mensajes

Cada sesión tiene su archivo `<id-de-sesión>.jsonl`, donde los mensajes se van agregando en orden. Los campos más comunes:

| Campo | Qué es |
| ----- | ------ |
| `id` | El identificador del mensaje |
| `sessionId` | La sesión a la que pertenece |
| `role` | Quién lo escribió: `system`, `user`, `assistant` o `tool` |
| `content` | El texto |
| `contentParams` | Contenido estructurado, como una imagen |
| `messageParams` | Datos para el modelo, como las llamadas a herramientas y el razonamiento |
| `visible` | Si se muestra en la interfaz |
| `compacted` | Si quedó reemplazado por un resumen al compactar |
| `checkpointHash` | El punto de control del código asociado, para `/undo` |
| `meta` | Datos extra para mostrar herramientas, skills, permisos, resúmenes y avisos |

Al cargar un archivo de mensajes, Colmena lee el JSON línea por línea. Las líneas dañadas se saltan, así el resto del historial se puede seguir usando.

### Los puntos de control del código

Colmena guarda los puntos de control en `file-history/.git`. Es un historial interno de archivos y no tiene nada que ver con el Git de tu proyecto.

- Cada sesión nueva arranca una rama interna con el nombre de la sesión.
- Antes de cada pedido tuyo, Colmena guarda el estado de los archivos que ya sigue.
- Antes y después de que una herramienta cambie un archivo, guarda su estado si hace falta.
- El `checkpointHash` de tus mensajes une un punto de la conversación con un estado del código.

Los puntos de control cubren lo que el agente cambió con sus herramientas de escribir y editar, también a través de un subagente que edita. No cubren lo que cambiaron los comandos que corrió, como `sed -i`, `rm`, un formateador o una instalación de paquetes: `/undo` no deshace eso, y para volver atrás hay que usar git. `/undo` no toca archivos que no tienen que ver.

## La vida de una sesión

### Crear una sesión

Al crear una sesión, Colmena:

1. Genera un identificador nuevo.
2. Arranca la rama de puntos de control de esa sesión.
3. Agrega la sesión a `sessions-index.json`.
4. Escribe las instrucciones del sistema, el contexto, las instrucciones del proyecto y tu mensaje.
5. Hace la petición al modelo y va actualizando el índice y los mensajes a medida que llegan las respuestas y terminan las herramientas.

Cada proyecto conserva las 50 sesiones más recientes. Al pasarse de ese número, las más viejas salen del índice y se borran sus mensajes y lo que tenían en uso.

### Seguir una sesión

`/resume` muestra las sesiones del proyecto y te deja elegir cuál seguir.

`/continue` sigue la sesión activa. Si no hay ninguna, abre la lista para elegir.

Al seguir una sesión, Colmena lee sus mensajes, deja fuera los que se compactaron, completa las llamadas a herramientas que quedaron a medias y arma con el resto la conversación que se manda al modelo.

### Copiar una sesión con `/fork`

`/fork` copia la conversación activa y te pasa a la copia. Desde la línea de comandos, `--fork <id-de-sesión>` copia una sesión en particular, y `-f` o `--fork` solos copian la sesión más reciente del proyecto. `--fork` no se puede combinar con `--resume` ni con `--last`.

La copia conserva los mensajes, el tamaño del contexto y el punto de partida del código, y empieza con el consumo en cero. Lo que pase después en la copia (mensajes, consumo, puntos de control) no cambia la sesión original.

### Compactar una sesión larga

Cuando la conversación crece demasiado, Colmena compacta los mensajes más viejos:

- Resume un tramo de mensajes viejos que no son del sistema.
- Los marca con `compacted: true`.
- Agrega un mensaje de sistema invisible con el resumen.

Las peticiones siguientes usan los mensajes que quedan activos y el resumen. Los mensajes originales siguen en el archivo JSONL, para poder revisarlos y para el historial de la interfaz.

### Interrupciones, fallos y esperas de permiso

El estado de la sesión cambia mientras trabaja:

- Si la interrumpes, queda en `interrupted` y Colmena detiene lo que estaba corriendo.
- Si falla una petición, queda en `failed` y el motivo se anota en el índice.
- Si una herramienta necesita tu confirmación, queda en `ask_permission`.
- Si una herramienta necesita que escribas algo, queda en `waiting_for_user`.

Estos estados se guardan en `sessions-index.json`, así que los sigues viendo en la lista después de volver a abrir Colmena.

## Cómo usa `/undo` lo guardado

Las opciones de `/undo` son tus mensajes visibles que no se compactaron. Para cada uno, Colmena busca su `checkpointHash` y comprueba que se pueda restaurar.

Según lo que elijas, puede:

| Operación | Qué hace |
| --------- | -------- |
| Restaurar la conversación | Corta la conversación antes del mensaje elegido y actualiza la última respuesta en el índice |
| Restaurar el código | Lee el punto de control elegido en `file-history/.git` y devuelve los archivos seguidos a ese estado |
| Restaurar los dos | Primero el código y después la conversación |

Restaurar la conversación reescribe el archivo JSONL de la sesión. Restaurar el código cambia los archivos del proyecto que cubre ese punto de control.

## Borrar y renombrar

Al borrar una sesión desde la lista, Colmena:

- La quita de `sessions-index.json`.
- Borra su archivo `<id-de-sesión>.jsonl`.
- Libera lo que tenía en memoria, su carpeta de trabajo temporal y los procesos que seguía.

Renombrar una sesión solo cambia el campo `summary` del índice. No toca los mensajes ni los puntos de control.

## Para tener en cuenta

- Las sesiones se guardan en tu carpeta de usuario, separadas por proyecto.
- Si mueves la carpeta de un proyecto, la ruta nueva genera otro `<código-del-proyecto>`, y el historial de la ruta vieja no se traslada solo.
- `file-history/.git` es el repositorio interno de Colmena; no lo edites a mano.
- Borrar una sesión no elimina todo lo que guardó el repositorio interno. Sobre todo quita su entrada del índice, su archivo de mensajes y lo que tenía en uso.
