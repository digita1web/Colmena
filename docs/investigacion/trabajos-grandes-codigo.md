# Investigación de código: qué reutilizar para trabajos grandes, la biblioteca de herramientas y code mode

Fecha: 28 de diciembre de 2026. Continúa [trabajos-grandes.md](trabajos-grandes.md).

Se leyó el código (no solo los README) de cada proyecto, descargado con `git clone --depth 1` o con `gh api`. No se ejecutó nada de esos proyectos ni se gastó saldo. Las estrellas, licencias y fechas de actividad salen de `gh api repos/DUEÑO/REPO` del 28 de diciembre de 2026.

## 1. Resumen y recomendación

**Lista de tareas que Colmena hace cumplir.** Ningún proyecto abierto hace cumplir en código el orden *y* la verificación de cada tarea. Spec Kit, cc-sdd y BMAD lo piden en el prompt. OpenSpec hace cumplir en código solo el orden de los documentos (propuesta, especificaciones, diseño, tareas), no el de las tareas. Task Master tiene una máquina de estados real (RED, GREEN, COMMIT), pero los resultados de las pruebas los informa el propio agente en un JSON. Get Shit Done (GSD) corre en paralelo, por oleadas y en código, pero su verificación es otra sesión del modelo. Recomendación: escribir en Colmena un módulo propio, pequeño, que tome:
- el formato de `tasks.md` de cc-sdd (compatible con Kiro): `- [ ] 1.2 (P) descripción` con `_Depends: 1.1_` y `_Boundary: ..._`;
- el lector de casillas y la validación de ciclos del grafo de OpenSpec (MIT, TypeScript);
- la ejecución por oleadas de GSD (MIT), calculando las oleadas a partir de las dependencias en vez de confiar en el número que escribe el modelo.

La verificación de cada tarea sale de la puerta de verificación que Colmena ya tiene (`packages/core/src/common/verification-gate.ts`). Esa puerta mira los comandos que de verdad corrieron y cómo terminaron, así que es más fuerte que lo que hace cualquiera de los proyectos estudiados.

**Biblioteca de herramientas sin romper la caché.** La lista `tools` no cambia nunca dentro de una sesión. Tiene las herramientas propias, `tool_search` y un despachador genérico `call_tool(name, arguments)`. Las definiciones encontradas llegan como resultado de `tool_search`, o sea al final de la conversación. Es lo mismo que hacen OpenAI con su tool search (agrega las herramientas descubiertas al final del contexto para conservar la caché), OpenCode (el catálogo y sus cambios van como mensajes, y las herramientas encontradas se llaman por ruta) y goose (`tools.call("ext__tool", {...})`). Para el buscador conviene portar el BM25 por campos de OpenCode (MIT, unas 150 líneas). Para validar los argumentos sirve `validateArguments` de `packages/core/src/mcp/mcp-schema.ts`, que ya existe.

**Code mode.** No sirve copiar ningún ejecutor tal cual: el de Cloudflare solo corre en Workers, el de goose es Rust con Boa y el de OpenCode depende de Effect 4 y de un intérprete propio. Recomendación: un proceso Node que corra *dentro* del aislamiento que Colmena ya tiene (bubblewrap o sandbox-exec), sin red y sin escritura, con un puente JSON por líneas sobre stdin y stdout. Por ese puente cada llamada vuelve al `ToolExecutor` del anfitrión, con sus permisos y hooks. Del paquete de Cloudflare (MIT) conviene adaptar las piezas que no dependen de Workers: `generateTypesFromJsonSchema`, `normalizeCode` (con acorn), el Proxy que convierte `ns.herramienta(args)` en un mensaje y el recorte de la salida.

## 2. Por función

### 2.1 Listas de tareas que se hacen cumplir

