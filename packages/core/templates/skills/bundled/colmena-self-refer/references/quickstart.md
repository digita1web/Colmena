# Inicio rápido

Colmena es un agente de programación con IA para los modelos de DeepSeek. Trabaja en la terminal y en VS Code, lee tu proyecto, edita archivos y corre comandos, y no da por terminado un cambio hasta que pasan las pruebas, el lint y los tipos del proyecto. Se puede ampliar con skills y con servidores MCP.

## Lo que necesitas

- Node.js 22 o más reciente.
- Una clave de la API de DeepSeek, que se crea en https://platform.deepseek.com/api_keys.

## Instalar

Se instala desde npm:

```bash
npm install -g @digita1web/colmena
```

Si prefieres compilarlo desde el código:

```bash
git clone https://github.com/digita1web/Colmena.git
cd Colmena && npm ci && npm run generate && npm run build
cd packages/cli && npm link
```

Para comprobar que quedó instalado:

```bash
colmena --version
```

En VS Code, el engranaje de la barra del panel abre los ajustes: modelo, permisos, calidad, aislamiento, conectores y más, con el valor recomendado de cada uno.

La extensión de VS Code está en el [Marketplace](https://marketplace.visualstudio.com/items?itemName=digita1web.colmena): en VS Code abre Extensiones y busca "Colmena". En Cursor, VSCodium y otros editores compatibles se instala desde [Open VSX](https://open-vsx.org/extension/digita1web/colmena). Usa la misma configuración que el comando.

## Configurar DeepSeek

Crea el archivo `~/.colmena/settings.json` con tu clave:

```json
{
  "env": {
    "MODEL": "deepseek-flash",
    "BASE_URL": "https://api.deepseek.com",
    "API_KEY": "sk-..."
  },
  "thinkingEnabled": true,
  "reasoningEffort": "high"
}
```

Cambia `sk-...` por tu clave. `deepseek-flash` es rápido y barato, y sirve para el trabajo de todos los días. Colmena usa `deepseek-v4-pro` por su cuenta en los momentos en que un error cuesta más: para revisar los cambios grandes, para planear una tarea grande y para encontrar la causa de una prueba que sigue fallando. Si quieres usar pro para todo, pon `"MODEL": "deepseek-v4-pro"`.

Los campos principales:

| Campo | Qué es |
| ----- | ------ |
| `env.MODEL` | El modelo principal, por ejemplo `deepseek-flash` o `deepseek-v4-pro` |
| `env.BASE_URL` | La dirección de la API, por defecto `https://api.deepseek.com` |
| `env.API_KEY` | Tu clave de DeepSeek |
| `thinkingEnabled` | Si el modelo piensa antes de responder |
| `reasoningEffort` | Cuánto piensa: `"low"`, `"high"` o `"max"` |

¿Quieres usar Claude, GPT o Gemini? Colmena también trabaja con [OpenRouter](https://openrouter.ai), que da acceso a muchos modelos con una sola clave. En VS Code, elige OpenRouter en la pantalla de la clave (o con el comando "Colmena: Configurar proveedor y modelo") y toca "Conectar con OpenRouter": se abre el navegador, inicias sesión y la clave llega sola. En la terminal, escribe `colmena --openrouter`. El detalle está en [configuration.md](configuration.md#otros-modelos-claude-gpt-y-gemini-con-openrouter).

¿Prefieres que nada salga de tu equipo? Con Ollama o LM Studio abiertos, escribe `colmena --local`, o en VS Code usa el engranaje, sección Modelo, "Buscar modelos locales". Colmena avisa si el modelo no sabe usar herramientas o si su contexto es muy chico. Detalles en [configuration.md](configuration.md#modelos-en-tu-equipo-ollama-y-lm-studio).

Un proyecto puede tener su propio `.colmena/settings.json` para cambiar el modelo, los permisos o los servidores MCP solo en ese proyecto. Todas las opciones están en [configuration.md](configuration.md).

## Empezar

Entra a la carpeta de tu proyecto y escribe:

```bash
cd ruta/a/tu/proyecto
colmena
```

Colmena abre su interfaz en la terminal. Escribe lo que necesitas y pulsa `Enter`.

Para arrancar con un pedido ya escrito:

```bash
colmena -p "Resume este proyecto"
```

Para usar otro modelo o que piense más solo esta vez, sin cambiar tu configuración, agrega `--model` (o `-m`) y `--effort` (`off`, `low`, `high` o `max`). Sirve también con `-x`, que corre un pedido sin abrir la interfaz:

```bash
colmena -x -p "Revisa este cambio" -m deepseek-v4-pro --effort max
```

## Primeros pedidos

Empieza con algo que solo lea el proyecto:

```text
Resume este repositorio y explica cómo se corre.
```

```text
Encuentra los puntos de entrada y explica cómo viaja una petición.
```

Después prueba una tarea de código:

```text
Agrega una prueba para la validación del inicio de sesión.
```

```text
Corre las pruebas y arregla las que fallan.
```

También puedes pedir un plan antes de que toque nada:

```text
Antes de editar archivos, propón un plan para agregar paginación a la lista de usuarios.
```

## Controles básicos

| Acción | Tecla |
| ------ | ----- |
| Enviar | `Enter` |
| Nueva línea | `Shift+Enter` o `Ctrl+J` |
| Interrumpir la respuesta | `Esc` |
| Pegar una imagen | `Ctrl+V` (macOS y Linux) o `Alt+V` (Windows) |
| Salir | `Ctrl+D` dos veces, o `/exit` |

## Comandos

Escribe `/` en el cuadro de texto para abrir el menú de comandos.

| Comando | Qué hace |
| ------- | -------- |
| `/new` | Empieza una conversación nueva |
| `/resume` | Elige una conversación anterior para seguirla |
| `/fork` | Crea una copia de la conversación actual para probar otro camino |
| `/continue` | Sigue la conversación actual o la última |
| `/plan` | Activa o desactiva el modo plan, en el que el agente planea sin editar |
| `/compact` | Resume la conversación para liberar contexto |
| `/consumo` | Muestra tokens, caché y costo de la sesión |
| `/contexto` | Muestra qué ocupa el contexto del modelo |
| `/ajustes` | Abre la configuración en un menú |
| `/model` | Cambia el modelo, el modo de pensamiento y el esfuerzo |
| `/permissions` | Configura los permisos de las herramientas |
| `/init` | Crea un archivo `AGENTS.md` con las instrucciones del proyecto |
| `/skills` | Muestra las skills disponibles |
| `/mcp` | Muestra los servidores MCP y sus herramientas, y permite iniciar sesión |
| `/conectores` | Agrega conectores oficiales: GitHub, Supabase, Cloudflare y más |
| `/copy` | Copia la última respuesta al portapapeles |
| `/undo` | Devuelve el código, la conversación o los dos a un punto anterior (no deshace lo que cambiaron los comandos) |
| `/raw` | Cambia el modo de visualización |
| `/privacidad` | Enciende o apaga el modo privado: tus datos personales no salen de tu equipo |
| `/exit` | Sale de Colmena |

## Instrucciones del proyecto

Dentro de un proyecto, escribe:

```text
/init
```

Colmena te ayuda a crear `AGENTS.md`, donde se anotan las reglas del proyecto, por ejemplo:

- Cómo instalar las dependencias y correr las pruebas.
- El estilo de código y lo que se espera de un cambio.
- Notas sobre carpetas importantes.
- Las comprobaciones que hay que correr antes o después de editar.

Colmena usa esas instrucciones cada vez que trabaja en el proyecto. Más detalles en [agents-md.md](agents-md.md).

## Skills

Las skills son flujos de trabajo reutilizables: revisar código, preparar una versión, escribir documentación o seguir los pasos de un framework. Para verlas:

```text
/skills
```

También aparecen en el menú de `/`. Cómo escribir las tuyas: [agent-skills.md](agent-skills.md).

## Herramientas externas

Con MCP, Colmena se conecta a GitHub, navegadores, bases de datos u otros servicios. Después de configurarlo, `/mcp` muestra los servidores conectados y sus herramientas. Los pasos están en [mcp.md](mcp.md).

## Permisos y seguridad

Colmena puede leer archivos, editar código y correr comandos. Tú decides qué hace sin preguntar, qué necesita tu confirmación y qué tiene prohibido.

Por defecto trabaja sin pedir permiso para cada paso, así puede leer, escribir y correr comandos de corrido. Si prefieres más cuidado, configura permisos estrictos y te preguntará antes de lo más riesgoso; en VS Code, el modo Preguntar lo hace desde el panel. Detalles en [permission.md](permission.md).

Pase lo que pase con los permisos, Colmena revisa cada cambio antes de entregarlo: pruebas, lint, tipos, claves escritas en el código, comandos inseguros y dependencias vulnerables. Eso se explica en [calidad.md](calidad.md).

## Hooks

Un hook es un comando tuyo que Colmena corre solo antes o después de que el agente use una herramienta, cuando le escribes o cuando está por terminar: formatear cada archivo que edita, frenar un comando peligroso o pedirle que corra las pruebas antes de cerrar. Se configuran en `hooks` de tu `settings.json`, con el mismo formato de Claude Code. Los de un proyecto ajeno esperan tu confianza. Ejemplos en [hooks.md](hooks.md).

## Subagentes personalizados

Además de los subagentes que trae Colmena, puedes escribir los tuyos: un archivo Markdown en `.colmena/agents/` (o en `~/.colmena/agents/`) con un nombre, una descripción, sus instrucciones y, si quieres, su modelo. El agente los usa cuando la descripción encaja con la tarea. Trabajan en solo lectura, salvo que su encabezado diga `mode: work`. Detalles en [calidad.md](calidad.md#subagentes-personalizados).

## Subagentes que editan

Para un trabajo que se reparte en partes independientes, pídele al agente que use subagentes: cada uno hace su parte en paralelo, en su propia copia del proyecto, y Colmena junta los cambios al final. Las preguntas de permiso de un subagente te llegan con su nombre. Detalles en [calidad.md](calidad.md#subagentes-que-editan-work).

## Modo privado

Si no quieres que tus datos personales salgan de tu equipo, escribe `/privacidad` o pon `"privacy": { "enabled": true }` en tu configuración. Antes de cada pedido, Colmena cambia tu usuario, tu carpeta, tu nombre, tus correos y tus claves por marcas, y los devuelve a lo real en tu equipo. Sirve con la API y con un modelo local. En VS Code también se configura desde el engranaje, sección Privacidad, incluido esconder tu IP con Tor. Paso a paso en la [guía del modo privado](guia-modo-privado.md); qué esconde y qué no, en [privacidad.md](privacidad.md#modo-privado).

## Avisos al terminar

Colmena puede correr un script cuando termina una tarea, por ejemplo para mandarte un mensaje por Slack, Telegram o una notificación del sistema. Ejemplos en [notify.md](notify.md).

## Para seguir

- La configuración completa: [configuration.md](configuration.md)
- Los permisos: [permission.md](permission.md)
- Cómo comprueba Colmena su trabajo: [calidad.md](calidad.md)
- Escribir skills: [agent-skills.md](agent-skills.md)
- Conectar herramientas MCP: [mcp.md](mcp.md)
- Avisos al terminar: [notify.md](notify.md)
- Hooks: [hooks.md](hooks.md)
- Subagentes personalizados: [calidad.md](calidad.md#subagentes-personalizados)
