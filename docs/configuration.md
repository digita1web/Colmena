# Configuración de Colmena

En VS Code, casi todo lo de esta página se cambia también desde los ajustes del panel (el engranaje): cada cambio se guarda al instante en tu configuración personal, cada ajuste dice cuál es el valor recomendado y qué activa, y las opciones que bajan la protección muestran una advertencia.

## Orden de prioridad

La configuración se aplica en este orden; cada capa reemplaza a las anteriores:

| Capa | De dónde sale | Qué es |
| ---- | ------------- | ------ |
| 1 | Valores por defecto | Los que trae Colmena |
| 2 | Configuración del usuario | Tu configuración global |
| 3 | Configuración del proyecto | La de un proyecto en particular |
| 4 | Variables de entorno | Las del sistema o de la sesión de terminal |

## El archivo `settings.json`

La configuración vive en un archivo `settings.json`, que puede estar en dos lugares:

| Archivo | Dónde está | Alcance |
| ------- | ---------- | ------- |
| Configuración del usuario | `~/.colmena/settings.json` | Todas tus sesiones de Colmena |
| Configuración del proyecto | `<raíz del proyecto>/.colmena/settings.json` | Solo cuando trabajas en ese proyecto. Reemplaza lo que diga la del usuario |

### Campos de `settings.json`

Estos son todos los campos de primer nivel, seguidos de los que van dentro de `env`:

