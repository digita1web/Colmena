# Investigación: subagentes que editan

Fecha: 28 de diciembre de 2026. Para la 0.9.8.

Hoy los subagentes de Colmena solo leen. Revisan, planean, depuran y exploran, y si alguno cambia algo, Colmena lo deshace con una foto del proyecto tomada antes. Antes de dejarlos editar, quise ver cómo lo resuelven los agentes que ya lo hacen.

## Qué leí

- Codex (openai/codex, código del 28 de diciembre de 2026): `codex-rs/core/src/tools/handlers/multi_agents_spec.rs` (las instrucciones de la herramienta `spawn_agent`), `multi_agents/spawn.rs`, `core/src/agent/child_config.rs` (qué hereda el subagente) y los límites en `core/src/config/mod.rs`.
- OpenCode (anomalyco/opencode, código del 29 de diciembre de 2026): `packages/core/src/tool/plugin/subagent.ts` (la herramienta), `plugin/agent.ts` (los agentes que trae), `session/subagent-depth.ts` y `file-mutation.ts` (los candados por archivo).
- Gemini CLI (google-gemini/gemini-cli, código del 23 de diciembre de 2026): `packages/core/src/agents/generalist-agent.ts`, `agents/local-executor.ts` y `services/worktreeService.ts`.
- Claude Code no publica su código, así que leí su documentación oficial de subagentes (code.claude.com/docs/en/sub-agents).

Descargué los repositorios con `git clone --depth 1` en una carpeta aparte y no ejecuté nada de ellos.

## Cómo lo hace cada uno

### Codex

Los subagentes editan en la misma carpeta que el agente principal. `apply_spawn_agent_runtime_overrides` les copia la carpeta de trabajo, la política de aprobación y el perfil de permisos del turno que los lanzó, para que "no estén en desacuerdo con su padre". No hay una copia del proyecto por subagente; la opción de trabajar en un worktree existe, pero para toda la sesión.

Para que no se pisen, Codex confía en las instrucciones. La descripción de `spawn_agent` le pide al modelo que reparta el trabajo "para que cada tarea delegada tenga un conjunto de archivos distinto", que no delegue lo que bloquea su siguiente paso, que no repita lo que delegó y que el subagente diga qué archivos cambió. También le prohíbe lanzar subagentes si nadie los pidió: pedir "más profundidad" o "una investigación" no cuenta como permiso.

Los límites por defecto son 6 subagentes a la vez y un solo nivel: un subagente no puede lanzar otros. Al pasarse, la herramienta responde "Agent depth limit reached. Solve the task yourself."

### OpenCode

Los subagentes son sesiones hijas en la misma carpeta, y siempre corren en segundo plano: la herramienta devuelve un identificador al instante y el resultado llega después como mensaje. El agente "general" puede hacer todo lo que permite la configuración, menos hacerte preguntas (`question` en `deny`); el agente "explore" solo puede leer, buscar y usar la terminal, y no puede lanzar otros. Por defecto se permiten dos niveles (`experimental.subagent_depth`).

Lo más útil para Colmena está en `file-mutation.ts`: cada edición de un archivo es una transacción de leer, preparar y escribir que se hace con un candado por archivo (`KeyedMutex`). Si el agente principal y un subagente tocan el mismo archivo a la vez, uno espera al otro en vez de pisarlo.

### Gemini CLI

El subagente "generalist" recibe todas las herramientas del agente principal y trabaja en la misma carpeta. Cuando una herramienta pide confirmación, la pregunta te llega con el nombre del subagente (`local-executor.ts`).

Tiene un servicio de worktrees, pero para la sesión entera: con una opción al arrancar, crea `.gemini/worktrees/<nombre>` en una rama `worktree-<nombre>` y guarda el commit de partida. Al terminar, `hasWorktreeChanges` mira `git status --porcelain` y si el commit se movió; si no hubo cambios, borra el worktree y su rama, y si algún comando de git falla, lo da por modificado y no borra nada.

