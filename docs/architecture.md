# Arquitectura de Colmena: un entorno hecho a la medida de DeepSeek

La calidad de un agente de programación no depende solo del modelo. Depende del sistema que forman el modelo y el entorno que lo hace trabajar: sus herramientas, su contexto y sus reglas.

La meta de Colmena es que, en tareas de programación, DeepSeek dentro de Colmena dé mejores resultados que DeepSeek dentro de Claude Code, y que cueste menos. El camino no es suponer que un entorno genérico saca lo mejor de cualquier modelo, sino ajustar el entorno a los modelos de DeepSeek a medida que salen, para que la forma de las herramientas, el orden del contexto, las reglas de seguridad y la manera de recuperarse de un error encajen con cómo se comporta el modelo de verdad.

## Por qué la meta es alcanzable

El artículo de Armin Ronacher ["Better Models: Worse Tools"](https://lucumr.pocoo.org/2026/7/4/better-models-worse-tools/) señala algo importante: la definición de una herramienta no es neutral. Un modelo no la trata como un contrato abstracto; la usa con los hábitos que formó durante su entrenamiento. Si un proveedor entrena su modelo sobre todo con un entorno en particular, el modelo se vuelve muy bueno con las herramientas de ese entorno y, a veces, poco confiable con herramientas de otra forma. Un modelo más capaz puede tener hábitos más fuertes, y eso lo vuelve más reacio a herramientas que no conoce.

Esa observación es la base del diseño de Colmena. Claude Code es un entorno cerrado, pensado para los modelos de Anthropic, y no tiene por qué tratar a DeepSeek como prioridad. Colmena elige otra cosa: ser parte del ecosistema de DeepSeek y ajustarse a él, no solo ser compatible.

## Diseño 1: ediciones a partir de fragmentos

Las herramientas de edición tradicionales piden al modelo una ruta y dos bloques grandes de texto, el viejo y el nuevo. Parece simple, pero en la práctica falla de muchas formas: el modelo edita una versión vieja del archivo, encuentra el bloque equivocado porque se repite, copia los números de línea, pierde la sangría, reemplaza de más o arma mal el JSON. El resultado es una llamada fallida o, peor, un cambio que parece correcto y no lo es.

Colmena lo resuelve con fragmentos (snippets). Además del contenido, la herramienta `read` guarda en la sesión el estado del archivo y devuelve un `snippet_id`. La herramienta `edit` exige ese `snippet_id`. Un fragmento lleva la ruta, el rango de líneas, una vista previa, la versión y el tipo de alcance.

Eso cambia las reglas de la edición: un archivo se lee antes de editarse; el fragmento tiene que existir en la sesión actual; el archivo no puede haber cambiado desde que se leyó; el reemplazo se busca en todo el archivo, pero solo valen las coincidencias que tocan el fragmento; si hay más de una coincidencia, devuelve las candidatas en lugar de adivinar; y un reemplazo masivo puede exigir que se declare cuántas veces aparece el texto.

Es una forma de reparar que entiende cómo se comporta el modelo, sin consentirlo. No le pide que sea perfecto bajo presión; le facilita expresar la operación correcta y le da al entorno información suficiente para detectar ambigüedades. Es estricto al validar, pero tolera los errores de texto comunes y recuperables, así el agente sigue avanzando cuando la intención está clara.

Las herramientas incluidas son pocas a propósito: `bash`, `read`, `write`, `edit`, `AskUserQuestion`, `UpdatePlan`, `WebSearch` y `Agent`, y las herramientas MCP se agregan según la configuración. Menos herramientas quiere decir menos incertidumbre, permisos que se pueden analizar y un lenguaje de acciones predecible para el modelo.

## Diseño 2: un contexto pensado para la caché

El segundo diseño usa la caché de contexto para bajar el costo. DeepSeek activa la caché por defecto: cuando una petición repite un prefijo que ya estaba en caché, ese tramo se cobra mucho más barato, y la respuesta informa cuántos tokens acertaron y cuántos no. No es una garantía, pero premia los prefijos estables.

Las sesiones de Colmena están armadas alrededor de eso, sin que tengas que hacer nada. Lo estable (las instrucciones del sistema, la documentación de las herramientas, el contexto y las instrucciones del proyecto) va antes que lo que cambia. Los mensajes se guardan en JSONL y se pueden volver a enviar igual. Las llamadas a herramientas y sus resultados se emparejan al armar cada petición, incluso cuando una llamada se interrumpió, así la conversación que recibe el modelo siempre está bien formada. Por eso Colmena tampoco cambia de modelo en medio de una conversación: los subagentes que usan `deepseek-v4-pro` trabajan en una sesión aparte y no rompen la caché de la conversación principal.

## Diseño 3: conocimiento a pedido con skills

Un agente no debería meter todo lo que sabe en el contexto. Eso lo ensucia, lo encarece y debilita la prioridad de las instrucciones. Pero muchas tareas sí necesitan conocimiento reutilizable: cómo revisar código, las reglas de un dominio, los patrones de un framework. Las skills cargan ese conocimiento justo cuando hace falta.

La elección automática también usa al modelo: Colmena le manda los nombres y descripciones de las skills candidatas y el modelo dice cuáles corresponden. Una skill ya cargada no se carga dos veces, y una skill puede pedir que no se use de forma implícita. Así la base se mantiene liviana y aun así se puede tener un comportamiento muy específico para cada tarea, y las skills se pueden llevar de una herramienta a otra.

En el fondo, una skill no es un complemento en el sentido clásico. Es contexto estructurado: deja que el entorno decida cuándo traer instrucciones, ejemplos, plantillas, scripts y archivos de referencia a la conversación. Para modelos que generalizan bien pero no perfecto, es la abstracción justa: un entorno limpio por defecto y el conocimiento preciso en el momento en que de verdad ayuda.

## Diseño 4: permisos según lo que hace cada acción

Programar implica efectos reales: leer y escribir archivos, correr comandos, salir a la red, usar herramientas externas. Un entorno que solo ofrece "todo automático" no es seguro, y uno que pregunta por todo es demasiado lento. Colmena clasifica cada acción según sus efectos.

Los permisos se definen por alcances concretos: leer, escribir y borrar dentro o fuera del proyecto, consultar y cambiar el historial de Git, salir a la red, usar MCP. La herramienta `bash` le pide al modelo que declare qué efectos tiene cada comando, y las herramientas de archivos se clasifican según la ruta.

Esto no es solo seguridad; es parte de la calidad del agente. Los permisos le dan al modelo un límite predecible: lo de poco riesgo avanza rápido y lo de mucho riesgo se detiene a pedir confirmación. Además, cada comando queda auditable: no es solo un texto que se ejecuta, sino un texto, los efectos que se declararon y la decisión que se tomó. Ver [permission.md](permission.md).

## Diseño 5: no dar nada por terminado sin comprobarlo

Un modelo puede escribir código que parece bien y no funciona, y decir con toda seguridad que terminó. Colmena no se fía de esa declaración. Al final de cada turno revisa las líneas cambiadas en busca de problemas de seguridad y de calidad, exige que pasen las pruebas, el lint y los tipos del propio proyecto después del último cambio, pide una prueba cuando el código cambió sin ninguna, manda los cambios grandes a un revisor independiente y le pide a un modelo más fuerte la causa de una prueba que sigue fallando. Cada tarea deja un informe con lo que se comprobó. Todo esto está en [calidad.md](calidad.md).

## Mediciones

La ventaja de Colmena no viene de un solo truco, sino de la suma de muchas decisiones. El proyecto [deepcode-qrcode-benchmark](https://github.com/qorzj/deepcode-qrcode-benchmark), hecho para Deep Code, del que viene Colmena, muestra que en un requisito de Python real y difícil, Deep Code con DeepSeek y el modo `/plan` supera de forma consistente a Claude Code con DeepSeek. Las mediciones propias de Colmena sobre sus revisiones de calidad están en la carpeta `bench/results/` del repositorio.
