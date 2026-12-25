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

Por ahora los servidores remotos se conectan con una clave en `headers` o sin clave. El inicio de sesión con el navegador (OAuth), que piden algunos servicios, viene en una próxima versión.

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

El agente usa solo la herramienta que corresponde, en este caso `mcp__github__search_issues`.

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
