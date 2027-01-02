# Modelos en tu equipo

Fecha: 2 de enero de 2027. Para la 0.9.9.

Quiero que Colmena use un modelo que corre en el propio equipo, con Ollama o LM Studio, para que nada salga de él. Antes de escribirlo leí cómo lo hace Codex y probé con el Ollama de mi equipo.

## Lo que hace Codex

Codex tiene `--oss` (Apache-2.0; `codex-rs/utils/oss`, los crates `ollama` y `lmstudio` y `tui/src/oss_selection.rs`). Prueba los dos puertos conocidos, 11434 para Ollama y 1234 para LM Studio; si hay uno solo corriendo lo elige, y si hay dos pregunta. Con Ollama comprueba que responde en `/api/tags` (o `/v1/models`), lee los modelos de `/api/tags` y su versión de `/api/version`, exige una versión mínima para la API que usa y, si el modelo no está, lo descarga con `/api/pull` mostrando el avance. Con LM Studio descarga y carga el modelo con sus propias llamadas. El modelo por defecto es `gpt-oss:20b`. Cuando Ollama no responde, el error dice cómo arrancarlo.

Lo que Codex no revisa es el contexto con el que el servidor cargó el modelo.

## El problema del contexto

Medí las instrucciones y las herramientas que Colmena manda en cada pedido: unos 10.000 tokens. La documentación de Ollama dice que por defecto carga los modelos con 4096 tokens de contexto, que se cambian con `OLLAMA_CONTEXT_LENGTH`, y que la API compatible con OpenAI no deja elegirlo por pedido. Con el valor por defecto, Ollama cortaría el comienzo de cada pedido, herramientas incluidas, sin devolver un error.

La documentación de la API de Ollama no menciona el contexto en `/api/ps`, pero lo probé con Ollama 0.33.3: una vez cargado el modelo, `/api/ps` devuelve `context_length` con el valor real. `/api/show` da el máximo del modelo (`<arquitectura>.context_length` en `model_info`) y, en `capabilities`, si sabe usar herramientas. Un pedido a `/api/generate` con solo el modelo lo carga sin generar nada. LM Studio informa en `/api/v1/models` el contexto de cada modelo cargado (`loaded_instances[].config.context_length`), el máximo y el tipo; las versiones viejas solo tienen `/v1/models`.

## Lo que probé en mi equipo

Un i5-6200U sin tarjeta de video, con Ollama 0.33.3 y `qwen2.5:0.5b`. `colmena --local` encontró el servidor, cargó el modelo y leyó el contexto real (16.384, el que le puse). Con una herramienta y un mensaje corto, el modelo la llamó bien por la API compatible. Con las instrucciones completas de Colmena (unos 7.800 tokens, sin cortes según el registro de Ollama) respondió vacío después de casi cuatro minutos: un modelo de medio millón de parámetros no alcanza para ser agente. Colmena imprimía una línea en blanco como si hubiera terminado bien; eso se arregló.

Tres cosas más aparecieron al conectarlo: la variable `HTTP_PROXY` del equipo se llevaba los pedidos a `127.0.0.1`, el proxy del modo privado (Tor) también lo habría hecho, y Colmena trataba cualquier servidor desconocido como DeepSeek y le mandaba sus campos. Y una prueba encontró que `127.0.0.1.evil.com` pasaba por local si solo se miraba el comienzo del nombre.

## Diseño

- `colmena --local [modelo]` y el engranaje de VS Code buscan los dos servidores, prefieren el modelo ya cargado o uno que sepa usar herramientas, cargan el de Ollama para leer su contexto y guardan en la configuración del usuario la dirección, una clave de relleno, el modelo, `contextWindow` con el contexto real (así la compactación llega antes de que el servidor corte) y el pensamiento apagado.
- Avisan cuando el modelo no sabe usar herramientas, cuando su contexto es menor a 16.384 o cuando no se puede saber, con el arreglo exacto para cada servidor.
- No descargan modelos: eso lo hace el usuario con su herramienta, porque pesan varios gigabytes.
- Las direcciones del propio equipo (solo `localhost`, `::1` y una IP exacta `127.x`) van directo, sin proxy de entorno ni del modo privado, y no reciben los campos de DeepSeek. El diagnóstico las prueba igual.