### Claude Code

Según su documentación, los subagentes también editan en la carpeta de la conversación y heredan tus reglas de permisos. Cuando uno necesita permiso, la pregunta aparece en tu sesión con el nombre del subagente; puedes negar esa llamada sin detenerlo, y un mensaje de otro agente nunca cuenta como tu aprobación.

Es el único que aísla a cada subagente por separado. Con `isolation: worktree`, el subagente corre en un worktree temporal de git, "una copia aislada del repositorio" que parte de la rama por defecto y no del `HEAD` de la sesión. Sus comandos de terminal corren dentro de esa copia, y uno que apunte a la carpeta principal falla con un error. Si no hizo cambios, Claude Code puede borrar el worktree. La documentación no dice cómo vuelven esos cambios a la carpeta principal.

Por defecto lanza los subagentes en segundo plano, permite hasta tres niveles y, según la memoria del equipo, hasta 32 o 64 a la vez. Los de segundo plano conservan las herramientas de edición.

## Comparación

| | Codex | OpenCode | Gemini CLI | Claude Code | Colmena hoy |
| --- | --- | --- | --- | --- | --- |
| ¿Editan? | Sí | Sí ("general") | Sí ("generalist") | Sí | No |
| Carpeta | La misma | La misma | La misma | La misma, o su worktree | La misma, en solo lectura |
| Copia por subagente | No | No | No (worktree por sesión) | Sí, opcional | No |
| Contra choques | Instrucciones: archivos distintos | Candado por archivo | Nada propio | Worktree opcional | No hace falta |
| Permisos | Los del padre | Los de la configuración | Te pregunta a ti | Los tuyos; te pregunta a ti | Solo lectura forzada |
| A la vez | 6 | Sin tope propio | No lo vi | 32 o 64 | 4 en segundo plano |
| Niveles | 1 | 2 | No lo vi | 3 | 1 |

## Lo que propongo para Colmena

Ninguno inventa algo raro: los cuatro dejan editar en la misma carpeta, con los mismos permisos, y te pasan las preguntas. Copio ese modelo y le sumo el worktree por subagente de Claude Code para el trabajo en paralelo.

1. Un modo nuevo, `work`, para que un subagente edite. Corre en la misma carpeta, con tus permisos, el aislamiento de comandos de siempre y los hooks. Las preguntas de permiso te llegan con su nombre, como en Claude Code y Gemini CLI. No puede hacerte preguntas con `AskUserQuestion`, como el "general" de OpenCode. Los modos `review`, `plan`, `debug` y `explore` siguen en solo lectura, con la foto que deshace cambios.
2. Un candado por archivo para las ediciones, como OpenCode. Colmena ya tiene media defensa: `edit` exige un `snippet_id` y falla si el archivo cambió desde que se leyó. Con el candado, dos ediciones al mismo archivo no se mezclan, y si una deja vieja la lectura de la otra, la segunda falla con ese aviso y tiene que volver a leer.
3. En primer plano, en la misma carpeta. En segundo plano, solo con `isolation: worktree`: cada subagente que edita mientras el agente principal sigue trabajando tiene su propio worktree, dentro de la carpeta de estado de Colmena y no dentro del proyecto (Gemini lo pone en `.gemini/worktrees`, que el aislamiento tendría que proteger aparte). El aislamiento de comandos le da permiso de escritura solo a ese worktree, que es lo mismo que exige Claude Code.
4. El worktree parte del estado actual, no de la rama por defecto. Claude Code parte de la rama por defecto, y un subagente así no ve lo que el agente principal ya cambió sin commitear. Mi idea es crear un commit temporal del estado actual con `git stash create`, que no toca tu carpeta ni tu lista de stashes, y abrir el worktree desde ahí. Hay que probarlo antes de darlo por bueno.
5. Al terminar, si el worktree no tiene cambios, se borra con su rama, con la lógica de Gemini: si git falla, no se borra nada. Si tiene cambios, el agente principal recibe el diff y la lista de archivos, y Colmena lo aplica en la carpeta principal con `git apply --3way`. Si hay conflictos, no aplica nada a medias: se lo dice al agente y deja el worktree para que lo revises.
6. Las instrucciones de Codex, adaptadas: lanzar un subagente que edita solo cuando la tarea se divide en partes con archivos distintos, no delegar lo que bloquea el siguiente paso, no repetir lo delegado y pedirle la lista de archivos cambiados.
7. Límites de Codex para empezar: un solo nivel (un subagente no lanza otros) y los mismos cuatro a la vez que hoy. Se pueden subir después con datos.
8. Las revisiones de calidad siguen igual: la verificación exige que pasen las comprobaciones después del último cambio, venga del agente principal o de un subagente, y un subagente en un worktree corre las comprobaciones dentro de su copia antes de entregar.

