# MCP en Colmena

Colmena admite MCP (Model Context Protocol), el estándar que conecta un agente con herramientas y servicios externos: GitHub, navegadores, bases de datos y más.

## Qué se puede hacer

Con MCP configurado, Colmena puede:

- Trabajar con repositorios de GitHub: ver issues, crear pull requests, buscar código.
- Manejar un navegador: tomar capturas, hacer clic, llenar formularios.
- Leer y escribir en el sistema de archivos.
- Conectarse a bases de datos y APIs.
- Usar cualquier otro servicio que hable el protocolo MCP.

Dentro de Colmena, una herramienta MCP se llama `mcp__<servicio>__<herramienta>`, por ejemplo `mcp__github__search_code`.

## La forma rápida: `/conectores`

Escribe `/conectores` dentro de Colmena para ver una lista de conectores oficiales, agrupados por tema, y agregarlos con Enter. Cada dirección se comprobó contra el [registro oficial de MCP](https://registry.modelcontextprotocol.io) y contra el servidor de cada empresa.

| Conector | Para qué | Cómo entra |
| -------- | -------- | ---------- |
| GitHub | Repos, issues, pull requests y Actions | Token personal en `GITHUB_TOKEN` |
| GitLab | Repos y merge requests | Inicias sesión en el navegador |
| Supabase | Base de datos, migraciones y logs | Inicias sesión en el navegador |
| Cloudflare Docs | Documentación de Cloudflare | Sin cuenta |
| Cloudflare Workers | Workers, KV, R2 y D1 | Inicias sesión en el navegador |
| Cloudflare Observability | Logs y métricas de tus Workers | Inicias sesión en el navegador |
| Vercel | Despliegues y logs | Inicias sesión en el navegador |
| Sentry | Errores en producción | Inicias sesión en el navegador |
| Linear | Tareas e issues | Inicias sesión en el navegador |
| Notion | Páginas y bases de datos | Inicias sesión en el navegador |
| Stripe | Pagos | Clave restringida en `STRIPE_SECRET_KEY` |
| Context7 | Documentación actual de librerías | Sin cuenta |
| DeepWiki | Preguntas sobre repos públicos | Sin cuenta |
| Hugging Face | Modelos y datasets | Sin cuenta |
| Playwright | Manejar un navegador (local) | Sin cuenta |

Al elegir uno, Colmena lo agrega a tu configuración personal (`~/.colmena/settings.json`, nunca a la del proyecto, que puede terminar en un repositorio) y lo conecta. Si pide iniciar sesión, se abre el navegador. GitHub y Stripe no permiten que un programa se registre solo para iniciar sesión, así que piden un token: Colmena te dice dónde crearlo y en qué variable ponerlo, y el token nunca queda escrito en el archivo.

La última opción, "Buscar en el registro oficial de MCP", encuentra cualquier otro servidor remoto del registro. Esos resultados aparecen marcados como no verificados: el registro es público y cualquiera puede publicar en él, así que agrega solo servidores de empresas en las que confíes.

## Configurar un servidor MCP

Agrega el campo `mcpServers` a `~/.colmena/settings.json`:

```json
{
  "env": {
    "MODEL": "deepseek-flash",
    "BASE_URL": "https://api.deepseek.com",
    "API_KEY": "sk-..."
  },
  "mcpServers": {
    "<servicio>": {
      "command": "<programa>",
      "args": ["<arg1>", "<arg2>"],
      "env": {
        "<variable>": "<valor>"
      }
    }
  }
}
```

### Campos

| Campo | Tipo | Obligatorio | Qué es |
| ----- | ---- | ----------- | ------ |
| `command` | texto | Para servidores locales | El programa del servidor MCP, por ejemplo `npx`, `node` o `python`. Con `npx`, Colmena agrega `-y` a los argumentos |
| `args` | lista de textos | No | Los argumentos del programa |
| `env` | objeto | No | Variables de entorno para el servidor, como sus claves de API |
| `url` | texto | Para servidores remotos | La dirección de un servidor MCP remoto (Streamable HTTP), por ejemplo `https://mcp.example.com/mcp` |
| `headers` | objeto | No | Encabezados para un servidor remoto, como `Authorization`. Los valores pueden usar `${VARIABLE}` |

Cada servidor lleva `command` (local) o `url` (remoto). Si la configuración del proyecto y la del usuario nombran el mismo servidor, la del proyecto decide de qué tipo es.

Los servidores que define el `.colmena/settings.json` de un proyecto no arrancan hasta que confías en el proyecto; ver [proyectos de confianza](permission.md#proyectos-de-confianza).

## Servidores remotos

Muchos servicios ofrecen su servidor MCP en internet: no hay que instalar nada, solo poner su dirección. Colmena se conecta por Streamable HTTP, el transporte remoto del estándar.

```json
{
  "mcpServers": {
    "deepwiki": { "url": "https://mcp.deepwiki.com/mcp" }
  }
}
```

Si el servicio pide una clave, va en `headers`. Para no dejarla escrita en `settings.json`, usa `${VARIABLE}` y pon la clave en una variable de entorno:

```json
{
  "mcpServers": {
    "mi-servicio": {
      "url": "https://mcp.example.com/mcp",
      "headers": { "Authorization": "Bearer ${MI_SERVICIO_TOKEN}" }
    }
  }
}
```

```bash
export MI_SERVICIO_TOKEN=...
colmena
```

Reglas de seguridad:

- La dirección tiene que ser `https://`. `http://` solo se acepta para `localhost` y `127.0.0.1`, que sirve para probar un servidor en tu computadora.
- Las credenciales no se aceptan dentro de la dirección (`https://usuario:clave@...`); van en `headers`.
- Si falta una variable usada en `headers`, Colmena no se conecta y te dice cuál falta, en lugar de mandar el encabezado vacío.
- Colmena solo sigue redirecciones al mismo servidor, para que los encabezados no viajen a otro sitio.
- Las conexiones pasan por `HTTPS_PROXY` si lo configuraste.

### Iniciar sesión con el navegador

Algunos servicios no usan una clave fija: piden que inicies sesión con tu cuenta (OAuth). Para esos basta con la dirección, sin `headers`:

```json
{
  "mcpServers": {
    "mi-servicio": { "url": "https://mcp.example.com/mcp" }
  }
}
```

Al abrir Colmena, el servidor aparece en `/mcp` como "Requiere iniciar sesión". Colmena nunca abre el navegador por su cuenta: entra a `/mcp`, elige el servidor y pulsa Enter en "Iniciar sesión". Se abre el navegador en la página del servicio; cuando autorizas el acceso, vuelves a la terminal y el servidor queda listo. Si el navegador no se abre (por ejemplo, si trabajas por SSH), `/mcp` muestra la dirección para que la abras tú.

Cómo funciona por dentro:

- Colmena usa la librería oficial de MCP, que se encarga de descubrir el servidor de autorización, registrar a Colmena como cliente, el intercambio con PKCE y la renovación del token cuando vence.
- El navegador vuelve a una dirección local (`http://127.0.0.1:33418/callback`, u otro puerto si ese está ocupado). Colmena solo acepta la respuesta del inicio de sesión que pidió (comprueba el parámetro `state`) y nunca muestra el texto de error que mande el servicio.
- El token se guarda en el llavero del sistema cuando hay `secret-tool` (Linux con libsecret). Si no, se guarda en `~/.colmena/mcp-auth/`, en un archivo que solo tu usuario puede leer (permisos 0600). Las sesiones siguientes lo reutilizan sin abrir el navegador.
- Si el servidor tiene una clave en `headers`, se usa esa y no se inicia sesión.
- En el modo `colmena -x` no hay navegador: un servidor que pide iniciar sesión queda sin conectar hasta que lo hagas desde `/mcp`.
- La extensión de VS Code usa el mismo inicio de sesión: hazlo una vez desde la terminal con `colmena` y `/mcp`.

Para cerrar la sesión de un servidor, entra a `/mcp`, elige el servidor y pulsa Enter en "Cerrar sesión": Colmena borra el token y el servidor vuelve a quedar como "Requiere iniciar sesión". En la misma pantalla, "Quitar de mi configuración" lo desconecta y lo saca de `~/.colmena/settings.json`.

### Cuándo pregunta un conector

Las herramientas de un servidor MCP pueden declarar que solo leen (`readOnlyHint`). Por defecto, Colmena usa las que solo leen sin preguntar y te pide permiso antes de cualquier otra, porque podría crear, cambiar o borrar algo en tu cuenta. Esto vale aunque tus permisos estén en "permitir todo", y se ajusta por servidor con `approval`:

| `approval` | Qué hace |
| ---------- | -------- |
| `"writes"` (por defecto) | Pregunta antes de las herramientas que no se declaran de solo lectura |
| `"always"` | Pregunta antes de cada llamada |
| `"never"` | No pregunta nunca; úsalo solo con servidores en los que confías |

```json
{
  "mcpServers": {
    "deepwiki": { "url": "https://mcp.deepwiki.com/mcp", "approval": "never" }
  }
}
```

Si pusiste `mcp` en `permissions.allow`, ningún servidor pregunta; si lo pusiste en `permissions.deny`, todos quedan bloqueados. En el modo `colmena -x` no hay a quién preguntar, así que una herramienta que necesita permiso se rechaza: para un servidor de confianza en ese modo, usa `"approval": "never"`. `colmena --doctor` muestra, para cada servidor, de dónde sale su clave, si tiene una sesión guardada y cuándo pregunta.

## Ejemplos

### GitHub

Para que Colmena trabaje directo con tus repositorios (buscar código, manejar issues y pull requests, leer y escribir archivos):

```json
{
  "mcpServers": {
    "github": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-github"],
      "env": {
        "GITHUB_PERSONAL_ACCESS_TOKEN": "ghp_xxxxxxxxxxxx"
      }
    }
  }
}
```

> El token se crea en [GitHub, Settings, Developer settings, Personal access tokens](https://github.com/settings/tokens). Dale solo los permisos que necesitas.

### Navegador (Playwright)

Para que Colmena maneje un navegador, tome capturas e interactúe con páginas:

```json
{
  "mcpServers": {
    "playwright": {
      "command": "npx",
      "args": ["@playwright/mcp@latest"]
    }
  }
}
```

### Sistema de archivos

Para que Colmena lea y escriba dentro de una carpeta que tú eliges:

```json
{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/ruta/a/la/carpeta/permitida"]
    }
  }
}
```

### Un servidor propio en Python

```json
{
  "mcpServers": {
    "mi-herramienta": {
      "command": "python",
      "args": ["-m", "mi_servidor_mcp"],
      "env": {
        "API_KEY": "xxx"
      }
    }
  }
}
```

## Ejemplo completo

Un `~/.colmena/settings.json` con los servidores de GitHub y Playwright:

```json
{
  "env": {
    "MODEL": "deepseek-flash",
    "BASE_URL": "https://api.deepseek.com",
    "API_KEY": "sk-xxxxxxxxxxxx"
  },
  "mcpServers": {
    "github": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-github"],
      "env": {
        "GITHUB_PERSONAL_ACCESS_TOKEN": "ghp_xxxxxxxxxxxx"
      }
    },
    "playwright": {
      "command": "npx",
      "args": ["@playwright/mcp@latest"]
    }
  }
}
```

## Usar MCP

Después de configurarlo, abre `colmena` y escribe `/mcp` para ver el estado de cada servidor y las herramientas que ofrece.

En la conversación basta con pedir lo que quieres:

```
Busca los issues abiertos del repositorio de Colmena en GitHub
```

El agente busca en la biblioteca de herramientas la que corresponde, en este caso `mcp__github__search_issues`, y la usa.

### La biblioteca de herramientas

Las herramientas de los conectores no van en la lista de herramientas que Colmena le manda al modelo en cada pedido, sino en una biblioteca. Un aviso dentro de la conversación le dice al modelo qué conectores están conectados; el modelo busca la herramienta con `ToolSearch` y la usa con `CallTool`. Así la lista queda igual toda la conversación, y DeepSeek no vuelve a cobrar la conversación entera cuando un conector se conecta, se desconecta o cambia sus herramientas: en una conversación larga, ese pedido costaba unas 30 veces más. Codex hace lo mismo con una función de la API de OpenAI.

Para ti no cambia nada: una herramienta usada por la biblioteca pide los mismos permisos (ver [Cuándo pregunta un conector](#cuándo-pregunta-un-conector)), corre los mismos hooks y aparece con su nombre real. Por `CallTool` solo se pueden usar herramientas de conectores, nunca las propias de Colmena.

## Nombres de las herramientas

El nombre de una herramienta MCP tiene tres partes: `mcp__<servicio>__<herramienta>`.

| Servicio | Herramienta | Nombre completo |
| -------- | ----------- | --------------- |
| github | search_code | `mcp__github__search_code` |
| github | create_pull_request | `mcp__github__create_pull_request` |
| playwright | browser_navigate | `mcp__playwright__browser_navigate` |
| playwright | browser_take_screenshot | `mcp__playwright__browser_take_screenshot` |

`/mcp` muestra la lista de herramientas de cada servidor.

## Si algo falla

### El servidor no arranca

Revisa:

1. Que el programa de `command` esté instalado (`npx` necesita Node.js).
2. Que las variables de `env` sean correctas, por ejemplo `GITHUB_PERSONAL_ACCESS_TOKEN`.
3. Que la terminal donde corre `colmena` tenga acceso a internet.

### No aparecen las herramientas

1. Revisa que el campo `mcpServers` de `settings.json` esté bien escrito.
2. Abre colmena y mira el estado del servidor con `/mcp`.
3. Si el servidor muestra un error, guíate por ese mensaje.

### En Windows

En Windows, Colmena corre los comandos `.cmd` a través de la terminal. Si tu servidor MCP es un script por lotes, el archivo tiene que terminar en `.cmd`.

## Escribir tu propio servidor MCP

Un servidor MCP sigue la especificación del [Model Context Protocol](https://modelcontextprotocol.io/) y se comunica con JSON-RPC 2.0. Se puede escribir en cualquier lenguaje, siempre que responda a estos métodos:

1. `initialize`: el saludo inicial y la negociación del protocolo.
2. `tools/list`: la lista de herramientas.
3. `tools/call`: ejecutar una herramienta.

Más información en la [documentación oficial de MCP](https://modelcontextprotocol.io/).
