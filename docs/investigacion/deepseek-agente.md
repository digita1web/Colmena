# Investigación: DeepSeek V4 como modelo de un agente

Fecha: 28 de diciembre de 2026. Para la 0.9.7.

Qué reportan los proyectos que usan DeepSeek V4 en agentes de código, cómo lo resolvieron y qué hace Colmena hoy.

## Fuentes

- **Reportes de usuarios:** [qwen-code #4695](https://github.com/QwenLM/qwen-code/issues/4695) (bucles), [Hermes Agent #15453](https://github.com/NousResearch/hermes-agent/issues/15453) y [OpenHanako #2549](https://github.com/liliMozi/openhanako/issues/2549) (llamadas escritas como texto), [Zoo Code #547](https://github.com/Zoo-Code-Org/Zoo-Code/issues/547) (formatos), [OpenClaw #72044](https://github.com/openclaw/openclaw/issues/72044) (razonamiento entre turnos), [llm-manager #134](https://github.com/SorraTheOrc/llm-manager/issues/134) (respuestas con solo herramientas tomadas por vacías).
- **Código:**
  - Gemini CLI, `packages/core/src/services/loopDetectionService.ts` y `packages/core/src/core/client.ts`;
  - OpenCode (`anomalyco/opencode`), el permiso `doom_loop`;
  - vLLM, `tests/tool_parsers/test_deepseekv4_tool_parser.py`.
- **Documentación de DeepSeek:** [modo de pensamiento](https://api-docs.deepseek.com/guides/thinking_mode), [llamadas a herramientas](https://api-docs.deepseek.com/guides/tool_calls) y [caché de contexto](https://api-docs.deepseek.com/guides/kv_cache).

## 1. Bucles de herramientas

**El problema.** Con contexto largo, DeepSeek V4 Pro y Flash pueden repetir la misma herramienta sin avanzar. En qwen-code repitió `git status --short` 50 veces seguidas durante 10 minutos y consumió 8,9 millones de tokens de entrada. Para reproducirlo hicieron falta tres cosas juntas: unos 100 mil tokens de contexto o más, unas 20 repeticiones previas del mismo patrón en el historial y temperatura 0,3. Otro usuario vio lo mismo con Flash. `frequency_penalty` frenaba las repeticiones exactas, pero el bucle volvía con pequeños cambios de palabras.

**Cómo lo resuelve Gemini CLI.** Tiene tres detectores:

- **Llamadas repetidas.** Cada llamada se resume en una huella del nombre más los argumentos. Hay bucle si las últimas llamadas forman un ciclo de 1 a 5 llamadas repetido 5 veces. Así también se detecta "editar, compilar, editar, compilar" con los mismos datos.
- **Texto repetido.** Mientras el modelo escribe, compara trozos de 50 caracteres; 10 trozos iguales muy cerca uno de otro son un bucle. Se apaga dentro de bloques de código, tablas, listas y títulos, que se repiten por naturaleza.
- **Revisión por un modelo.** Desde la ronda 30 de una misma tarea, cada 5 a 15 rondas, otro modelo lee las últimas 20 y decide si hay avance. Solo cuenta como bucle con 90 % de certeza, y lo confirma un segundo modelo. Sus instrucciones distinguen lo que parece repetición pero es trabajo: la misma herramienta sobre archivos distintos, ediciones del mismo archivo en lugares distintos, volver a compilar después de un cambio, o reintentar con otros datos.

La primera vez que detecta un bucle, Gemini le manda al modelo un aviso: que se detenga, revise lo que hizo y cambie de enfoque. La segunda vez corta la tarea y le pregunta al usuario si quiere apagar la detección en esa sesión.

**Cómo lo resuelve OpenCode.** Si la misma herramienta se llama 3 veces seguidas con los mismos datos, pide permiso al usuario (el permiso `doom_loop`, que por defecto pregunta).

**Colmena hoy.** No tiene ningún detector. El tope de rondas por tarea es de 80 000 (`maxIterations` en `session.ts`), que en la práctica no frena nada.

**Plan.** Se hacen los dos detectores de Gemini que no usan otro modelo:

- **Llamadas repetidas.** Ciclos de 1 a 5 llamadas repetidos 5 veces. En la huella entran el nombre y los argumentos con las claves ordenadas, para que el orden de los campos no esconda una repetición.
- **Texto repetido.** Con las mismas excepciones de Gemini para código, tablas, listas y títulos.

La reacción es la de Gemini en dos pasos: primero un aviso al modelo, y si vuelve a pasar, cortar la tarea y avisar al usuario. (Hecho en la 0.9.7: `common/loop-detection.ts` y `checkForLoop` en `session.ts`.) Sobre el tope de rondas por tarea: Gemini CLI usa 100 turnos (`MAX_TURNS` en `client.ts`). Colmena tiene 80 000, y al llegar ya pregunta al usuario si quiere seguir. No se cambió en la 0.9.7. Una tarea larga de verdad puede pasar de 100 pedidos, y el banco, cuyo ejercicio más largo hizo 42, no sirve para elegir un número. Con el detector conectado, el tope es solo un respaldo. Queda pendiente decidirlo con datos de sesiones reales. La revisión por un modelo queda para después: cuesta llamadas y hay que medirla en el banco.

## 2. Llamadas escritas como texto

**El problema.** DeepSeek V4 escribe las llamadas a herramientas en un formato propio, DSML, y el servidor las convierte en llamadas normales. Cuando la conversión falla, el agente recibe el texto en vez de la llamada y la tarea se corta. Pasa en servidores propios sin el lector de DeepSeek (Hermes), en intermediarios (NVIDIA NIM), dentro del razonamiento (OpenHanako) y, según vLLM, también con contexto largo.

**El formato,** según las pruebas de vLLM:

```
<｜DSML｜tool_calls>
<｜DSML｜invoke name="bash">
<｜DSML｜parameter name="command" string="true">ls -la > lista.txt</｜DSML｜parameter>
</｜DSML｜invoke>
</｜DSML｜tool_calls>
```

`string="true"` significa que el valor es texto tal cual; si no, es JSON. Los casos borde que vLLM prueba:

- con contexto largo, el modelo omite la marca de apertura `<｜DSML｜tool_calls>` y escribe solo el `invoke` (vLLM #48931), así que el lector se guía por `invoke`;
- la versión 3.2 usaba `function_calls` en vez de `tool_calls`;
- un valor puede contener `>`, como una redirección, y eso no debe cortar el parámetro;
- las marcas DSML nunca deben quedar dentro de los argumentos ni en el texto que ve el usuario.

**Colmena hoy.** No reconoce DSML. Si llega como texto, el usuario lo ve tal cual y la tarea termina.

**Plan.** Cuando una respuesta sin llamadas trae DSML en el texto o en el razonamiento, Colmena lo convierte en llamadas normales. Las llamadas convertidas pasan por los mismos permisos, el aislamiento y los hooks que cualquier otra. Los casos de vLLM se vuelven pruebas. Si la llamada viene incompleta o nombra una herramienta que no existe, no se ejecuta nada: se le pide al modelo que la repita.

## 3. Formatos que rompen tareas

Zoo Code reporta cinco defectos. Lo que vale para Colmena:

- **Modo estricto** (parámetros opcionales vueltos obligatorios, palabras de esquema rechazadas). Solo pasa con `strict: true`, que DeepSeek ofrece en beta y exige que todo parámetro sea obligatorio y no admite `minLength`, `maxLength`, `minItems` ni `maxItems`. Colmena no usa el modo estricto, así que no aplica.
- **Razonamiento perdido entre turnos.** Con herramientas, DeepSeek exige recibir de vuelta el `reasoning_content` de todos los turnos anteriores, o responde con un error 400. Colmena ya lo devuelve; falta una prueba que lo garantice en una conversación larga, después de un resumen y al cambiar de modelo.
- **Orden de los resultados en paralelo.** La API exige un mensaje `tool` por cada llamada, justo después de la respuesta del modelo. Colmena ejecuta las llamadas una por una y en orden, así que el orden está bien. Pero las llamadas que no se pueden leer se descartan antes de ejecutar (`parseToolCallForPermissions` en `session.ts`). Hay que comprobar que igual reciban un resultado de error; si no, la API respondería con un error 400.
- **Respuestas con solo herramientas tomadas por vacías** (llm-manager #134). Cuando el modelo solo llama herramientas, el texto viene vacío o nulo. Hay que comprobar que Colmena no lo trate como una respuesta vacía.

**Resultado (0.9.7).** Pruebas en `tests/deepseek-format.test.ts`, contra un cliente falso que registra el pedido real:

- **Llamadas mal formadas: había un fallo real.** Colmena reenviaba las llamadas sin nombre o sin id, y las que no eran un objeto, y DeepSeek rechaza un pedido así con un error 400. Como quedaban en el historial, la conversación se rompía de ahí en adelante. Ahora el convertidor solo reenvía llamadas con id y nombre, y con argumentos JSON (`replayableToolCalls` en `openai-message-converter.ts`). El modelo recibe un aviso de que se ignoraron, y a la tercera vez en un mismo turno la tarea se detiene.
- **Respuestas con solo herramientas:** funcionaban bien; quedó una prueba que lo garantiza.
- **`reasoning_content`:** funcionaba bien. En modo de pensamiento cada mensaje del asistente lo lleva, vacío si no hubo razonamiento; quedó una prueba con 12 turnos.

## 4. Caché y contexto largo (para la 0.9.8)

- **Caché.** DeepSeek guarda en caché el comienzo de cada pedido; solo cuenta si un pedido nuevo repite exactamente un tramo ya guardado. En los precios que usa Colmena, un token de caché cuesta 50 veces menos que uno nuevo (0,006 contra 0,3 en Flash). Resumir la conversación reescribe su comienzo y rompe la caché.

  Medido el 28 de diciembre sobre los 127 ejercicios guardados en `bench/results/`, sin gastar saldo: Colmena aprovecha la caché en el 91,4 % de los tokens de entrada (mediana 90,5 %, el peor 76,0 %, en T5). Ya es alto, así que queda poco por ganar. Lo que falta medir es una sesión larga con resumen, que el banco no tiene. El ejercicio más largo hizo 42 pedidos y ninguno cayó en un bucle, lo que concuerda con los reportes: los bucles aparecen pasados los 100 mil tokens y con mucha repetición previa.

- **Contexto largo.** Según el informe técnico de DeepSeek V4, Flash rinde peor que Pro con mucho contexto (44,7 contra 51,5 en LongBench-V2). Medirlo en el banco antes de cambiar nada.