| Repo | Estrellas | Licencia | ¿Compatible con Apache-2.0? | Último push |
|---|---|---|---|---|
| [github/spec-kit](https://github.com/github/spec-kit) | 157 385 | MIT | Sí | 24-12-2026 |
| [Fission-AI/OpenSpec](https://github.com/Fission-AI/OpenSpec) | 77 991 | MIT | Sí | 28-12-2026 |
| [gsd-build/get-shit-done](https://github.com/gsd-build/get-shit-done) | 63 989 | MIT | Sí | 31-05-2026 |
| [bmad-code-org/BMAD-METHOD](https://github.com/bmad-code-org/BMAD-METHOD) | 57 469 | MIT más aviso de marca (GitHub lo marca NOASSERTION) | Sí para el código. El nombre "BMAD" no se puede usar | 28-12-2026 |
| [eyaltoledano/claude-task-master](https://github.com/eyaltoledano/claude-task-master) | 28 674 | MIT con "Commons Clause" | **No**: prohíbe vender el software y no es una licencia abierta. Sirve solo como idea | 15-12-2026 |
| [gotalab/cc-sdd](https://github.com/gotalab/cc-sdd) | 3 824 | MIT | Sí | 22-10-2026 |

**Spec Kit.**
- Formato: `templates/tasks-template.md`, con líneas `- [ ] T012 [P] [US1] Descripción con ruta`. `[P]` significa que la tarea puede correr en paralelo. Las dependencias se escriben en prosa ("depends on T012, T013") y en una sección "Dependencies & Execution Order". No hay campo que se pueda leer con un programa.
- Cumplimiento: `templates/commands/implement.md` *pide* ir fase por fase, detenerse si falla una tarea que no es paralela y marcar `[X]`. Nada lo verifica en código.
- Lo nuevo: un motor de flujos en Python (`src/specify_cli/workflows/`) con pasos `gate` (aprobación humana entre especificar, planear y generar tareas), `shell`, `fan-out` con `max_concurrency`, `while` y otros (`workflows/speckit/workflow.yml`). La implementación entera sigue siendo un solo paso `speckit.implement`: las tareas individuales no pasan por el motor.
- Qué tomar: las aprobaciones entre etapas (idea) y la plantilla de tareas (texto, MIT). No hace falta su código Python.

**OpenSpec.**
- Formato: `schemas/spec-driven/templates/tasks.md`, con `## 1. Grupo` y `- [ ] 1.1 Tarea`. Las instrucciones del esquema exigen que cada tarea diga *cómo se verifica* ("verify the export test passes"). Las dependencias se expresan solo con el orden.
- Cumplimiento en código: `src/core/artifact-graph/` (TypeScript). `schema.ts` valida IDs duplicados, referencias `requires` y ciclos. `graph.ts` (`ArtifactGraph`, orden topológico de Kahn, `getNextArtifacts`, `getBlocked`) decide qué documento toca escribir. `state.ts` marca un documento como hecho cuando el archivo existe. La fase `apply` exige `tasks` (`apply: requires: [tasks]`). `src/utils/task-progress.ts` cuenta el avance, y archivar avisa si quedan tareas sin hacer.
- Qué tomar: (a) `TASK_LINE_PATTERN` de `task-progress.ts`, una expresión regular muy probada que lee casillas `[ ]`, `[x]`, `[~]` y listas numeradas, y cuyos comentarios explican cada error que corrigió (#1761); (b) la validación de ciclos y el orden topológico de `artifact-graph`, para el grafo de tareas.

**cc-sdd** (lo más parecido a Kiro).
- Formato: `tools/cc-sdd/templates/shared/settings/templates/specs/tasks.md` usa `- [ ] 2.1 (P) Descripción` con anotaciones `_Requirements: 1.2_`, `_Boundary: Componente_` y `_Depends: 1.1_`. Las reglas de `rules/tasks-parallel-analysis.md` dicen cuándo marcar `(P)`: sin dependencia de datos, sin archivos compartidos y con límites que no se cruzan.
- Aprobaciones: `spec.json` (`templates/specs/init.json`) guarda `approvals.requirements|design|tasks.{generated,approved}` y `ready_for_implementation`.
- Cumplimiento: solo en el prompt. `skills/kiro-impl/SKILL.md` pide revisar `_Depends:_` antes de cada tarea, un subagente que implementa, otro que revisa (con veredicto `APPROVED | REJECTED` en un bloque fijo), "verify-completion" antes de marcar `[x]` y un commit por tarea. Pero aclara: "`(P)` ... kiro-impl processes them sequentially". **No corre nada en paralelo.**
- Qué tomar: el formato de `tasks.md` y `spec.json` (MIT). Así los proyectos que ya usan Kiro o cc-sdd funcionan con Colmena. También sirven las plantillas de prompt `implementer-prompt.md`, `reviewer-prompt.md` y `debugger-prompt.md` como base para los subagentes.

**BMAD-METHOD.** `skills/method/bmad-build-auto/` guarda un plan con estado en la cabecera (`status: draft|in-progress|...`, `baseline_revision`). `step-03-implement.md` corre los comandos de la sección `## Verification` del plan y se detiene con `blocked` si fallan. Todo está escrito como instrucciones para el modelo. No tiene grafo de tareas. Aporta poco que no tengan los otros.

**Task Master.**
- Formato: `tasks.json` con `dependencies: string[]`, `testStrategy` y `subtasks` (`packages/tm-core/src/common/types/index.ts`).
- `scripts/modules/task-manager/find-next-task.js` elige la siguiente tarea cuyas dependencias estén `done`.
- `packages/tm-core/src/modules/workflow/orchestrators/workflow-orchestrator.ts` es una máquina de estados real (PREFLIGHT, BRANCH_SETUP, SUBTASK_LOOP con RED, GREEN y COMMIT, y FINALIZE) que lanza error ante una transición inválida ("GREEN phase must have zero failures").
- La falla de fondo: los resultados de las pruebas los pasa el agente con `--results '{"total":10,"passed":9,...}'` (`apps/cli/src/commands/autopilot/complete.command.ts`), así que el agente puede declarar lo que quiera.
- La licencia impide copiar código. Lección: la máquina de estados es buena idea, pero la evidencia tiene que observarla el anfitrión.

**Get Shit Done (GSD).**
- Es lo más cercano a "en código". `sdk/src/plan-parser.ts` lee planes con cabecera `wave`, `depends_on`, `files_modified` y `must_haves`.
- `sdk/src/phase-runner.ts` (`runExecuteStep`) agrupa los planes sin terminar por oleada, corre cada oleada con `Promise.allSettled` y no empieza la siguiente hasta que termina la anterior. `runPhase` solo avanza de fase si la verificación pasó: "never mark a phase complete when gaps were found".
- Límites: el número de oleada lo escribe el modelo (`sdk/src/query/verify.ts` apenas avisa si "Wave > 1 but depends_on is empty"); la verificación la hace otra sesión del modelo, que escribe `VERIFICATION.md`; y el SDK depende de `@anthropic-ai/claude-agent-sdk`. Para el paralelo usa worktrees de git (`get-shit-done/workflows/execute-phase.md`, `sdk/src/query/worktree.ts`).
- Qué tomar: la estructura de `runExecuteStep` (oleadas, `allSettled`, eventos de inicio y fin de oleada) y la idea de un worktree por tarea paralela.

**Cómo encaja con Colmena.**
- `UpdatePlan` (`packages/core/src/prompt.ts`, alrededor de la línea 550; manejador en `packages/core/src/tools/update-plan-handler.ts`) hoy recibe el plan completo como texto libre. Habría que agregar un estado estructurado de tareas en el núcleo, por ejemplo `packages/core/src/common/task-plan.ts`, guardado por Colmena en `.colmena/specs/<nombre>/state.json`. El modelo no puede escribir ese archivo.
- Para marcar una tarea, una herramienta `CompleteTask(id)`. Colmena la rechaza si (a) hay dependencias sin terminar o (b) `pendingChecks(cycle, checks)` de `verification-gate.ts` no está vacío desde la última edición de esa tarea. `recordEdit` y `recordCommand` ya registran lo necesario. Hay que abrir un ciclo de verificación por tarea (`newVerificationCycle()`) en vez de uno por turno.
- Si el modelo edita las casillas de `tasks.md` a mano, Colmena vuelve a escribir las casillas a partir del estado. La protección de archivos que ya existe para `.vscode` y similares (`PROTECTED_PROJECT_PATHS` en `packages/core/src/common/sandbox.ts`) podría cubrir `state.json`.
- Terminar el turno con tareas pendientes se bloquea igual que hoy lo hace la puerta de verificación (y como el hook `Stop`, con un máximo de rondas, ver `MAX_STOP_HOOK_BLOCKS` en `packages/core/src/common/hooks.ts`).
- Las aprobaciones de requisitos, diseño y tareas usan `AskUserQuestion`. Se guardan en un `spec.json` con el mismo formato que cc-sdd.
- El paralelo choca con algo actual: los subagentes son de solo lectura (`packages/core/src/common/subagent.ts`, `custom-agents.ts`: "read-only, whatever a `tools` field says"). Para implementar en paralelo hacen falta trabajadores que escriban, cada uno en su worktree, con el aislamiento apuntando al worktree como raíz del proyecto. El aislamiento protege `.git/config` y `.git/hooks` (`sandbox.ts`, líneas 881 y 1021), así que los worktrees los crea y los fusiona el anfitrión, nunca un comando dentro del aislamiento.

**Riesgos.** Conflictos al fusionar worktrees. Tareas que "pasan" porque el proyecto no tiene pruebas para esa parte (`requireTests` ayuda, pero no alcanza). Costo de varios subagentes en paralelo. Kiro es cerrado: que arme un grafo y corra oleadas lo dice la investigación anterior, no lo verifiqué en código.

### 2.2 Biblioteca de herramientas (búsqueda en el cliente)

| Repo | Estrellas | Licencia | ¿Compatible? | Último push |
|---|---|---|---|---|
| [anomalyco/opencode](https://github.com/anomalyco/opencode) (antes sst/opencode) | 237 220 | MIT | Sí | 28-12-2026 |
| [aaif-goose/goose](https://github.com/aaif-goose/goose) (antes block/goose) | 58 324 | Apache-2.0 | Sí | 25-12-2026 |
| [langchain-ai/langgraph-bigtool](https://github.com/langchain-ai/langgraph-bigtool) | 564 | MIT | Sí | 14-12-2026 |
| [run-llama/llama_index](https://github.com/run-llama/llama_index) (recuperación de herramientas) | 53 415 | MIT | Sí | 22-12-2026 |

**OpenCode** (la mejor referencia).
- Con code mode, el modelo ve un catálogo en las instrucciones. `packages/core/src/codemode/catalog.ts` arma bloques: las herramientas fijas con firma y las demás con una línea, hasta un presupuesto de 2000 tokens; si no caben todas, termina con una línea fija sin conteo "para que agregar o quitar una herramienta que no cabe no cambie nada".
- `packages/core/src/codemode/instructions.ts` (`update`) manda los *cambios* del catálogo como mensaje nuevo ("Code Mode catalog updated. Added or updated tools...") en vez de reescribir el principio.
- `packages/core/src/session/context.ts` ordena las instrucciones "from most to least shared ... so the baseline stays a reusable prompt-cache prefix". Las herramientas que aparecen a mitad de la conversación van "after the history ... instead of in the leading tool list, so the thread keeps the main session's cached prompt prefix".
- El buscador está en `packages/codemode/src/codemode/tool-runtime.ts` (`rank`, `makeSearchTool`): BM25 por campos (nombre ×3, espacio de nombres ×2, descripción ×1, parámetros ×0,3), coincidencia por prefijo de 4 letras o más, preferencia por nombres cortos, búsqueda exacta por ruta, paginación con `offset`, y `Intl.Segmenter` para textos que no están en inglés.
- El comentario dice que se comparó "against other rankers ... over an ~11k-tool catalog (anomalyco/evals ...)". Ese repositorio no es público, así que no pude verificar la medición.
- Ojo: en OpenCode, `search` es una función *dentro* de `execute` (code mode), no una herramienta aparte.

**goose.**
- `crates/goose/src/agents/platform_extensions/code_execution.rs` expone tres herramientas: `list_functions`, `get_function_details` y `execute_javascript`. Dentro del programa todo se llama con `await tools.call("extension__tool_name", {...})`, un despachador genérico.
- Con code mode activo, las demás herramientas se ocultan al modelo (`code_execution_mode` en `crates/goose/src/agents/prompt_manager.rs`).
- Por otro lado, `ext_manager.rs` tiene `search_available_extensions` y `manage_extensions`, que *activan* extensiones y así cambian la lista de herramientas. Es el patrón que rompe la caché.

**langgraph-bigtool.** En `langgraph_bigtool/graph.py`, `call_model` hace `llm.bind_tools([retrieve_tools, *selected_tools])` en cada vuelta: la lista crece con cada búsqueda y **cambia el principio del pedido**. Es el ejemplo de lo que no hay que hacer con DeepSeek. Su búsqueda es semántica, con embeddings guardados en el `Store` de LangGraph.

**LlamaIndex** (`ObjectIndex` y recuperación de herramientas): no leí su código a fondo. Usa embeddings, lo que en Colmena exigiría un modelo de embeddings y gastar saldo. Para el tamaño de catálogo de Colmena (decenas o cientos de herramientas MCP), BM25 sin servicios externos alcanza.

**Lo que dicen los proveedores.** La guía de OpenAI dice que su tool search "is designed to preserve the model's cache": las herramientas descubiertas "are injected at the end of the context window". También recomienda no quitar definiciones de herramientas y usar `tool_choice: "none"` en su lugar ([tool search](https://developers.openai.com/api/docs/guides/tools-tool-search), [prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching)). DeepSeek explica que solo hay acierto si el pedido "fully matches a cache prefix unit" ([caché de contexto](https://api-docs.deepseek.com/guides/kv_cache)), pero no dice en qué lugar del texto pone las definiciones de herramientas. Precios del 28 de diciembre de 2026 ([precios](https://api-docs.deepseek.com/quick_start/pricing)): `deepseek-flash` cobra 0,003 USD por millón de tokens de entrada en caché contra 0,15 sin caché (50 veces); `deepseek-v4-pro`, 0,022 contra 0,66 (30 veces).

**Cómo encaja con Colmena.**
- Hoy `getTools(this.getPromptToolOptions(), this.mcpToolDefinitions)` se arma en cada pedido (`packages/core/src/session.ts`, líneas 2775, 2819, 2993 y 3093) y agrega todas las herramientas MCP al final (`prompt.ts`, alrededor de la línea 800).
- `this.mcpToolDefinitions` se reemplaza cuando un servidor MCP se conecta o se desconecta (`session.ts`, líneas 749 a 783). **Eso ya rompe la caché hoy** cada vez que cambia la lista de servidores en medio de una sesión.
- `measureRequest` (línea 2774) incluye `tools` en `route`, y `prompt_cache_hit_tokens` ya se lee (línea 444). Esa es la forma de medir.

**Riesgos.**
- DeepSeek podría elegir peor sin ver el esquema en la lista `tools`. Hay que medirlo en el banco.
- `call_tool` con `arguments` de esquema libre pierde la validación del lado del proveedor. La compensa `validateArguments`, que al fallar devuelve el error y el esquema.
- Los hooks `PreToolUse` con matcher `mcp__servidor__herramienta` tienen que seguir funcionando: el ejecutor debe pasarles el nombre real, no `call_tool`.

### 2.3 Code mode (llamadas a herramientas desde un programa)

| Repo | Estrellas | Licencia | ¿Compatible? | Último push |
|---|---|---|---|---|
| [cloudflare/agents](https://github.com/cloudflare/agents) (`packages/codemode`) | 6 345 | MIT | Sí | 28-12-2026 |
| [anomalyco/opencode](https://github.com/anomalyco/opencode) (`packages/codemode`) más [anomalyco/psychoscript](https://github.com/anomalyco/psychoscript) | 237 220 / 936 | MIT / MIT | Sí | 28-12-2026 |
| [aaif-goose/goose](https://github.com/aaif-goose/goose) (Boa) | 58 324 | Apache-2.0 | Sí (es Rust: solo ideas) | 25-12-2026 |
| [huggingface/smolagents](https://github.com/huggingface/smolagents) | 31 024 | Apache-2.0 | Sí | 24-12-2026 |
| [universal-tool-calling-protocol/code-mode](https://github.com/universal-tool-calling-protocol/code-mode) | 1 797 | MPL-2.0 | Con condiciones: los archivos MPL modificados siguen siendo MPL. Mejor no copiar | 25-08-2026 |
| [laverdet/isolated-vm](https://github.com/laverdet/isolated-vm) | 2 958 | ISC | Sí | 28-12-2026 |

**Cloudflare codemode** (`packages/codemode/src/`).
- `executor.ts`, `DynamicWorkerExecutor`: el programa corre en un Worker cargado al vuelo (`WorkerLoader`), con `globalOutbound: null`, o sea sin `fetch` ni `connect`, y con tiempo máximo (60 s por defecto) y límite de CPU.
- Puente: el anfitrión pasa un `ToolDispatcher` (RPC de Workers) con `call(name, argsJson)`, que devuelve `{result}` o `{error}` en JSON. En el Worker, un `Proxy` convierte `codemode.herramienta(args)` en esa llamada.
- `ExecutionGate` corta las llamadas que siguen pendientes cuando el programa termina.
- `resolve.ts`, `filterTools`: **excluye las herramientas que necesitan aprobación**.
- Hay otro ejecutor para el navegador (`iframe-executor.ts`). Ninguno de los dos corre en Node local.
- Piezas puras que sí se pueden reutilizar:
  - `json-schema-types.ts`: `generateTypesFromJsonSchema` arma declaraciones TypeScript a partir de un JSON Schema y no depende de AI SDK ni de Zod.
  - `normalize.ts`: `normalizeCode` quita las cercas de markdown y envuelve el código en `async () => {...}` usando acorn.
  - `truncate.ts`: limita la salida a unos 6000 tokens.
  - `shared.ts`: el texto `DEFAULT_DESCRIPTION`.
  - `mcp.ts`: `codeMcpServer` (una herramienta `code` sobre un cliente MCP) y `openApiMcpServer` (`search` más `execute`).

**OpenCode codemode.** "Rather than trying to sandbox arbitrary JavaScript, CodeMode only runs the language features we implement" (README de `packages/codemode`). Es un intérprete propio (psychoscript) sin red, sin archivos y sin procesos, con `timeoutMs`, `maxToolCalls` y `maxOutputBytes` (`packages/codemode/src/codemode/codemode.ts`). Es seguro por diseño, pero depende de `effect` 4 y no acepta todo JavaScript: lo no implementado devuelve `UnsupportedSyntax`. Incorporarlo a Colmena sería sumar Effect como dependencia.

**goose.** Corre JavaScript con [Boa](https://boajs.dev/) dentro del proceso (`crates/goose/src/agents/platform_extensions/javascript.rs`). El programa define `async function run()` y llama `tools.call(name, args)`. Su texto de instrucciones (constante `INSTRUCTIONS` en `code_execution.rs`) es un buen modelo: descubrir, ver detalles, ejecutar, usar `Promise.all` y devolver solo lo necesario.

**smolagents.** `CodeAgent` escribe Python. `LocalPythonExecutor` es un intérprete por AST y su propio código dice "It is not a security sandbox" (`local_python_executor.py`, línea 1756). Los ejecutores remotos (`remote_executors.py`: E2B, Docker, Modal y Blaxel) *mandan el código de las herramientas* al aislamiento (`send_tools`) en vez de devolver las llamadas al anfitrión. Ese modelo no sirve para Colmena, donde las herramientas tienen que pasar por los permisos del anfitrión. La evidencia académica de que el código como acción mejora los resultados es el artículo CodeAct ([arXiv 2402.01030](https://arxiv.org/abs/2402.01030)); no repetí sus mediciones.

**UTCP code-mode** usa `isolated-vm` (`typescript-library/src/code_mode_utcp_client.ts`). isolated-vm es un complemento nativo de V8: complica el empaquetado de la extensión de VS Code para cada plataforma, y el aislamiento es solo de memoria de JavaScript, no del sistema operativo.

**Cómo encaja con Colmena.**
- Colmena ya arma el aislamiento con `buildSandboxLaunch(options, shellPath, shellArgs, env)` (`packages/core/src/common/sandbox.ts`, línea 755): bubblewrap en Linux y sandbox-exec en macOS (`seatbelt.ts`), sin red salvo que se pida y con secretos quitados del entorno.
- Propuesta: lanzar con esa función `node runner.js` en vez de bash, con `network: false` y la escritura cerrada salvo una carpeta temporal.
- Entre el anfitrión y el programa, JSON por líneas sobre stdin y stdout, que atraviesan el aislamiento sin abrir sockets (seatbelt solo permite sockets Unix dentro del proyecto). Mensajes: `{"t":"call","id":1,"name":"mcp__github__list_issues","args":{...}}` hacia el anfitrión, `{"t":"result","id":1,"ok":true,"value":...}` de vuelta y `{"t":"done","value":...,"logs":[...]}` al final.
- `runner.js` define `tools.call(name, args)` al estilo goose y un Proxy por espacio de nombres al estilo Cloudflare, ejecuta el código ya normalizado y aplica el tiempo máximo.
- El anfitrión atiende cada `call` con `ToolExecutor.executeToolCalls` (`packages/core/src/tools/executor.ts`) para que corran los permisos y los hooks `PreToolUse` y `PostToolUse` (`hooks.ts`). Para empezar, solo se permiten herramientas de lectura y las que se aprueban solas, como hace `filterTools`. Si una llamada necesita aprobación, falla con un mensaje claro.
- Sin aislamiento disponible (Windows o un Linux sin bwrap), code mode se apaga.

**Riesgos.**
- Que el Node visible dentro del aislamiento no sea el mismo con que corre Colmena: en la extensión de VS Code, `process.execPath` es Electron. No lo verifiqué.
- Ataques de agotamiento: un bucle infinito se corta matando el proceso (`killProcessTree` ya existe).
- Resultados grandes: recortar como `truncate.ts`.
- Code mode suma una herramienta más que el modelo debe aprender. Hay que medir si DeepSeek escribe bien estos programas antes de activarlo por defecto.

## 3. Diseño de la biblioteca de herramientas que no rompe la caché de DeepSeek

**Regla.** Todo lo que va antes del último mensaje del pedido anterior (la lista `tools`, el system prompt y los mensajes previos) queda igual byte por byte durante toda la sesión. Lo nuevo solo se *agrega al final*.

1. **Lista fija por sesión.** Al empezar la sesión, Colmena decide el modo: si las herramientas MCP más las de los conectores superan un umbral (por ejemplo, 15 herramientas o 8000 tokens de definiciones, que hay que calibrar), entra en modo biblioteca y lo congela. En ese modo `tools` tiene las herramientas propias de `getTools`, `tool_search`, `call_tool` y, si se quiere, unas pocas herramientas MCP "fijadas" por configuración. Nada se agrega ni se quita después; si un servidor se cae, `call_tool` responde con un error.
2. **`tool_search({ query, limit?, offset? })`.** Busca con BM25 sobre nombre, servidor, descripción y nombres de parámetros (portado de `rank` en OpenCode). Devuelve hasta 5 resultados, cada uno con el nombre exacto, la descripción, el esquema JSON completo y una firma corta. Ese resultado es un mensaje `tool` al final de la conversación: la definición queda en el contexto sin tocar el principio. Una consulta igual al nombre exacto devuelve solo esa herramienta, como hace OpenCode.
3. **`call_tool({ name, arguments })`.** Es un despachador genérico con `arguments` de tipo `object` libre. El ejecutor:
   - comprueba que `name` exista;
   - valida con `validateArguments` (`mcp-schema.ts`) y, si falla, devuelve el error más el esquema;
   - aplica permisos y hooks con el nombre real (`mcp__servidor__herramienta`), así que los matchers no cambian;
   - registra en la interfaz la llamada con el nombre real.

   Esto evita depender de que DeepSeek acepte llamadas a funciones que no están en `tools`, cosa que no verifiqué.
4. **Catálogo corto en el system prompt.** Una línea por servidor ("github: issues, PRs, repos; usa tool_search") que se escribe al empezar y no cambia. Si en medio de la sesión se conecta o desconecta un servidor, se agrega un mensaje al final ("Catálogo actualizado: ahora está disponible el servidor X") con el formato de diferencias de `instructions.update` de OpenCode. El system prompt no se reescribe. Colmena ya arma un catálogo parecido para las habilidades (`buildSkillCatalogPrompt` en `prompt.ts`).
5. **Compactación.** Al compactar se rompe la caché de todos modos. Es el momento de volver a escribir el catálogo completo y, si se quiere, de pasar a herramientas directas las más usadas en la sesión.
6. **Medición antes de decidir.** Con `prompt_cache_hit_tokens` y `prompt_cache_miss_tokens` se comparan tres variantes en el banco: (a) la actual, (b) herramientas descubiertas agregadas al final de `tools` y (c) este diseño. La variante (b) es la de LangGraph bigtool. Si DeepSeek pone `tools` antes del system prompt, (b) debería perder casi toda la caché en cada descubrimiento. Hay que confirmarlo midiendo, no suponerlo.

## 4. Pasos de implementación en orden, cada uno con su prueba

1. **Medir dónde rompe la caché la lista `tools`.** Un guion de banco que mande dos pedidos iguales a DeepSeek y después uno con una herramienta agregada al final de `tools`, y compare `prompt_cache_hit_tokens`. Prueba: un reporte con las tres cifras. Gasta poco saldo; estimar el costo y pedir permiso antes.
2. **Congelar las herramientas MCP por sesión** (corrige el problema de las líneas 749 a 783 de `session.ts` aunque no se active la biblioteca). Prueba unitaria: conectar un servidor MCP en medio de la sesión no cambia el JSON de `tools` del pedido siguiente, y sí agrega un mensaje de catálogo actualizado.
3. **Buscador BM25** en `packages/core/src/common/tool-search.ts`, portado de OpenCode con su aviso MIT en NOTICE. Pruebas unitarias: la consulta exacta por nombre devuelve solo esa herramienta, "users" prefiere `list_users` a `list_user_groups`, las palabras en español con tildes encuentran resultados y la paginación devuelve el resto.
4. **`tool_search` y `call_tool`** en `prompt.ts` y en el ejecutor. Pruebas: argumentos inválidos devuelven el error y el esquema; un hook `PreToolUse` con matcher `mcp__x__y` se dispara con `call_tool`; los permisos `deny` se respetan; un nombre inexistente da error sin ejecutar nada.
5. **Banco de la biblioteca.** Tareas con 3 o más servidores MCP: se compara la tasa de acierto, los tokens y los aciertos de caché contra el modo actual. Prueba: un reporte; solo se activa por defecto si no baja la tasa de acierto.
6. **Estado de tareas en el núcleo** (`common/task-plan.ts`): lector de `tasks.md` (formato cc-sdd, con la expresión regular de OpenSpec), grafo con `_Depends:_`, validación de ciclos y cálculo de oleadas por niveles topológicos. Pruebas unitarias: un ciclo da error con las tareas implicadas, `(P)` sin `_Depends:_` cae en la misma oleada que sus hermanas, `[~]` cuenta como no hecha.
7. **`CompleteTask` con verificación.** Un ciclo de verificación por tarea; se rechaza si quedan dependencias sin terminar o comprobaciones pendientes. Colmena reescribe las casillas. Pruebas: marcar una tarea sin correr las comprobaciones es rechazado; correrlas y que fallen también es rechazado; correrlas y que pasen la acepta; editar `[x]` a mano se revierte.
8. **Flujo requisitos, diseño y tareas** con aprobaciones en `spec.json` (formato cc-sdd) y `AskUserQuestion`. Prueba: no se puede generar `tasks.md` sin el diseño aprobado; un proyecto con `.kiro/specs/` existente se lee bien.
9. **Paralelo de solo lectura por oleada.** Exploración y revisión con los subagentes actuales, con `Promise.allSettled` al estilo GSD. Prueba: dos tareas `(P)` de revisión corren al mismo tiempo y una falla no cancela la otra.
10. **Trabajadores que escriben en worktrees.** El anfitrión crea el worktree, el aislamiento usa el worktree como raíz, el anfitrión fusiona al terminar y verifica después de fusionar. Pruebas: dos tareas que tocan archivos distintos se fusionan solas; dos que tocan el mismo archivo se detienen y piden ayuda; el trabajador no puede escribir en `.git/config` del repositorio principal.
11. **Code mode: ejecutor.** `runner.js` más el puente por stdin y stdout, lanzado con `buildSandboxLaunch`. Se adaptan `normalizeCode` y `generateTypesFromJsonSchema` de Cloudflare (MIT, al NOTICE). Pruebas: `fetch` falla dentro del programa; escribir en el proyecto falla; un bucle infinito se corta por tiempo; una llamada a una herramienta que necesita aprobación falla con un mensaje; 20 llamadas en `Promise.all` vuelven en orden por `id`.
12. **Code mode: herramienta `run_code` y banco.** Prueba: en tareas con muchas llamadas a conectores, comparar tokens y tasa de acierto contra el modo normal antes de ofrecerlo por defecto.

## 5. Qué quedó sin verificar

- En qué lugar del texto pone DeepSeek la lista `tools` y si agregar una herramienta al final de la lista conserva parte de la caché. Su documentación no lo dice (paso 1).
- Si DeepSeek acepta o rechaza una llamada a una función que no está en `tools`. El diseño lo evita con `call_tool`, pero no lo probé.
- Las mediciones del buscador de OpenCode ("~11k-tool catalog"): el repositorio de evaluaciones que cita no es público.
- Que Kiro arme un grafo de dependencias y corra tareas en oleadas: es cerrado y no pude leer su código.
- El Node disponible dentro del aislamiento cuando Colmena corre como extensión de VS Code (Electron).
- La calidad con que DeepSeek escribe programas de code mode: los números de Cloudflare, Anthropic y CodeAct son con otros modelos.
- LlamaIndex: no leí su código de recuperación de herramientas en detalle.
- La fecha de último push de GSD (31-05-2026) es la que da `gh api`. Puede no reflejar actividad en otras ramas.
- No ejecuté ninguna prueba de los proyectos estudiados: todo lo dicho sale de leer el código.

## Fuentes

- Código leído: [spec-kit](https://github.com/github/spec-kit), [OpenSpec](https://github.com/Fission-AI/OpenSpec), [cc-sdd](https://github.com/gotalab/cc-sdd), [BMAD-METHOD](https://github.com/bmad-code-org/BMAD-METHOD), [claude-task-master](https://github.com/eyaltoledano/claude-task-master), [get-shit-done](https://github.com/gsd-build/get-shit-done), [cloudflare/agents](https://github.com/cloudflare/agents/tree/main/packages/codemode), [opencode](https://github.com/anomalyco/opencode), [psychoscript](https://github.com/anomalyco/psychoscript), [goose](https://github.com/aaif-goose/goose), [langgraph-bigtool](https://github.com/langchain-ai/langgraph-bigtool), [smolagents](https://github.com/huggingface/smolagents), [UTCP code-mode](https://github.com/universal-tool-calling-protocol/code-mode).
- [OpenAI, tool search](https://developers.openai.com/api/docs/guides/tools-tool-search) y [prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching).
- [DeepSeek, caché de contexto](https://api-docs.deepseek.com/guides/kv_cache) y [precios](https://api-docs.deepseek.com/quick_start/pricing).
- [Cloudflare, Code Mode](https://blog.cloudflare.com/code-mode/).
- [Documentación de code mode de goose](https://github.com/aaif-goose/goose/blob/main/documentation/docs/mcp/code-mode-mcp.md).
- [CodeAct, arXiv 2402.01030](https://arxiv.org/abs/2402.01030).
