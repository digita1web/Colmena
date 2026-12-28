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
