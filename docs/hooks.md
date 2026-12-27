# Hooks

Un hook es un comando tuyo que Colmena corre solo en un momento fijo de la tarea: antes de que el agente use una herramienta, después, cuando le escribes o cuando está por terminar. Sirven para cosas que quieres que pasen siempre, sin depender de que el modelo se acuerde: formatear cada archivo que edita, impedir un comando peligroso, recordarle que corra las pruebas antes de dar por cerrada una tarea o sumar a cada mensaje el nombre de la rama en la que estás.

Usan el mismo formato que los hooks de Claude Code, así que un script escrito para uno funciona en el otro.

## Un ejemplo

En `~/.colmena/settings.json`:

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Edit|Write",
        "hooks": [{ "type": "command", "command": "npx prettier --write \"$(jq -r .tool_input.file_path)\"" }]
      }
    ],
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [{ "type": "command", "command": "~/.colmena/hooks/no-force-push.sh" }]
      }
    ]
  }
}
```

El primero formatea con Prettier cada archivo que el agente crea o edita. El segundo revisa cada comando antes de que corra, con un script como este:

```sh
#!/bin/sh
# Lee lo que el agente quiere correr y lo frena si es un push forzado.
command=$(jq -r .tool_input.command)
case "$command" in
  *"push --force"*|*"push -f"*)
    echo "No se permite git push --force; usa --force-with-lease si de verdad hace falta." >&2
    exit 2 ;;
esac
exit 0
```

## Los momentos

| Momento | Cuándo corre | Qué pasa si termina con código 2 |
| ------- | ------------ | -------------------------------- |
| `PreToolUse` | Antes de una herramienta, después de que le diste permiso | La herramienta no corre y el modelo recibe lo que el hook escribió en stderr |
| `PostToolUse` | Después de una herramienta | Lo que el hook escribió en stderr se suma al resultado que ve el modelo |
| `UserPromptSubmit` | Cuando tu mensaje está por llegar al modelo | El mensaje no se manda y ves el motivo |
| `Stop` | Cuando el agente está por terminar la tarea | El modelo recibe el motivo y sigue trabajando |

En `PreToolUse` y `PostToolUse`, `matcher` elige las herramientas: es una expresión regular que tiene que coincidir con el nombre completo. Valen los nombres de Colmena (`bash`, `read`, `write`, `edit`) y los de Claude Code (`Bash`, `Read`, `Write`, `Edit`), y también los de los conectores, como `mcp__github__.*`. Sin `matcher`, o con `"*"`, el hook corre para todas. En los otros dos momentos no se usa.

Si varios hooks aplican, corren en orden, primero los tuyos y después los del proyecto. El primero que termina con código 2 frena a los demás.

## Qué recibe y qué devuelve

Cada hook recibe por la entrada estándar un objeto JSON. Siempre trae `session_id`, `cwd` (la carpeta del proyecto) y `hook_event_name`. Además:

- `PreToolUse`: `tool_name` y `tool_input`, los argumentos de la herramienta, por ejemplo `command` en `bash` o `file_path` y `content` en `write`.
- `PostToolUse`: lo mismo, más `tool_response`, el resultado.
- `UserPromptSubmit`: `prompt`, el texto de tu mensaje.
- `Stop`: `stop_hook_active`, que es `true` si en esta tarea un hook `Stop` ya pidió seguir.

Los argumentos de la herramienta llegan solo por ahí, nunca dentro del comando. Por eso un argumento con código de shell, como `$(rm -rf ~)`, no puede ejecutarse por el hook: para el script es texto.

El código de salida decide qué pasa. Con 0 todo sigue; en `UserPromptSubmit`, lo que el hook imprimió se suma como contexto para el modelo. Con 2 actúa como dice la tabla. Cualquier otro código, o un hook que no termina a tiempo, cuenta como hook roto: Colmena te lo muestra y sigue como si no estuviera.

Un hook `Stop` puede mandar al agente de vuelta a trabajar hasta 3 veces por tarea. Después Colmena termina igual y te avisa, para que un hook mal escrito no deje una tarea andando para siempre.

## Opciones de cada hook

| Campo | Qué hace |
| ----- | -------- |
| `type` | Siempre `"command"` |
| `command` | Lo que se corre, con `sh` (Git Bash en Windows) desde la carpeta del proyecto |
| `timeout` | Segundos que puede tardar; por defecto 60 y como mucho 600. Al pasarse se detiene, junto con lo que haya lanzado |

El comando recibe las variables de entorno de tu terminal y las de `env` en la configuración, más `COLMENA_PROJECT_DIR` y `CLAUDE_PROJECT_DIR` con la carpeta del proyecto. Las claves de Colmena (`API_KEY` y las demás) nunca le llegan.

## Seguridad

Un hook corre como tú, fuera del aislamiento de comandos, igual que un script de `notify`: puede hacer lo mismo que hace tu usuario. Por eso:

- Los hooks de tu configuración personal (`~/.colmena/settings.json`) corren siempre.
- Los hooks de un proyecto (`.colmena/settings.json` dentro del repositorio) no corren hasta que confíes en el proyecto. Colmena te muestra cada comando antes de preguntarte, y si después cambia alguno, vuelve a preguntar. Así, abrir un repositorio ajeno no ejecuta nada por su cuenta.
- Los hooks de herramientas también corren para los subagentes, de modo que una regla como la del push forzado vale para todos. `UserPromptSubmit` y `Stop` son solo del agente principal.
- Si usas un hook `PreToolUse` como control de seguridad, ten en cuenta que solo frena cuando termina con código 2. Si falla, se pasa de tiempo o no puede arrancar (por ejemplo, sin Git Bash en Windows), la herramienta corre igual y Colmena te avisa del fallo.
- Que el hook no reciba las claves de Colmena se refiere a su entorno. Como corre con tu usuario, puede leer tus archivos, incluido el `settings.json` donde guardas la clave.
- La confianza fija el comando, no el contenido de los scripts que llama. Si un hook de proyecto corre `./scripts/hook.sh` y ese archivo cambia con un `git pull`, Colmena no vuelve a preguntar.
