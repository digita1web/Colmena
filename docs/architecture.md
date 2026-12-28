# Arquitectura de Colmena: un entorno hecho a la medida de DeepSeek

Un agente de programación rinde lo que rinde el conjunto: el modelo y el entorno que lo pone a trabajar, con sus herramientas, su contexto y sus reglas. Cambiar el modelo ayuda, pero cambiar el entorno también.

Lo que busco con Colmena es que DeepSeek programe mejor dentro de Colmena que dentro de Claude Code, y que cueste menos. Para eso no alcanza con un entorno genérico. Hay que ajustarlo a los modelos de DeepSeek a medida que salen: la forma de las herramientas, el orden del contexto, las reglas de seguridad y la manera de recuperarse de un error tienen que encajar con cómo se comporta el modelo de verdad.

## Por qué se puede lograr

Armin Ronacher lo explica en ["Better Models: Worse Tools"](https://lucumr.pocoo.org/2026/7/4/better-models-worse-tools/): un modelo usa las herramientas con los hábitos que formó al entrenarse. Si lo entrenaron sobre todo con un entorno, se vuelve muy bueno con las herramientas de ese entorno y menos confiable con otras. Cuanto más capaz es, más fuertes son esos hábitos.

Claude Code está pensado para los modelos de Anthropic, y es lógico que DeepSeek no sea su prioridad. Colmena va por el otro lado: se ajusta a DeepSeek en vez de solo ser compatible con él.

## Ediciones a partir de fragmentos

La forma habitual de editar le pide al modelo una ruta y dos bloques de texto, el viejo y el nuevo. Falla más de lo que parece: el modelo edita una versión vieja del archivo, elige el bloque equivocado porque se repite, copia los números de línea, pierde la sangría o arma mal el JSON. A veces la llamada falla; otras veces el cambio parece correcto y no lo es.

En Colmena, la herramienta `read` guarda en la sesión el estado del archivo y devuelve un `snippet_id`, y `edit` exige ese identificador. Con eso, un archivo se lee antes de editarse, el fragmento tiene que ser de la sesión actual y el archivo no puede haber cambiado desde que se leyó. El reemplazo solo vale si toca el fragmento, y si hay más de una coincidencia Colmena devuelve las candidatas en vez de adivinar.

La validación es estricta, pero los errores de texto comunes se toleran cuando la intención está clara, para que el agente siga avanzando.

Las herramientas propias son pocas a propósito: `bash`, `read`, `write`, `edit`, `Agent`, `AskUserQuestion`, `UpdatePlan`, `WebSearch`, `ReadImage` y `LookupLibrary`. Las de los conectores no van en esa lista: el modelo las busca en una biblioteca con `ToolSearch` y las usa con `CallTool`. Con menos herramientas, el modelo duda menos y los permisos se pueden analizar.

## Un contexto pensado para la caché

DeepSeek cobra mucho menos la parte de un pedido que repite el comienzo del anterior. No está garantizado, pero premia los comienzos estables, y Colmena se arma alrededor de eso sin que tengas que hacer nada.

Lo que no cambia (las instrucciones del sistema, la documentación de las herramientas, las instrucciones del proyecto) va antes de lo que cambia. La lista de herramientas queda igual durante toda la conversación: medí que cambiarla hace que DeepSeek vuelva a cobrar la conversación entera, unas 30 veces más caro en una sesión larga. Por eso existe la biblioteca de herramientas. Por la misma razón Colmena no cambia de modelo en medio de una conversación: los subagentes que usan `deepseek-v4-pro` trabajan en una sesión aparte.

Los mensajes se guardan en JSONL y las llamadas a herramientas se emparejan con sus resultados antes de cada pedido, incluso cuando una se interrumpió, así el modelo siempre recibe una conversación bien formada.

## Conocimiento a pedido con skills

Meter todo en el contexto lo ensucia, lo encarece y le quita peso a las instrucciones. Pero muchas tareas necesitan conocimiento que se repite: cómo revisar código, las reglas de un dominio, los patrones de un framework. Las skills lo traen solo cuando hace falta.

Para elegirlas, Colmena le pasa al modelo los nombres y las descripciones de las candidatas y el modelo dice cuáles sirven. Una skill cargada no se carga dos veces, y una skill puede pedir que solo se use cuando la llamas tú. Las skills siguen el formato abierto de Agent Skills, así que sirven también en otras herramientas.

## Permisos según lo que hace cada acción

Programar tiene efectos reales: archivos que cambian, comandos que corren, pedidos a internet. Un agente que hace todo sin preguntar no es seguro, y uno que pregunta por todo es insoportable. Colmena clasifica cada acción según sus efectos.

Los permisos van por alcances concretos: leer, escribir y borrar dentro o fuera del proyecto, consultar y cambiar el historial de Git, salir a la red, usar conectores. El modelo declara qué efectos tiene cada comando de `bash`, y las herramientas de archivos se clasifican por la ruta. Lo de poco riesgo avanza rápido y lo de mucho riesgo se detiene a preguntar. Además, en Linux y macOS cada comando corre aislado del resto del equipo. Los detalles están en [permission.md](permission.md).

## Nada se da por terminado sin comprobarlo

Un modelo puede escribir código que parece bien y no funciona, y asegurar que terminó. Colmena no se queda con esa palabra. Al final de cada turno revisa las líneas cambiadas en busca de problemas de seguridad y calidad, exige que pasen las pruebas, el lint y los tipos del proyecto después del último cambio, pide una prueba si el código cambió sin ninguna, manda los cambios grandes a un revisor que no vio la conversación y, si una prueba sigue fallando, le pide la causa a un modelo más fuerte. Cada tarea deja un informe de lo que se comprobó. Todo eso está en [calidad.md](calidad.md).

## Mediciones

La ventaja no sale de un solo truco sino de muchas decisiones chicas. El equipo de Deep Code, el proyecto del que nace Colmena, publicó [deepcode-qrcode-benchmark](https://github.com/qorzj/deepcode-qrcode-benchmark): en un problema de Python real y difícil, Deep Code con DeepSeek y el modo `/plan` le ganó una y otra vez a Claude Code con DeepSeek. Las mediciones propias de Colmena están en la carpeta `bench/results/` del repositorio, y las de la caché en `docs/investigacion/trabajos-grandes.md`.