| Campo | Tipo | Qué hace |
| ----- | ---- | -------- |
| `env` | objeto | Variables de entorno (ver la tabla siguiente) |
| `contextWindow` | número o texto | Tamaño de la ventana de contexto, en tokens o como `128K` o `1M` |
| `autoCompactWindow` | número o texto | Cuándo se compacta la conversación sola; por defecto al 80 % de la ventana, con un tope del 80 % de `256K` |
| `retainRatio` | número | Cuánta conversación reciente se conserva al compactar, como fracción de la ventana del modelo (por defecto `0.16`, el 16 %) |
| `retainTokens` | número | Lo mismo, en tokens; no se puede usar junto con `retainRatio` |
| `model` | texto | El modelo; gana sobre `env.MODEL` |
| `thinkingEnabled` | booleano | Si el modelo piensa antes de responder (encendido por defecto en los modelos DeepSeek V4) |
| `reasoningEffort` | texto | Cuánto piensa: `"low"`, `"high"` o `"max"` (por defecto `"max"`) |
| `experimental` | objeto | Funciones experimentales, como los resúmenes del razonamiento (ver más abajo) |
| `multimodal` | texto | Si el modelo recibe imágenes: `"default"`, `"on"` u `"off"` (por defecto `"default"`) |
| `filesApiEnabled` | booleano | Manda las imágenes por la Files API de DeepSeek (por defecto `false`) |
| `filesApiTimeoutMs` | número | Tiempo máximo por imagen en la Files API; por defecto `60000` ms, como mucho `600000` |
| `fileExpiresAfterSeconds` | número | Cuánto dura un archivo subido; por defecto `604800` segundos |
| `fileRefreshMarginSeconds` | número | Renueva los identificadores guardados cuando les queda menos que esto; por defecto `3600` segundos |
| `fileQuotaCleanupBatch` | número | Cuántos archivos viejos de Colmena se borran si se llena la cuota; por defecto `100` |
| `maxRequestFilesBytes` | número | Límite de bytes de imágenes por petición; por defecto `134217728` (128 MiB) |
| `debugLogEnabled` | booleano | Registro de depuración (por defecto `false`) |
| `telemetryEnabled` | booleano | Sin efecto: Colmena no envía reportes de uso. Se acepta para que los archivos viejos sigan siendo válidos |
| `notify` | texto | Ruta completa de un script que avisa cuando cambia el estado de una tarea (por ejemplo, un mensaje de Slack) |
| `hooks` | objeto | Comandos tuyos que corren solos antes o después de una herramienta, al mandar un mensaje o al terminar; los de un proyecto esperan tu confianza (ver [hooks.md](./hooks.md)) |
| `webSearchTool` | texto | Ruta completa de un script de búsqueda web propio |
| `deepseekSearchApiEnabled` | booleano | Usa la búsqueda web oficial de DeepSeek (por defecto `true`) |
| `mcpServers` | objeto | Los servidores MCP, locales (`command`) o remotos (`url` y `headers`), con `approval` para decidir cuándo preguntan; la clave es el nombre del servicio y el valor su configuración (ver [mcp.md](./mcp.md)) |
| `temperature` | número | Temperatura del modelo, de `0` a `2` |
| `permissions` | objeto | Política de permisos y carpetas de trabajo extra con `addWorkingDirs` (ver [permission.md](./permission.md)) |
| `enabledSkills` | objeto | Qué skills están activas, por nombre |
| `statusline` | objeto | Complementos de la barra de estado (ver [statusline.md](./statusline.md)) |
| `history` | objeto | Si se guarda el historial de lo que escribes y cuánto ocupa |
| `language` | texto | Idioma de la interfaz: `"es"` (por defecto) o `"en"`; también con `COLMENA_LANGUAGE` |
| `toolOutputPruning` | booleano | Quita las salidas viejas de las herramientas de las peticiones al modelo, sin gastar otra llamada (por defecto `true`) |
| `pricing` | objeto | Precios por modelo (USD por millón de tokens) que reemplazan los de DeepSeek que trae Colmena |
| `qualityGate` | objeto | Revisión estática y de seguridad de las líneas que cambió el agente, al final de cada turno (ver [calidad.md](./calidad.md)) |
| `verificationGate` | objeto | Exige que pasen las comprobaciones del proyecto después de que el agente edita código, y con `checkOnEdit` revisa los tipos de cada archivo TypeScript justo después de editarlo (ver [calidad.md](./calidad.md)) |
| `sandbox` | objeto | Aislamiento de los comandos del agente en Linux y macOS: `enabled` (por defecto `true`), `allowWrite` y `allowRead` para sumar carpetas o archivos, y `allowLocalhost` (macOS, por defecto `false`) para que los comandos sin red alcancen `localhost`; solo desde tu configuración personal (ver [permission.md](./permission.md#aislamiento-de-comandos)) |
| `privacy` | objeto | Modo privado: `enabled` (por defecto `false`) cambia tus datos personales por marcas antes de que un pedido salga de tu equipo, `terms` suma nombres a esconder y `proxy` (solo desde tu configuración personal) hace salir todo por un proxy SOCKS5 como Tor o uno HTTP, para esconder tu IP. Un proyecto puede encenderlo pero no apagarlo; también se enciende con `COLMENA_PRIVACY=1` (ver [privacidad.md](./privacidad.md#modo-privado)) |
| `qualityReport` | objeto | Guarda un informe de calidad al terminar cada tarea que cambió archivos (ver [calidad.md](./calidad.md)) |
| `subagents` | objeto | Subagentes para revisar, planear, depurar o explorar, de solo lectura, y para editar (`work`, desde la 0.9.8): `enabled`, `reviewModel`, `planModel`, `debugModel`, `exploreModel`, `autoReview` (`enabled`, `minFiles`, `minLines`) para revisar solos los cambios grandes, `autoDebug` para una comprobación que sigue fallando y `autoPlan` para pedir un plan antes de una tarea grande (apagado por defecto). Los subagentes personalizados no van aquí: son archivos en `.colmena/agents/` (ver [calidad.md](./calidad.md#subagentes-personalizados)) |

#### Campos de `env`

| Campo | Tipo | Qué hace |
| ----- | ---- | -------- |
| `MODEL` | texto | El modelo, por ejemplo `"deepseek-flash"` o `"deepseek-v4-pro"` |
| `BASE_URL` | texto | La dirección de la API, por ejemplo `"https://api.deepseek.com"` |
| `API_KEY` | texto | La clave de la API |
| `TEMPERATURE` | texto | Temperatura, de `"0"` a `"2"` |
| `THINKING_ENABLED` | texto | Enciende el modo de pensamiento |
| `REASONING_EFFORT` | texto | Cuánto piensa el modelo |
| `MULTIMODAL` | texto | Si el modelo recibe imágenes: `"default"`, `"on"` u `"off"` |
| `DEBUG_LOG_ENABLED` | texto | Registro de depuración |
| `TELEMETRY_ENABLED` | texto | Sin efecto (ver `telemetryEnabled`) |
| `<cualquier otra CLAVE>` | texto | Una variable de entorno propia |

#### Ventana de contexto

`contextWindow` y `autoCompactWindow` van en el primer nivel de `settings.json`. Un número tiene que ser un entero positivo y cuenta tokens exactos. Un texto lleva el sufijo `K` o `M`, en mayúscula o minúscula, con `1K = 1024` y `1M = 1024²`:

```json
{
  "contextWindow": "1M",
  "autoCompactWindow": "512K"
}
```

La ventana por defecto es de `256K` para la mayoría de los modelos, de `200K` para Claude y de `1M` para los DeepSeek V4. Si no indicas cuándo compactar, Colmena lo hace al 80 % de la ventana, pero nunca más allá del 80 % de `256K` (209.715 tokens). Con una ventana de `1M` se compacta entonces al mismo tamaño que con una de `256K`, porque un contexto muy largo encarece cada petición y el modelo razona peor sobre él. Si quieres compactar más tarde, pon `autoCompactWindow`. Los valores inválidos se ignoran, y un umbral más grande que la ventana se recorta al tamaño de la ventana.

#### Qué se conserva al compactar

`retainRatio` y `retainTokens` van en el primer nivel de `settings.json`, y en cada archivo se usa uno solo de los dos. Lo que diga el proyecto reemplaza lo que diga el usuario; si el proyecto no dice nada, vale lo del usuario. Si nadie lo indica, `retainRatio` es `0.16`. Hay una excepción: con una ventana de más de `256K` y sin `autoCompactWindow`, el valor por defecto es `retainTokens: 36700`, lo mismo que conserva una ventana de `256K`. Si no, el 16 % de una ventana de `1M` (unos 157K tokens) quedaría justo debajo del umbral y la conversación se compactaría cada pocos turnos.

`retainRatio` es un número mayor que 0 y hasta 1. Se calcula sobre la ventana menos la reserva para la respuesta, multiplicada por la fracción y redondeada hacia abajo. `retainTokens` es un entero mayor o igual que 0; con `0` no se conserva nada extra. No acepta textos como `"32K"`.

Lo que se conserva tiene que quedar por debajo del umbral de compactación. Si la configuración no lo cumple, Colmena da un error en lugar de achicarlo por su cuenta. Con un umbral bajo puede hacer falta indicar un valor menor:

```json
{
  "autoCompactWindow": "180K",
  "retainTokens": 32768
}
```

Esto vale para la compactación automática. Una llamada a una herramienta y su resultado nunca se separan, así que lo conservado puede pasarse un poco del límite. La compactación manual y la recuperación cuando se desborda el contexto no conservan nada extra.

#### `thinkingEnabled`: modo de pensamiento

Enciende (`true`) o apaga (`false`) el modo de pensamiento de DeepSeek.

- En `deepseek-flash`, `deepseek-v4-pro`, `deepseek-v4-flash` y `deepseek-v4-flash-vision-exp` viene encendido.
- En los demás modelos viene apagado.

#### `reasoningEffort`: cuánto piensa

Con el modo de pensamiento encendido, controla cuánto razona el modelo:

| Valor | Qué hace |
| ----- | -------- |
| `max` | El razonamiento más profundo (por defecto) |
| `high` | Razona bastante, con menos tokens |
| `low` | Razona menos y gasta menos tokens |

#### Otros modelos: Claude, GPT y Gemini con OpenRouter

Colmena está pensada para DeepSeek, pero habla el formato de OpenAI, así que puede trabajar con otros modelos. La forma más simple es [OpenRouter](https://openrouter.ai): con una sola clave llegas a Claude, GPT, Gemini, DeepSeek y muchos más, y cada subagente puede usar un modelo distinto.

La manera fácil de conectarse no necesita copiar ninguna clave. En VS Code, la pantalla de la clave deja elegir OpenRouter; con "Conectar con OpenRouter" se abre el navegador, inicias sesión, autorizas a Colmena y la clave llega sola. Después eliges el modelo en una lista con buscador. Para cambiar más adelante, abre los ajustes con el engranaje de la barra del panel y toca "Cambiar proveedor o clave", o usa el comando "Colmena: Configurar proveedor y modelo" (Ctrl+Shift+P), y el selector de modelo del panel muestra los modelos de OpenRouter. En la terminal, `colmena --openrouter` hace lo mismo y deja `anthropic/claude-sonnet-4.5`; `colmena --openrouter openai/gpt-5` elige otro. En la página de OpenRouter puedes ponerle a esa clave un límite de gasto y borrarla cuando quieras. La conexión usa PKCE y un código de verificación, como recomienda OpenRouter, y la clave se guarda solo en tu configuración personal, nunca en la de un proyecto.

También puedes crear la clave tú mismo en OpenRouter y ponerla en tu configuración personal:

```json
{
  "env": {
    "BASE_URL": "https://openrouter.ai/api/v1",
    "API_KEY": "sk-or-...",
    "MODEL": "anthropic/claude-sonnet-4.5"
  },
  "subagents": {
    "reviewModel": "openai/gpt-5",
    "exploreModel": "google/gemini-2.5-flash"
  }
}
```

Los nombres de los modelos llevan delante el de la empresa, como aparecen en [openrouter.ai/models](https://openrouter.ai/models). En el ejemplo, Claude hace el trabajo principal, GPT revisa los cambios y Gemini explora el código. Todos usan la misma clave; un subagente sin modelo propio usa el principal.

Colmena se adapta sola cuando `BASE_URL` es OpenRouter. El modo de pensamiento viene apagado en los modelos que no son de DeepSeek; si lo enciendes con `"thinkingEnabled": true`, Colmena se lo pide a OpenRouter con su propio parámetro y `reasoningEffort` sigue diciendo cuánto piensa. El razonamiento firmado de Claude y Gemini se guarda y se devuelve en cada paso, como esos modelos exigen cuando usan herramientas. `/consumo` muestra el costo que cobra OpenRouter por cada petición, sin necesidad de `pricing`.

Algunas cosas siguen siendo solo de DeepSeek: la búsqueda web de DeepSeek y su Files API para imágenes funcionan únicamente con `BASE_URL` en `https://api.deepseek.com`. Con otro modelo, `WebSearch` necesita un script propio en `webSearchTool`. Para mandarle imágenes a un modelo que las entiende, como Claude o Gemini, pon `"multimodal": "on"`. La ventana de contexto por defecto es de `200K` para Claude y de `256K` para los demás; si tu modelo tiene menos, indícalo en `contextWindow`.

También puedes apuntar `BASE_URL` directo a OpenAI (`https://api.openai.com/v1`) o a Gemini (`https://generativelanguage.googleapis.com/v1beta/openai/`), con la clave de cada uno. En ese caso Colmena no les manda los campos de DeepSeek, que esos servicios rechazan, y `reasoningEffort` se traduce a `low` o `high`. Esos servicios no informan el costo, así que `/consumo` lo calcula solo si pones sus precios en `pricing`.

Por ahora todos los subagentes comparten la dirección y la clave. Con OpenRouter eso no limita la elección de modelos; tener un proveedor distinto por subagente queda para una versión futura.

#### Modelos en tu equipo: Ollama y LM Studio

Con un modelo que corre en tu propio equipo, nada sale de él y no pagas por pedido. En la terminal, con Ollama o LM Studio abiertos, escribe:

```bash
colmena --local
```

Colmena los busca (Ollama en el puerto 11434, LM Studio en el 1234), elige un modelo que sepa usar herramientas, lo carga para ver con cuánto contexto trabaja y guarda la conexión en tu configuración personal. `colmena --local qwen2.5-coder:7b` elige uno en particular. En VS Code, lo mismo desde el engranaje, sección Modelo, "Buscar modelos locales". Queda así:

```json
{
  "env": { "BASE_URL": "http://127.0.0.1:11434/v1", "API_KEY": "local", "MODEL": "qwen2.5-coder:7b" },
  "thinkingEnabled": false,
  "contextWindow": 32768
}
```

Dos cosas deciden si un modelo local sirve como agente, y Colmena avisa de las dos:

- Que sepa usar herramientas. Sin ellas puede conversar, pero no leer, editar ni correr comandos.
- El contexto con el que está cargado. Las instrucciones y herramientas de Colmena ocupan unos 10.000 tokens, y Ollama carga los modelos con 4096 por defecto: cortaría el comienzo de cada pedido sin avisar. Dale al menos 16.384 con `OLLAMA_CONTEXT_LENGTH=32768 ollama serve` (o con `sudo systemctl edit ollama` y `Environment=OLLAMA_CONTEXT_LENGTH=32768` si corre como servicio). En LM Studio, al cargar el modelo, sube el "Context Length".

Los modelos de programación desde unos 7B (por ejemplo `qwen2.5-coder:7b`) funcionan como agente; los más chicos suelen responder vacío con instrucciones tan largas. Sin tarjeta de video, un modelo de 7B puede tardar varios minutos por respuesta. Los pedidos a tu equipo van directo, aunque tengas un proxy o el modo privado con Tor encendidos. `colmena --doctor` también prueba la conexión con el modelo local.

#### `experimental`: funciones experimentales

Con `/experimental`, elige **Resumen del razonamiento** y luego `on` u `off`.

También puedes editar `settings.json`. Así se encienden los resúmenes:

```json
{
  "experimental": {
    "reasoningSummary": "on",
    "reasoningSummaryModel": "deepseek-flash"
  }
}
```

| Campo | Tipo | Por defecto | Qué hace |
| ----- | ---- | ----------- | -------- |
| `reasoningSummary` | texto | `"off"` | Enciende o apaga los resúmenes con `"on"` u `"off"` |
| `reasoningSummaryModel` | texto | `"deepseek-flash"` | El modelo que escribe los resúmenes |

Cuando está encendido, si el modelo devuelve al menos 400 caracteres de razonamiento sin texto de respuesta y la sesión ya tiene título, una petición extra condensa el razonamiento en una o dos frases. La terminal muestra ese resumen cuando la respuesta viene vacía. El resumen solo se muestra; no vuelve al modelo como parte de la conversación.

Las peticiones de resumen siempre van sin modo de pensamiento, sea cual sea la configuración de la conversación. Si el resumen falla, tarda demasiado o llega vacío, la conversación sigue igual.

#### `multimodal`: imágenes

Indica si el modelo acepta imágenes:

| Valor | Qué hace |
| ----- | -------- |
| `default` | Lo decide según la lista de modelos conocidos (por defecto) |
| `on` | El modelo siempre recibe las imágenes directamente, como `image_url` |
| `off` | El modelo nunca recibe las imágenes |

Sirve cuando tu modelo no está en la lista o cuando lo que de verdad puede hacer no coincide con lo que Colmena supone.

#### Files API de DeepSeek

Cuando `BASE_URL` es `https://api.deepseek.com`, `filesApiEnabled` sube las imágenes a `https://api.deepseek.com/files` y en el chat manda solo su `file_id`. Con otras direcciones de API no se usa. Si falla una subida o la renovación de un identificador, falla la petición; al apagarlo, las imágenes vuelven a mandarse como antes.

```json
{
  "filesApiEnabled": true,
  "filesApiTimeoutMs": 60000,
  "fileExpiresAfterSeconds": 604800,
  "fileRefreshMarginSeconds": 3600,
  "fileQuotaCleanupBatch": 100,
  "maxRequestFilesBytes": 134217728
}
```

Cada archivo puede pesar hasta 64 MiB, y el tiempo de subida no puede pasar de los 10 minutos que permite DeepSeek. Los identificadores se guardan en `~/.colmena/files-api-cache.json`, sin la clave de la API. Si DeepSeek avisa que se llenó el espacio, Colmena borra solo los archivos más viejos que subió ella misma y vuelve a intentar una vez.

#### `notify`: avisos de estado

Indica la ruta completa de un script. Cuando una sesión termina, falla, espera que escribas algo o espera tu permiso, Colmena corre el script para avisarte, por ejemplo con un mensaje de Slack. Si la sesión sigue, vuelve a avisar cuando se detenga o termine otra vez.

El script recibe estas variables de entorno:

| Variable | Qué contiene |
|----------|--------------|
| `DURATION` | Segundos desde que empezó esta ejecución hasta que se detuvo o terminó; vuelve a cero cuando sigue |
| `STATUS` | El estado: `completed`, `failed`, `waiting_for_user` (espera que escribas) o `ask_permission` (espera tu permiso) |
| `FAIL_REASON` | El motivo del fallo (solo cuando falló) |
| `BODY` | El texto de la última respuesta del agente |
| `TITLE` | El título de la sesión (el mismo de la lista de sesiones) |
| `SESSION_ID` | El identificador de la sesión |

```json
{
  "notify": "/ruta/al/script-de-avisos.sh"
}
```

> Hay ejemplos completos (Slack, Telegram, Discord, la terminal y las notificaciones del sistema) en [notify.md](notify.md).

#### `webSearchTool`: búsqueda web propia

Si quieres tu propia lógica de búsqueda, pon en `webSearchTool` la ruta completa de un script ejecutable:

```json
{
  "webSearchTool": "/ruta/a/mi-script-de-busqueda.sh"
}
```

El script recibe la búsqueda como argumento y devuelve los resultados en JSON.

#### `deepseekSearchApiEnabled`: búsqueda web de DeepSeek

Colmena usa la [búsqueda web oficial de DeepSeek](https://api-docs.deepseek.com/guides/search) cuando `BASE_URL` es `https://api.deepseek.com`. Según la documentación oficial al 30 de octubre de 2026, se cobra por búsqueda y no por tokens ni por resultados: 0,75 USD cada 1.000 búsquedas exitosas.

`deepseekSearchApiEnabled` viene en `true`. Un script en `webSearchTool` tiene prioridad. Con la búsqueda de DeepSeek apagada o con otra dirección de API, y sin script, la búsqueda web avisa que no está configurada: lo que buscas no se manda a ningún otro lado.

#### `enabledSkills`: qué skills están activas

Decide qué skills se cargan. La clave es el nombre de la skill y el valor un booleano:

```json
{
  "enabledSkills": {
    "skill-writer": false,
    "code-review": true
  }
}
```

- Una skill que no aparece está activa.
- Con `false` se ocultan todas las skills con ese nombre, estén en el proyecto o en tu carpeta de usuario.
- Lo que diga el proyecto reemplaza lo del usuario, skill por skill. Si el proyecto no menciona una, vale lo del usuario.

#### `mcpServers`: servidores MCP

La configuración de los servidores MCP (Model Context Protocol). La clave es el nombre del servicio y el valor su configuración:

```json
{
  "mcpServers": {
    "<nombre del servicio>": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-github"],
      "env": {
        "GITHUB_PERSONAL_ACCESS_TOKEN": "ghp_xxxxxxxxxxxx"
      }
    }
  }
}
```

| Campo | Tipo | Obligatorio | Qué es |
| ----- | ---- | ----------- | ------ |
| `command` | texto | Para servidores locales | El programa o comando, por ejemplo `npx`, `node` o `python` |
| `args` | lista de textos | No | Los argumentos del comando |
| `env` | objeto | No | Variables de entorno para el proceso del servidor |
| `url` | texto | Para servidores remotos | La dirección de un servidor remoto, por ejemplo `https://mcp.example.com/mcp` |
| `headers` | objeto | No | Encabezados para un servidor remoto; los valores pueden usar `${VARIABLE}` |
| `approval` | texto | No | Cuándo pregunta: `"writes"` (por defecto), `"always"` o `"never"` |

> Cuando `command` es `npx`, Colmena agrega `-y` a los argumentos.

Cómo usar MCP en detalle: [mcp.md](mcp.md).

#### `debugLogEnabled`: registro de depuración

Con `true` se guarda un registro detallado (por defecto `false`), útil para investigar problemas con la API o con las herramientas.

#### `privacy`: modo privado

```json
{
  "privacy": {
    "enabled": true,
    "terms": ["Mi Empresa SAS", "Cliente Importante"]
  }
}
```

Con `enabled` en `true`, tus datos personales se cambian por marcas antes de cada pedido al modelo, y vuelven a ser los reales en tu equipo. En la terminal, `/privacidad` lo enciende o lo apaga; en VS Code, los ajustes del engranaje. Qué esconde y qué no está en [privacidad.md](./privacidad.md#modo-privado).

#### `telemetryEnabled`: sin reportes de uso

Colmena no envía reportes de uso. El campo se sigue aceptando para que los archivos viejos sean válidos, y no hace nada.

## Variables de entorno

Las variables de entorno son la forma habitual de configurar datos sensibles, como la clave de la API, o lo que cambia de un entorno a otro.

### Cuál gana

La regla es que gana lo más específico y lo más cercano. Las variables del sistema reemplazan a las de los archivos, y el objeto `env` de `settings.json` cuenta como uno de esos archivos.

De menor a mayor prioridad:

1. El `env` de primer nivel de `settings.json`: vale para toda la herramienta y los procesos que lanza. Una variable del sistema lo reemplaza si lleva el prefijo `COLMENA_` (el prefijo viejo `DEEPCODE_` sigue funcionando; si están los dos, gana `COLMENA_`).
2. El `env` de un servidor en `mcpServers`: vale solo para ese servidor. Se reemplaza desde fuera con el prefijo `MCP_`.
3. Las variables del sistema o de la terminal.

### Ejemplos

#### 1. La clave y la dirección de la API

De menor a mayor prioridad, con la clave como ejemplo:

1. Valor por defecto: `""`
2. Configuración del usuario: `{"env": {"API_KEY": "abc123"}}`
3. Configuración del proyecto: `{"env": {"API_KEY": "abc123"}}`
4. Variable del sistema: `COLMENA_API_KEY=abc123 colmena`

#### 2. El modelo, el modo de pensamiento y el esfuerzo

De menor a mayor prioridad, con `thinkingEnabled` como ejemplo:

1. Valor por defecto: `true`
2. Configuración del usuario: `{"env": {"THINKING_ENABLED": "true"}}`
3. Configuración del usuario: `{"thinkingEnabled": true}`
4. Configuración del proyecto: `{"env": {"THINKING_ENABLED": "true"}}`
5. Configuración del proyecto: `{"thinkingEnabled": true}`
6. Variable del sistema: `COLMENA_THINKING_ENABLED=true colmena`

#### 3. Variables para scripts externos como `notify` y `webSearchTool`

De menor a mayor prioridad, con el script de avisos como ejemplo:

1. Valor por defecto dentro del script: `os.environ.get('WEBHOOK', '...')`
2. Configuración del usuario: `{"env": {"WEBHOOK": "..."}}`
3. Configuración del proyecto: `{"env": {"WEBHOOK": "..."}}`
4. Variable del sistema: `COLMENA_WEBHOOK=... colmena`

#### 4. Variables para un servidor MCP

De menor a mayor prioridad, con un servidor MCP de GitHub como ejemplo:

1. Configuración del usuario: `{"mcpServers":{"github":{"env":{"GITHUB_PERSONAL_ACCESS_TOKEN":"..."}}}}`
2. Configuración del usuario: `{"env": {"MCP_GITHUB_PERSONAL_ACCESS_TOKEN": "..."}}`
3. Configuración del proyecto: `{"mcpServers":{"github":{"env":{"GITHUB_PERSONAL_ACCESS_TOKEN":"..."}}}}`
4. Configuración del proyecto: `{"env": {"MCP_GITHUB_PERSONAL_ACCESS_TOKEN": "..."}}`
5. Variable del sistema: `COLMENA_MCP_GITHUB_PERSONAL_ACCESS_TOKEN=... colmena`

## Historial y búsqueda

Con `Ctrl+R` buscas en lo que escribiste en esta sesión y en el historial guardado. Mientras escribes ves las coincidencias; `Ctrl+R` o `↑` busca más atrás y `Ctrl+S` o `↓` más adelante. `Enter` deja el resultado en el cuadro de texto para que lo edites, sin enviarlo. `Esc` o `Ctrl+C` cancela y recupera lo que tenías escrito. `/raw` cambia el modo de visualización.

El historial guarda solo lo que tú enviaste, sin resúmenes, sin lo que agregaron las herramientas y sin mensajes de otros. El de todas las sesiones vive en `~/.colmena/history.jsonl`. Se configura en `settings.json`:

```json
{
  "history": {
    "persistence": "saveAll",
    "maxBytes": 10485760
  }
}
```

- `persistence` viene en `"saveAll"`. Con `"none"` deja de guardar, pero no borra ni recorta lo que ya había, y eso se puede seguir buscando.
- `maxBytes` viene en `10485760` (10 MiB) y es un entero mayor o igual que 0. Con `0` no hay límite de tamaño.
- El tamaño se revisa después de cada entrada nueva. Si se pasa del límite, se borran las entradas más viejas hasta quedar en cerca del 80 % del límite. La más nueva siempre se conserva, aunque sola ocupe más que el límite.
- Lo que diga el proyecto reemplaza lo del usuario, campo por campo. Las sesiones viejas no se copian solas al historial global; al retomar una, lo que escribiste en ella se puede buscar.

## DeepCode Plus ya no se usa

DeepCode Plus era el servicio de pago del Deep Code original, de otra persona. Hasta la 0.9.6, con una clave suya, Colmena podía mandar a ese servicio la conversación con el modelo, las búsquedas web y las imágenes, y consultaba el estado de la suscripción antes de cada respuesta. Desde la 0.9.7 no se usa en ningún caso: ya no existen `colmena --plus`, la herramienta UnderstandImage ni las skills de generación de imágenes y video que dependían de él. Si te quedó una clave `PLUS_API_KEY` o el archivo `~/.deepcode-plus/settings.json`, Colmena la ignora y la sigue tratando como secreta, y `colmena --doctor` te avisa para que la borres.

## Diagnóstico

`colmena --doctor` revisa la configuración, el acceso a la API y la instalación. Con `colmena --doctor -s ./settings.json` revisa un archivo en particular.

El informe muestra dónde está cada archivo de configuración, si cargó bien, los valores que quedaron y de dónde salió cada uno. Las claves y los valores propios quedan ocultos. El diagnóstico no cambia la configuración ni instala actualizaciones.

Cada revisión termina en `PASS`, `WARN`, `FAIL` o `SKIP`. El código de salida es 1 si alguna falló y 0 si no; un aviso puede querer decir que una revisión no se pudo completar. Funciona sin terminal interactiva y no se puede combinar con `--json` ni con opciones de conversación.