## Dudas que hay que resolver antes de programar

- Un worktree no trae `node_modules` ni otras carpetas ignoradas, así que las pruebas pueden fallar dentro. Hay que ver si conviene enlazarlas desde la carpeta principal y qué riesgos tiene eso con el aislamiento.
- Cómo mostrar en la terminal y en VS Code qué subagente está pidiendo permiso, sin confundirlo con el agente principal.
- Si `git apply --3way` alcanza o hace falta algo más para juntar los cambios, por ejemplo cuando el subagente creó o borró archivos.
- Cuánto cuesta. Cada subagente es una sesión aparte y no rompe la caché de la principal, pero un trabajo en paralelo suma pedidos. Hay que medirlo en el banco con tareas grandes nuevas, con saldo de DeepSeek y estimando el costo antes.

## Plan de implementación

Escrito el 28 de diciembre de 2026, después de leer cómo están hechos hoy los subagentes de Colmena (`runSubagent` y `startBackgroundSubagent` en `session.ts`, `tools/agent-handler.ts`, `common/subagent.ts`).

### Lo que hay hoy y lo que cambia

Un subagente es otro `SessionManager` con `isSubagent: true` y `nonInteractive: true`, permisos de solo lectura (`readOnlyPermissions`) y las revisiones de calidad apagadas. En primer plano, `guardCommand` deshace después de cada comando lo que haya cambiado; en segundo plano corre en el aislamiento con todo el proyecto en solo lectura. Un subagente no puede lanzar otros, y hay como máximo 4 en segundo plano.

Pedir permiso en Colmena cierra el turno: la sesión queda en `ask_permission` y sigue cuando respondes. Un subagente no interactivo no puede hacer eso, así que dejarlo preguntar necesita un puente nuevo con la sesión principal.

### Fase 0: pruebas de concepto, sin tocar Colmena

Guiones aparte, en una carpeta temporal, para responder las dudas antes de diseñar sobre supuestos:

1. Partir un worktree del estado actual con `git stash create`, incluidos los archivos nuevos sin commitear, sin tocar la carpeta ni la lista de stashes del usuario.
2. Juntar los cambios de vuelta: `git apply --3way` frente a aplicar solo si los archivos no cambiaron desde la base, con archivos creados, borrados y binarios.
3. Correr `npm test` dentro de un worktree con `node_modules` enlazado desde la carpeta principal, dentro del aislamiento de Linux.
4. Ver qué hace git dentro del worktree cuando `.git` del repositorio principal está en solo lectura, como en el aislamiento.

Resultado: una sección nueva en este documento con lo que funcionó y lo que no.

### Fase 1: el modo `work` en primer plano

