# Complementos de la barra de estado

Colmena trae una barra de estado con el consumo de la sesión. Además, con complementos, puedes agregarle lo que quieras al pie de la terminal (la rama de Git, la hora, los tokens) sin tocar el código de Colmena. La barra aparece debajo de la línea de atajos, bajo el cuadro de texto, y lo que devuelve cada complemento se une con un separador.

## Configuración

Agrega el campo `statusline` a `~/.colmena/settings.json` (o al `.colmena/settings.json` del proyecto):

```json
{
  "statusline": {
    "enabled": true,
    "refreshMs": 2000,
    "separator": " · ",
    "providers": [
      {
        "type": "command",
        "id": "git",
        "command": "git branch --show-current",
        "color": "cyan"
      },
      {
        "type": "module",
        "id": "tokens",
        "path": "./.colmena/plugins/tokens.mjs",
        "color": "yellow"
      }
    ]
  }
}
```

### Campos

| Campo | Tipo | Qué hace |
| ----- | ---- | -------- |
| `enabled` | booleano | Si la barra está encendida. Si no lo indicas, se enciende cuando hay al menos un complemento |
| `refreshMs` | número | Cada cuántos milisegundos se actualiza. Mínimo 500, por defecto 2000 |
| `separator` | texto | Lo que va entre complemento y complemento. Por defecto `" · "` |
| `providers` | lista | Los complementos, que se muestran en el orden en que los escribes |

## Tipos de complemento

### `command`: correr un comando

Corre un comando de terminal cada `refreshMs` y muestra la primera línea de lo que imprime.

| Campo | Tipo | Obligatorio | Qué es |
| ----- | ---- | ----------- | ------ |
| `type` | texto | Sí | Tiene que ser `"command"` |
| `command` | texto | Sí | El comando (admite tuberías, redirecciones y demás) |
| `id` | texto | No | Un identificador único. Si falta, se genera según la posición |
| `cwd` | texto | No | La carpeta donde corre. Las rutas relativas parten de la raíz del proyecto |
| `timeoutMs` | número | No | Tiempo máximo en milisegundos. Por defecto 1500. Si se pasa, queda vacío |
| `color` | texto | No | Un color que entienda Ink, por ejemplo `"red"` o `"#229ac3"` |

Ejemplos:

```json
{ "type": "command", "id": "git", "command": "git status -sb | head -1" }
{ "type": "command", "id": "hora", "command": "date +%H:%M" }
{ "type": "command", "id": "node", "command": "node -v", "color": "green" }
```

### `module`: cargar un módulo de JavaScript

Carga un módulo JS o MJS local y llama a su función exportada por defecto. Lo que devuelve es el texto del complemento.

| Campo | Tipo | Obligatorio | Qué es |
| ----- | ---- | ----------- | ------ |
| `type` | texto | Sí | Tiene que ser `"module"` |
| `path` | texto | Sí | La ruta del módulo. Las rutas relativas parten de la raíz del proyecto |
| `id` | texto | No | Un identificador único |
| `timeoutMs` | número | No | Tiempo máximo en milisegundos. Por defecto 2000 |
| `color` | texto | No | Un color que entienda Ink |

El módulo tiene que exportar una función `default` (o una llamada `provider`):

```js
// .colmena/plugins/tokens.mjs
export default function tokensProvider({ projectRoot, session }) {
  // Devuelve un texto, directo o con una promesa.
  if (session?.activeSessionId) {
    return `msgs:${session.messageCount} pet:${session.requestCount} tokens:${session.totalTokens}`;
  }
  return `tokens: 1.2k`;
}
```

La función recibe `{ projectRoot: string, session: SessionInfo | null }` y devuelve un `string` o una `Promise<string>`.

`SessionInfo` tiene:

| Campo | Tipo | Qué es |
| ----- | ---- | ------ |
| `activeSessionId` | `string \| null` | El identificador de la sesión activa, o `null` si no hay |
| `messageCount` | `number` | Cuántos mensajes tiene la sesión activa |
| `requestCount` | `number` | Cuántas peticiones al modelo hizo la sesión activa |
| `totalTokens` | `number` | Cuántos tokens gastó la sesión activa |

## Seguridad

- **La ruta de un módulo tiene que estar dentro del proyecto o de tu carpeta de usuario.** Una ruta absoluta fuera de esos dos lugares se rechaza, para que no se cargue código cualquiera.
- El texto de cada complemento se limpia solo:
  - Se queda con la primera línea que no está vacía.
  - Se le quitan las secuencias de escape ANSI.
  - Los espacios seguidos se juntan en uno.
  - Se corta en 40 caracteres, con `…` si era más largo.
- De lo que imprime un comando se leen como mucho 4 KB.
- Si un complemento falla, tarda demasiado o devuelve un texto vacío, **solo ese se salta**; los demás siguen.

## Cómo se comporta

- La primera actualización ocurre apenas arranca Colmena, y después cada `refreshMs`.
- Las listas `providers` del usuario y del proyecto **se suman** (primero las del usuario y después las del proyecto); en los demás campos gana el proyecto.
- La barra se ve en todos los estados, también mientras el agente trabaja o pide permiso, sin tapar los indicadores.
- Para que un cambio en la configuración se note hay que reiniciar Colmena.

## Ejemplo completo

```json
{
  "statusline": {
    "enabled": true,
    "refreshMs": 3000,
    "providers": [
      {
        "type": "command",
        "id": "rama",
        "command": "git branch --show-current",
        "color": "cyan"
      },
      {
        "type": "command",
        "id": "cambios",
        "command": "git status --porcelain | wc -l | xargs -I{} echo '{} archivos cambiados'",
        "color": "yellow"
      },
      {
        "type": "module",
        "id": "errores-ts",
        "path": "./.colmena/plugins/ts-errors.mjs",
        "color": "red",
        "timeoutMs": 5000
      }
    ]
  }
}
```
