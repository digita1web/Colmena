# Calidad del código en Colmena

Un agente de IA tiende a decir "listo" antes de tiempo: no corre las pruebas, deja una clave en el código o arregla algo que nadie pidió. Colmena intenta evitarlo con cuatro piezas que actúan al final de cada turno y con un informe que queda como evidencia. Todas vienen encendidas y cada una se puede apagar.

Nada de esto certifica el código. Las certificaciones como ISO 9001, ISO 27001 o SOC 2 las da un auditor externo a una organización, no una herramienta. Lo que hace Colmena es obligar al agente a revisar su trabajo y dejar constancia de lo que se comprobó.

## Revisión de calidad y seguridad (`qualityGate`)

Al terminar el turno, [aislop](https://github.com/scanaislop/aislop) revisa solo las líneas que cambió el agente y le devuelve los problemas para que los corrija, con un máximo de dos rondas. Se ejecuta con la telemetría apagada.

Los problemas de seguridad van primero en la lista: claves escritas en el código, `eval`, inyección SQL o XSS. Como la regla de aislop solo detecta claves asignadas a una variable con nombre sospechoso, Colmena busca además los formatos de claves reales (Stripe, AWS, GitHub, GitLab, Slack, Google, OpenAI, DeepSeek, Anthropic, llaves privadas y tokens Bearer) en las líneas nuevas. Esa búsqueda funciona aunque aislop no esté instalado, y el aviso nunca repite la clave. Si la revisión está encendida y aislop no está instalado, Colmena lo avisa una vez por sesión, con el comando para instalarlo, para que no tomes por revisado un cambio que no lo fue.

Al empezar cada pedido, Colmena guarda una copia de `package.json`. Si el agente agrega una dependencia con vulnerabilidades conocidas, aunque lo haga con `npm install`, tiene que actualizarla. Las dependencias vulnerables que el proyecto ya tenía no se le reclaman.

Colmena también busca inyección de shell, otra cosa que aislop cubre a medias: en nuestras pruebas detectaba `exec` con una plantilla, pero no `execSync("ls " + carpeta)` ni nada en Python. El detector propio marca un comando de terminal armado con texto variable en JavaScript y TypeScript (`exec`, `execSync`, `sh -c`, `shell: true`), Python (`os.system`, `os.popen`, `subprocess` con `shell=True`), Go (`sh -c`), PHP y Ruby, y le pide al agente pasar el programa y sus argumentos por separado, que es la forma segura. No marca las llamadas que ya lo hacen así, ni un comando constante, ni las expresiones regulares (`/patrón/.exec(texto)`). Lee una línea a la vez, así que un comando partido en varias líneas se le escapa.

Si un hallazgo choca con algo que pediste de forma explícita, como una URL o un valor, el agente respeta tu pedido y lo explica. Con la seguridad no: si hay una forma segura que da el mismo resultado, la usa y te dice por qué se apartó de lo pedido. Lo agregamos después de ver que, con la regla anterior, DeepSeek dejaba un `execSync` inseguro alegando que lo habías pedido así.

Lo que quede pendiente después de las rondas se te avisa, y el aviso dice si hay problemas de seguridad. Hay cosas que esta revisión no ve: problemas fuera de las líneas cambiadas y dependencias de otros gestores que no sean npm.

```json
{ "qualityGate": { "enabled": true, "maxRounds": 2, "timeoutMs": 60000 } }
```

El ejecutable de aislop (`command`) solo se puede fijar en tu configuración personal. Si un proyecto pudiera elegirlo, bastaría descargar un repositorio para que Colmena ejecutara cualquier programa.

## Verificación (`verificationGate`)

Si el agente editó código, no puede cerrar el turno hasta que las comprobaciones del proyecto hayan pasado después de su última edición. Colmena las detecta a partir de los scripts `typecheck`, `lint` y `test` de `package.json` (con npm, pnpm, yarn o bun), de pytest, ruff, `cargo test` y `go test`, y en proyectos compilados de Maven o Gradle (`mvn test`, `./gradlew test`, con el envoltorio del proyecto si existe), CMake con pruebas (`ctest`), un Makefile con objetivo `test` o `check`, y .NET (`dotnet test`). Para ver cuáles se exigirán en una carpeta, corre `colmena --doctor`.

Colmena no ejecuta las comprobaciones. Mira los comandos que corre el agente y su código de salida, así que los permisos de bash siguen aplicando igual que siempre. Una ejecución cuyo resultado se puede esconder, como `npm test | tail` o `npm test || true`, no cuenta; `npm test 2>&1` o `timeout 120 npm test` sí. Si el agente no corrió las comprobaciones o fallaron, lo manda de vuelta, y después de dos rondas te avisa de que el trabajo quedó sin verificar.

A veces una comprobación falla por algo que ya estaba roto y que no tiene que ver con el pedido. En ese caso el agente no debe arreglarlo: tiene que mostrar que su cambio no agrega fallos y decírtelo. Lo agregamos después de ver en una prueba real que, sin esa indicación, DeepSeek programaba una función que nadie había pedido para que `npm test` pasara.

Si el agente cambió código sin tocar ningún archivo de pruebas, Colmena le pide una sola vez una prueba que falle sin el cambio y pase con él, o una frase que explique por qué no hace falta (`requireTests`). Editar solo documentación no exige comprobaciones.

```json
{ "verificationGate": { "enabled": true, "maxRounds": 2, "requireTests": true } }
```

Si prefieres elegir tú las comprobaciones, usa `"commands": ["make check"]` en tu configuración personal. Tampoco se acepta en la de un proyecto: por defecto Colmena deja correr comandos sin preguntar, y esa lista le diría al agente qué ejecutar.

## Que el agente no invente

Un modelo recuerda las librerías como eran cuando lo entrenaron, y a veces ni eso: escribe una función que no existe, o que en tu versión cambió de nombre. Colmena le da dos ayudas para que eso no pase, o para que no dure.

La primera es una comprobación justo después de cada edición (`checkOnEdit`). Cuando el agente edita un archivo TypeScript, o uno JavaScript en un proyecto con `checkJs`, Colmena lo revisa con el comprobador de TypeScript y, si la edición introdujo errores de tipos, se los devuelve en el mismo paso, con la línea y el mensaje. Así el agente corrige un `parseDat` mal escrito antes de seguir construyendo encima, en lugar de enterarse al final cuando corre `npm run typecheck`. Los errores que ya estaban en el archivo no se cuentan. Solo funciona en proyectos con `tsconfig.json` o `jsconfig.json`, porque sin ellos no se sabe cómo compilar el código.

La segunda es una herramienta, `LookupLibrary`, con la que el agente consulta qué trae de verdad una librería instalada: la versión exacta, qué exporta, y la declaración y la documentación de una función o clase. Lee los paquetes de `node_modules` y los de Python en un entorno virtual del proyecto (`.venv`, `venv` o `env`). Si el agente pregunta por un nombre que no existe, la respuesta lo dice y sugiere los parecidos; si la librería no está instalada, le pide que no escriba código contra una API que solo recuerda.

Ninguna de las dos ejecuta nada del proyecto ni usa la red. Colmena trae su propio comprobador de TypeScript, que solo lee archivos, y lo corre en un hilo aparte para que la terminal y VS Code no se congelen. Si la primera comprobación de un proyecto grande tarda más de 15 segundos, esa edición sigue sin ella y las siguientes ya son rápidas. Para apagar la comprobación al editar:

```json
{ "verificationGate": { "checkOnEdit": false } }
```

## Cuando DeepSeek se equivoca

DeepSeek V4 tiene fallos conocidos en sesiones largas, reportados en otros agentes (ver `docs/investigacion/deepseek-agente.md`). Colmena los corrige sin que tengas que hacer nada:

- **Bucles.** A veces repite la misma herramienta sin avanzar, o el mismo texto. Colmena lo detecta como Gemini CLI: la misma llamada, o un ciclo de hasta cinco llamadas iguales, repetido cinco veces, o el mismo texto muchas veces seguidas. La primera vez le pide al modelo que cambie de enfoque; la segunda detiene la tarea y te avisa.
- **Llamadas escritas como texto.** A veces escribe una llamada a herramienta en su formato interno (DSML) en vez de hacerla. Colmena la reconoce y la ejecuta con los permisos, el aislamiento y los hooks de siempre. Si viene incompleta, no ejecuta nada y le pide que la repita.
- **Llamadas mal formadas.** Una llamada sin nombre o sin identificador no se vuelve a mandar a DeepSeek, que rechazaría todos los pedidos siguientes. El modelo se entera de que se ignoró, y si insiste tres veces en la misma tarea, la tarea se detiene.

## Revisor independiente y modelo para cada tarea (`subagents`)

El agente puede lanzar un subagente, que es una sesión nueva con el contexto limpio. Como no vio la conversación, no arrastra las ideas con las que el primer agente se convenció de que todo estaba bien.

En modo `review`, el subagente lee `git diff` y el código afectado, corre las comprobaciones del proyecto y responde con un veredicto (APPROVE o CHANGES REQUESTED) y un problema por línea, con archivo, línea, gravedad y un arreglo sugerido. Con DeepSeek usa `deepseek-v4-pro`. En modo `plan` lee el código que toca una tarea y responde, antes de que se escriba nada, con los pasos, cómo comprobar cada uno y los casos límite que una implementación apurada pasaría por alto; el agente lo pide antes de una tarea grande o cuyo camino no es obvio. En modo `debug` corre la comprobación que falla, sigue el error hasta la línea que lo causa y propone el arreglo más chico. Revisar, planear y depurar son los momentos en que un error cuesta más, así que con DeepSeek los tres usan `deepseek-v4-pro`, y el resto del trabajo sigue en el modelo principal, que puede ser `deepseek-flash`. En modo `explore` busca y lee código para responder una pregunta, con el modelo principal, sin llenar el contexto del agente. Para que la revisión gaste menos, el revisor recibe de entrada el `git diff` de los archivos cambiados, con los archivos nuevos completos, hasta unos 20.000 caracteres; un cambio más grande lo revisa leyendo los archivos. Cada subagente tiene un tope de 40 peticiones al modelo. Lo medimos el 24 de diciembre (`bench/results/2026-12-24-t13/ANALISIS.md`): cuando el pedido especifica los casos límite, DeepSeek acierta solo y la revisión es costo puro; cuando deja fuera algo que una persona esperaría, el agente a veces se equivoca, y un revisor con flash llegó a aprobar ese error. Por eso el revisor es `deepseek-v4-pro` y la revisión automática se limita a los cambios grandes.

Los subagentes de revisar, planear, depurar y explorar son de solo lectura, y eso no depende de lo que declare el modelo. Sus herramientas de edición están bloqueadas, y de la terminal solo puede usar comandos que Colmena reconoce como de lectura: `git status`, `diff`, `log` y `show`, `ls`, `cat`, `grep`, `find`, `sed -n` y las comprobaciones del proyecto, como `npm test`, `npm run <script>`, pytest, `cargo test`, `go test`, `mvn test`, `./gradlew test`, `dotnet test`, `ctest`, `make test`, `tsc` o `eslint`. En Maven, Gradle, .NET, CTest y make solo se aceptan sus objetivos de prueba y opciones que no apunten fuera del proyecto. Cualquier otro comando, una redirección a un archivo o un `$(...)` se rechaza antes de ejecutarse. Por si algo se escapa, por ejemplo un script de pruebas que escribe archivos, Colmena fotografía el proyecto antes de lanzar el subagente y, al terminar, deshace lo que haya cambiado y te avisa. La foto vive en un repositorio git aparte, dentro de la carpeta de Colmena, así que no toca el tuyo; respeta tu `.gitignore` y deja fuera carpetas generadas como `node_modules`, `dist` o `coverage`. Tampoco puede lanzar otros subagentes. Sus tokens se suman a `/consumo` y sus sesiones se guardan aparte, en `~/.colmena/projects/<proyecto>/subagents/`, para que no aparezcan en tu lista de sesiones.

El agente también puede lanzar subagentes en segundo plano, como en Claude Code: por ejemplo, pide la revisión de la parte que ya terminó y sigue con el resto, o manda a explorar dos cosas a la vez. Cada uno corre mientras el agente sigue trabajando, su respuesta llega como un mensaje, y el turno no termina hasta que todos respondieron. Pueden correr hasta cuatro a la vez, y los ves en la lista de actividad. Como trabajan al mismo tiempo que el agente edita, no se puede deshacer lo que cambien con la foto del proyecto: por eso corren dentro del aislamiento de comandos con todo el proyecto en solo lectura, y sin aislamiento disponible el subagente corre como siempre, esperando. Por lo mismo, un subagente en segundo plano no puede correr comprobaciones que escriban archivos dentro del proyecto; esas siguen en primer plano.

Cuando un cambio es grande, Colmena lanza la revisión por su cuenta, una vez por tarea y solo cuando las comprobaciones ya pasaron. Por defecto, grande quiere decir tres archivos de código u 80 líneas cambiadas; la documentación no cuenta. Si el revisor pide cambios, el agente recibe los hallazgos, corrige los que son reales y explica por qué deja de lado los demás. Si el agente ya había pedido una revisión después de su último cambio, Colmena no repite otra. Y si después de esa revisión el agente siguió editando, solo se revisa lo que cambió desde entonces, y nada si fueron solo pruebas o un cambio pequeño: en la medición del 29 de diciembre, una segunda revisión completa después de tocar dos pruebas tardó 11 minutos y duplicó el costo de la tarea. En cambios pequeños la revisión solo ocurre si el agente la pide, porque cuesta varias veces lo que cuesta la tarea: en una prueba real encontró dos errores que el agente no había visto, y la tarea salió unas ocho veces más cara.

La depuración también puede arrancar sola, en dos casos: cuando una comprobación falla tres veces seguidas dentro de un mismo turno, cada vez después de un intento de arreglo, y cuando la puerta de verificación ya devolvió al agente una vez y la comprobación sigue fallando. En los dos, Colmena le pide la causa a un subagente `debug` y le pasa el diagnóstico al agente antes de su siguiente paso. Un modelo atascado suele probar variaciones de la misma idea equivocada; una mirada nueva con un modelo más fuerte corta ese círculo. Pasa una vez por tarea, solo cuando la comprobación falló de verdad (no cuando el agente no la corrió) y queda anotado en el informe de calidad. Se apaga con `"autoDebug": false`. En la medición del 25 de diciembre (`bench/results/2026-12-25-debug/ANALISIS.md`) flash resolvió solo las dos tareas de depuración y la red no llegó a activarse; mientras no se activa, no cuesta nada.

Colmena también puede empezar una tarea grande con un plan, aunque viene apagado. Flash no pide un plan por su cuenta, ni en tareas difíciles, así que con `"autoPlan": true` Colmena lo pide por él: una consulta corta al modelo principal decide si el pedido nuevo lo necesita (una función que toca varios archivos, un módulo, una refactorización o varios requisitos a la vez, y no una pregunta o un arreglo de una línea). Si lo necesita, un subagente `plan` con `deepseek-v4-pro` lee el código y escribe el enfoque, los pasos con cómo comprobar cada uno y los casos límite. El agente recibe el plan antes de su primer paso, lo lleva como lista de tareas con `UpdatePlan`, y antes de cerrar Colmena le pide terminar los pasos que quedaron sin marcar. Lo dejamos apagado porque en la medición del 26 de diciembre (`bench/results/2026-12-26-plan/ANALISIS.md`) flash resolvió igual de bien las tareas difíciles con y sin plan, y con plan cada tarea costó un 60 % más. Sirve si en tu proyecto flash se equivoca en las tareas grandes. No corre en el modo plan, donde el plan lo escribe el propio agente, y queda anotado en el informe de calidad.

```json
{
  "subagents": {
    "enabled": true,
    "reviewModel": "deepseek-v4-pro",
    "exploreModel": "deepseek-flash",
    "planModel": "deepseek-v4-pro",
    "debugModel": "deepseek-v4-pro",
    "autoReview": { "enabled": true, "minFiles": 3, "minLines": 80 },
    "autoDebug": true,
    "autoPlan": false
  }
}
```

## Subagentes que editan (`work`)

Desde la 0.9.8, el agente puede darle a un subagente un cambio acotado para que lo haga él mismo: por ejemplo, tres archivos que no dependen entre sí, uno para cada subagente. El modo se llama `work` y se basa en cómo lo hacen Codex, OpenCode, Gemini CLI y Claude Code (la investigación está en `docs/investigacion/subagentes-que-editan.md`).

Un subagente `work` usa el mismo modelo que el agente principal, tus permisos, el aislamiento de comandos y tus hooks. Sus ediciones cuentan como del agente: la verificación exige que pasen las comprobaciones después de ellas, quedan en el informe de calidad y se deshacen con `/undo`. No te puede hacer preguntas, pero cuando necesita un permiso la pregunta te llega con su nombre adelante, por ejemplo «El subagente "work: agregar el archivo" pide permiso», y al aprobar sigue donde estaba; si niegas, solo se rechaza esa acción. Con el modo Preguntar de VS Code pregunta lo mismo que preguntaría el agente, y en el modo plan no se puede lanzar, porque ese modo no cambia archivos.

En segundo plano, cada subagente `work` trabaja en una copia del proyecto de su propiedad (un worktree de git), para no tocar los archivos que el agente principal está editando. La copia parte del proyecto tal como está, con lo que todavía no se commiteó, vive fuera del proyecto, en la carpeta del aislamiento, y no crea ramas en tu repositorio. Cuando el subagente termina, Colmena trae sus cambios archivo por archivo: si el proyecto cambió otras partes del mismo archivo mientras tanto, quedan los dos cambios; si cambió las mismas líneas, no aplica nada, te avisa y deja la copia para que la revises. Los archivos que hacen que una herramienta ejecute programas (`.git`, `.vscode`, `.envrc`, `.husky` y parecidos) nunca se traen de la copia. Para trabajar en segundo plano hace falta un repositorio de git con al menos un commit y el aislamiento de comandos; si no, o si el repositorio usa filtros de git como Git LFS, o si está activo el modo Preguntar, el subagente trabaja en primer plano.

Dos agentes nunca escriben el mismo archivo a la vez: cada edición toma un candado del archivo, como en OpenCode, y si mientras esperaba el archivo cambió, la edición pide volver a leerlo.

Los límites son los mismos que para los demás subagentes: un solo nivel (un subagente no lanza otros) y hasta cuatro en segundo plano. Si Colmena se cierra mientras un subagente trabaja en segundo plano, su copia queda en `~/.cache/colmena-sandbox`; el aviso dice cómo borrarla con `git worktree remove`.

Cuándo conviene: en la medición del 29 de diciembre (`bench/results/2026-12-29-work/ANALISIS.md`), dos tareas de tres archivos chicos salieron perfectas con y sin subagentes, pero sin ellos tardaron menos y costaron menos de la mitad (0,085 contra 0,154 dólares, y 0,109 contra 0,182). Cada subagente arranca leyendo el proyecto, y el código que escriben entre todos suele ser más largo, así que el cambio cuenta como grande y se activa la revisión automática con el modelo fuerte. Sirven para trabajos más grandes, donde cada parte lleva varios pasos, y cuando de verdad cada parte toca sus propios archivos.

## Subagentes personalizados

Además de los subagentes que trae Colmena (revisar, planear, depurar, explorar y editar), puedes definir los tuyos, cada uno con sus instrucciones y, si quieres, su modelo. Es un archivo Markdown con un encabezado, en el mismo formato que usa Claude Code:

```markdown
---
name: revisor-seguridad
description: Revisa un cambio buscando inyecciones, claves escritas en el código y opciones inseguras por defecto.
model: deepseek-v4-pro
---
Revisas código buscando problemas de seguridad. Empieza por git diff, lee lo que cambió
y lo que toca, y responde con una línea por hallazgo: archivo:línea, gravedad y arreglo.
```

Guárdalo en `.colmena/agents/` dentro del proyecto, o en `~/.colmena/agents/` para tenerlo en todos. Colmena también lee `.claude/agents/` y `~/.claude/agents/`, así que los agentes que ya escribiste para Claude Code funcionan tal cual. Si un agente del proyecto y uno tuyo se llaman igual, gana el del proyecto.

El agente principal ve el nombre y la descripción de cada uno y lo usa cuando la descripción encaja con la tarea; también puedes pedírselo por su nombre. Corre como los demás subagentes: sin ver la conversación, en solo lectura (aunque el archivo traiga un campo `tools`), en primer plano o en segundo plano. Para que edite como un subagente `work`, agrega `mode: work` a su encabezado; en un agente del proyecto eso vale solo cuando confías en el proyecto. `model` es opcional; sin él, o con `inherit`, usa el modelo de exploración. El modelo de un agente del proyecto solo se aplica cuando confías en el proyecto, igual que el modelo de su configuración, para que un repositorio ajeno no elija un modelo caro con tu cuenta.

## Informe de calidad (`qualityReport`)

Al terminar cada tarea que cambió archivos, Colmena guarda un informe en Markdown, para leer, y en JSON, para herramientas. Cuenta lo que se pidió, qué archivos cambiaron, cada comprobación del proyecto con su comando, cuántas veces corrió y su último resultado, lo que la revisión de calidad devolvió y lo que quedó pendiente, si el cambio trae pruebas, si hubo revisión independiente y qué dijo, y la respuesta final del agente. Arriba va el veredicto, verificado o sin verificar, con los motivos.

El informe incluye una tabla según ISO/IEC 25010:2023. Solo se evalúan las características que Colmena puede medir, que son adecuación funcional, seguridad y mantenibilidad. Las demás aparecen como "No evaluado" y nunca como cumplidas.

Por defecto el informe queda en `~/.colmena/projects/<proyecto>/reports/`. Para guardarlo dentro del proyecto, indica una carpeta relativa a él:

```json
{ "qualityReport": { "enabled": true, "dir": "docs/calidad" } }
```

Si en el pedido o en la respuesta aparece una clave, se guarda enmascarada. Con `colmena -x`, la ruta del informe y los avisos de trabajo sin verificar salen por stderr, y el código de salida no cambia.

## Skills incluidas

Colmena trae `verification-before-completion`, `systematic-debugging` y `requesting-code-review`, de [obra/superpowers](https://github.com/obra/superpowers), y `research-first`, `running-spikes`, `pushback`, `writing-tests` y `simplifying-a-codebase`, de [mtschoen/skills-working-method](https://github.com/mtschoen/skills-working-method). Todas son MIT y conservan su licencia en su carpeta.

## Medir el efecto

En `bench/` hay tareas de prueba con pruebas ocultas que el agente nunca ve. Sirven para comparar Colmena con estas piezas encendidas y apagadas:

```bash
node bench/validate.mjs     # comprueba que las pruebas ocultas sean justas
node bench/run.mjs --reps 3 --work /tmp/colmena-bench
node bench/summary.mjs
```

La primera medición, del 23 de diciembre de 2026, está en `bench/results/2026-12-23/ANALISIS.md`.