1. `work` en `SUBAGENT_MODES`, con sus instrucciones: editar solo lo pedido, correr las comprobaciones, terminar con la lista de archivos cambiados. Las reglas de Codex para delegar van en la descripción de la herramienta `Agent`.
2. Un subagente `work` corre sin `guardCommand` y con los permisos del usuario en vez de `readOnlyPermissions`, con el aislamiento y los hooks de siempre. `AskUserQuestion` queda bloqueada para él.
3. Lo que necesitaría preguntar se rechaza con un mensaje claro y el subagente lo informa en su respuesta, para que el agente principal lo pida él. Es el comportamiento hasta la fase 3.
4. Sus ediciones cuentan como del agente principal: entran en `reviewStates` y `taskEvidence`, así la puerta de verificación exige las comprobaciones y el informe de calidad las registra.
5. Los subagentes personalizados siguen en solo lectura; uno que declare `mode: work` en su encabezado puede editar solo si confías en el proyecto, igual que su modelo.

Pruebas: un subagente guionizado que edita y su edición queda; una acción que pediría permiso se rechaza; la verificación exige comprobaciones después de su edición; review, plan, debug y explore siguen deshaciendo cambios.

### Fase 2: candado por archivo

Las herramientas `write` y `edit` toman un candado por ruta real del archivo durante leer, preparar y escribir, como `FileMutation.withLock` de OpenCode. Con el `snippet_id`, una edición sobre una lectura vieja falla y pide volver a leer.

Pruebas: dos ediciones al mismo archivo a la vez, del agente principal y de un subagente, no se mezclan, y la segunda falla si su lectura quedó vieja.

### Fase 3: el puente de permisos

Cuando un subagente `work` en primer plano necesita permiso, la sesión principal pausa su turno en `ask_permission` con la pregunta del subagente y su nombre, y al responder sigue el subagente donde estaba. Así lo hacen Claude Code y Gemini CLI. Negar una llamada no detiene al subagente, y un mensaje de otro agente nunca cuenta como aprobación.

Pruebas: la pregunta aparece con el nombre del subagente en la terminal y en VS Code; aprobar sigue y negar rechaza solo esa llamada; interrumpir detiene al subagente.

### Fase 4: worktree por subagente en segundo plano

1. Un subagente `work` en segundo plano recibe su worktree en la carpeta de estado de Colmena, partido del estado actual con lo que haya confirmado la fase 0.
2. El aislamiento le da escritura solo a su worktree; la carpeta principal queda en solo lectura para él.
3. Al terminar, sin cambios, se borra el worktree con su rama (si git falla, no se borra nada). Con cambios, el agente principal recibe el diff y la lista de archivos, y Colmena los aplica con el método elegido en la fase 0. Si no se pueden aplicar limpios, no se aplica nada y el worktree queda para que lo revises.
4. En segundo plano no hay puente de permisos: lo que necesitaría preguntar se rechaza y se informa, como en la fase 1. Sin aislamiento disponible (Windows sin WSL), un `work` en segundo plano corre en primer plano, como hoy los demás.

Pruebas: dos subagentes en paralelo con archivos distintos entregan los dos cambios; dos que tocan el mismo archivo no dejan nada a medias; un worktree sin cambios desaparece; uno con conflicto queda y se avisa.

### Fase 5: cierre

1. Revisión adversarial de todo lo nuevo, sobre todo del puente de permisos y del worktree.
2. CI en los cinco sistemas.
3. Medición en el banco con dos o tres tareas grandes nuevas que se puedan repartir, con y sin subagentes que editan. Gasta saldo de DeepSeek: se estima el costo y se pide permiso antes.
4. Documentación en español y en inglés (calidad, configuración, permisos), CHANGELOG, web, fichas de las tiendas y hoja de ruta, según la lista de `docs/publicar.md`.

### Límites para empezar

Un solo nivel y 4 subagentes a la vez, como hoy y como Codex. Se suben después con datos del banco.

## Resultados de la fase 0 (28 de diciembre de 2026)

El guion está en `pruebas/subagentes-fase0.ts` y corre con `npx tsx` desde `packages/core`, en Linux con bubblewrap. Arma un repositorio de prueba en una carpeta temporal, con cambios sin commitear del agente principal, un archivo nuevo, un binario y `node_modules` ignorado. Pasaron las 23 comprobaciones.

Lo que funcionó:

- Partir del estado actual. `git stash create` arma un commit con los cambios sin commitear sin tocar la carpeta ni la lista de stashes. Los archivos nuevos que no están ignorados se suman encima con un índice temporal (`GIT_INDEX_FILE`), así el índice del usuario queda igual.
- El worktree de Gemini, con dos cambios: va fuera del proyecto, en la carpeta de estado de Colmena, y usa `--detach` en vez de una rama, así no quedan ramas en el repositorio del usuario y borrarlo es solo `git worktree remove`.
- El aislamiento de Colmena tal como está: con `readOnlyProject` y el worktree en `allowWrite`, el subagente edita, crea, borra y cambia un binario en su copia, y no puede escribir en la carpeta principal. `npm test` corre con `node_modules` enlazado desde la carpeta principal, y `git status` funciona aunque el `.git` principal esté en solo lectura.

Lo que no funcionó, y el cambio de plan:

- `git apply --3way` no sirve para juntar los cambios. Exige que la carpeta coincida con el índice ("no concuerda con el índice"), y en medio de una tarea casi nunca coincide, porque el agente principal tiene cambios sin commitear. En su lugar, Colmena fusiona archivo por archivo con `git merge-file`, que viene con git: la versión de la base, la de la carpeta y la del subagente. Si la carpeta no cambió ese archivo, se toma el del subagente; si cambió otra parte, se fusiona; si los dos cambiaron lo mismo, o es un binario que cambiaron los dos, es un conflicto. Todo se prepara en memoria y, si hay un solo conflicto, no se escribe nada. Probado: un archivo que los dos cambiaron en partes distintas queda con los dos cambios, y uno que cambiaron en la misma línea se detecta antes de tocar la carpeta.

Pendiente para las fases siguientes:

- macOS: el guion usa bubblewrap. El CI de macOS lo probará con Seatbelt cuando esté dentro de Colmena.
- El enlace de `node_modules` aparece en `git status` del worktree, porque `node_modules/` en `.gitignore` solo cubre carpetas. Se excluye al calcular los cambios.
- `git merge-file` no ve los permisos de los archivos (un `chmod +x`) ni los enlaces simbólicos. Un cambio así cuenta como conflicto hasta tratarlo aparte.

## Resultados de las fases 1 a 4 (28 de diciembre de 2026)

- Fase 1: el modo `work` en primer plano. Lo que necesitaba permiso se rechazaba con un mensaje claro hasta la fase 3.
- Fase 2: el candado por archivo (`common/file-lock.ts`). La prueba reproduce el cambio que se perdía cuando `edit` esperaba al modelo para corregir un texto, y falla si se quita el candado.
- Fase 3: el puente de permisos. Hay dos lugares en `runSessionIterations` que ejecutan herramientas (las pendientes y las de una respuesta nueva del modelo); los dos tienen que dejar la llamada `Agent` pendiente cuando el subagente pide permiso. La prueba con un subagente real lo encontró.
- Fase 4: el worktree en segundo plano (`common/subagent-worktree.ts`). Las ideas de la fase 0 funcionaron dentro de Colmena: `git stash create` con índice temporal, `--detach` fuera del proyecto y `git merge-file` por archivo. Se sumaron dos protecciones que la fase 0 no tenía. Los comandos de git que corren fuera del aislamiento llevan los hooks y fsmonitor apagados y sin transporte, y un repositorio con filtros configurados (`filter.*`, como Git LFS) no recibe worktree, porque git ejecuta los filtros al leer y escribir archivos. Al aplicar los cambios, un archivo cuya carpeta en el proyecto es un enlace que sale del repositorio cuenta como conflicto y no se escribe.
- Con el aislamiento real de Linux, el subagente escribe en su worktree, `npm test` y `git status` funcionan dentro, y no puede escribir en el repositorio. Límite conocido: si el proyecto está dentro de `/tmp`, el aislamiento monta su `/tmp` privado encima del repositorio y el subagente no lo ve; en ese caso git y las pruebas fallan dentro del worktree.
