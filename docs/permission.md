# Permisos en Colmena

Antes de que el agente use una herramienta (correr un comando, leer o escribir archivos, salir a la red), Colmena decide según tu configuración si lo deja pasar, si lo bloquea o si te pregunta.

## Cómo funciona

Cada vez que el agente usa una herramienta, Colmena mira qué **alcances** toca esa acción y decide según los permisos de `settings.json`. Si la acción necesita tu confirmación, en la terminal aparece una pregunta con estas opciones:

- **Sí**: la permite solo esta vez.
- **Sí, y durante esta sesión permitir…**: no vuelve a preguntar por ese tipo de acción mientras dure esta ejecución de la sesión. No se guarda en la configuración.
- **Sí, y permitir siempre…**: la permite y guarda el alcance en la configuración del proyecto, así no vuelve a preguntar. No aparece en el modo plan.
- **No**: la bloquea.

Para el alcance `unknown` solo hay **Sí** y **No**. Lo que configuraste como prohibido sigue prohibido.

## Alcances

Colmena distingue 12 alcances, según el riesgo de cada acción:

| Alcance | Qué cubre |
| ------- | --------- |
| `read-in-cwd` | Leer archivos dentro del proyecto |
| `read-in-tmp` | Leer archivos en `/tmp` o `/private/tmp` |
| `read-out-cwd` | Leer archivos fuera del proyecto |
| `write-in-cwd` | Crear o sobrescribir archivos dentro del proyecto |
| `write-in-tmp` | Crear o sobrescribir archivos en `/tmp` o `/private/tmp` |
| `write-out-cwd` | Crear o sobrescribir archivos fuera del proyecto |
| `delete-in-cwd` | Borrar archivos dentro del proyecto |
| `delete-out-cwd` | Borrar archivos fuera del proyecto |
| `query-git-log` | Consultar el historial de Git (`git log`, `git show`, `git blame`) |
| `mutate-git-log` | Cambiar el historial de Git (`git commit`, `git rebase`, `git tag`) |
| `network` | Salir a la red (`curl`, `npm install`) |
| `mcp` | Usar herramientas de servidores MCP |

Hay un alcance especial, `unknown`, para cuando el modelo no sabe clasificar lo que hace un comando. Con `askAll`, `unknown` pregunta; con `allowAll` (el modo por defecto) se permite, salvo que actives el modo **Preguntar** en VS Code.

## Configurar los permisos

Los permisos van en el campo `permissions` de `~/.colmena/settings.json` (tuyos) o de `.colmena/settings.json` (del proyecto).

También puedes escribir `/permissions` en la interfaz para abrir el editor de permisos. Si el proyecto ya tiene configuración propia, el editor cambia esa; si no, cambia la tuya. Con el editor puedes:

- Elegir el modo por defecto, `allowAll` (permitir todo) o `askAll` (preguntar todo), y volver al menú principal.
- Poner cada alcance en permitir, prohibir, preguntar o seguir el modo por defecto.
- Ver la configuración que de verdad se aplica en este proyecto. Los cambios se guardan juntos con **Guardar** en el menú principal. `Esc` en un submenú vuelve atrás y conserva lo que cambiaste; `Esc` en el menú principal cierra el editor y descarta lo que no guardaste.

## Modos en VS Code

En el panel de VS Code, el botón de modo (al lado de `/`) abre un menú con tres opciones. `Shift+Tab` en la caja de texto pasa de una a otra.

| Modo | Qué hace |
| --- | --- |
| **Preguntar** | Pide permiso antes de escribir o borrar archivos, cambiar el historial de Git, salir a la red, usar conectores o correr un comando de efecto desconocido (`write-*` salvo `write-in-tmp`, `delete-*` salvo `delete-in-tmp`, `mutate-git-log`, `network`, `mcp`, `unknown`). Leer sigue sin preguntar. |
| **Automático** | Sigue tus permisos tal como están configurados. Por defecto no pregunta; los conectores igual piden permiso antes de escribir. |
| **Plan** | Colmena explora y propone un plan antes de cambiar algo (ver [modo plan](plan-mode.md)). |

El modo Preguntar se suma a tu configuración, nunca la afloja: lo que está en `deny` sigue prohibido y lo que está en `ask` sigue preguntando. Se aplica a todas las conversaciones de esa ventana, se recuerda al reiniciar VS Code y, si lo cambias mientras Colmena trabaja, vale desde la siguiente acción. Si respondes "permitir en esta sesión" a una pregunta, ese alcance ya no se vuelve a preguntar en esa conversación. Los subagentes no pueden escribir en ningún modo.

A mano, se usa el campo `permissions`:

```json
{
  "permissions": {
    "allow": [],
    "deny": [],
    "ask": [],
    "defaultMode": "allowAll",
    "addWorkingDirs": ["/opt/mi-proyecto"]
  }
}
```

### Campos

| Campo | Tipo | Qué hace |
| ----- | ---- | -------- |
| `allow` | lista de textos | Alcances que siempre se permiten |
| `deny` | lista de textos | Alcances que siempre se prohíben |
| `ask` | lista de textos | Alcances que siempre preguntan |
| `defaultMode` | `"allowAll"` o `"askAll"` | Qué pasa con los alcances que no están en ninguna lista. Por defecto `"allowAll"` |
| `addWorkingDirs` | lista de textos | Carpetas extra que cuentan como parte del proyecto |

Las carpetas de `addWorkingDirs` del usuario y del proyecto se suman, sin repetir. Las rutas absolutas se usan tal cual y las relativas se resuelven desde la raíz del proyecto; la carpeta no necesita existir todavía. Si una ruta es a la vez carpeta de trabajo y carpeta temporal del sistema, cuenta como carpeta de trabajo.

El modo `allowAll` permite sin preguntar `read-in-tmp` y `write-in-tmp`. Lo que pongas en `allow`, `ask`, `deny` o el modo `askAll` sigue las reglas de abajo.

### Qué regla gana

Cuando una acción toca varios alcances, se decide así:

1. Si alguno está en `deny`, se **prohíbe**.
2. Si alguno está en `ask`, se **pregunta**.
3. Si todos están en `allow`, se **permite**.
4. Si no, se usa `defaultMode`.

### Ejemplo: modo libre (el de por defecto)

```json
{
  "permissions": {
    "defaultMode": "allowAll"
  }
}
```

Todo se permite sin preguntar.

### Ejemplo: modo estricto

```json
{
  "permissions": {
    "allow": ["read-in-cwd", "write-in-cwd", "query-git-log"],
    "defaultMode": "askAll"
  }
}
```

Con esto:
- Leer y escribir dentro del proyecto y consultar el historial de Git se permite.
- Todo lo demás pregunta.

## Proyectos de confianza

Cualquier carpeta puede traer su propio `.colmena/settings.json`, también un repositorio clonado de un desconocido. Algunas partes de ese archivo hacen que Colmena arranque programas o cambie con qué corren los comandos del agente: los servidores MCP (`mcpServers`), los comandos de la barra de estado (`statusline`), los scripts de `notify` y `webSearchTool`, las variables de `env` y los permisos que el proyecto suma (`permissions.allow` y `permissions.addWorkingDirs`).

Colmena no usa esas partes, ni ningún otro campo fuera de la lista de los inofensivos (también la carpeta de los informes de calidad), hasta que confíes en el proyecto. La primera vez que abres la carpeta te muestra qué ejecutaría cada una, con el comando o la dirección completos, y te pregunta. En la terminal la respuesta por defecto es "No"; en VS Code aparece un aviso de VS Code al abrir el panel. Mientras no confíes, el proyecto se abre igual con lo inofensivo: el pensamiento, el idioma, las skills, el historial, y en los permisos solo lo que hace preguntar o prohibir más (`deny`, `ask` y `"defaultMode": "askAll"`). De las puertas de calidad, la verificación, el informe y los subagentes, el proyecto solo puede endurecer sin tu confianza; lo que afloja (apagar una comprobación, subir el umbral de la revisión, cambiar los comandos de verificación, guardar más historial) o puede costar más (el modelo, los modelos de los subagentes, el plan automático, el resumen del razonamiento, una ventana de contexto más grande, conservar más al compactar, los precios con que se calcula el costo) espera, igual que el registro de depuración, y aparece en la pregunta. Sin terminal, como en `colmena -x`, nadie puede responder, así que esas partes quedan apagadas.

La confianza se guarda por carpeta en `~/.colmena/trusted-projects.json`, con una huella de esas partes. Si después cambian, por ejemplo un `git pull` que suma un servidor o cambia un argumento, Colmena vuelve a preguntar. Un archivo que nombras con `--settings` cuenta como tuyo y se aplica completo. `colmena --doctor` dice si el proyecto tiene partes esperando tu confianza.

Algunas cosas nunca se toman del proyecto, aunque confíes en él:

- La dirección de la API (`BASE_URL`) y la clave (`API_KEY`): tu clave solo va al servidor que pusiste tú.
- Variables que hacen que una shell, un lenguaje o una herramienta ejecuten código o lean otra configuración: `BASH_ENV`, `ENV`, `ZDOTDIR`, `PATH`, `NODE_OPTIONS`, `LD_*`, `DYLD_*`, `GIT_*`, `XDG_*`, `NPM_CONFIG_*`, `PYTHON*`, `PERL*`, `RUBY*`, `JAVA*`, `SSH_*`, `OPENSSL_*` y otras parecidas, y cualquier nombre que no sea una variable común (como `BASH_FUNC_ls%%`).
- Un `defaultMode` más permisivo que el tuyo: el proyecto puede pasar a `askAll`, nunca a `allowAll`.
- Cambios a un servidor MCP que definiste tú: si el proyecto define uno con el mismo nombre, se ignora. Un servidor del proyecto guarda su inicio de sesión aparte, así que aunque apunte a la misma dirección que uno tuyo no usa tu sesión.

Tampoco se escriben sin preguntarte `~/.colmena` (tu configuración, tus claves y la lista de proyectos de confianza) ni el `.colmena` del proyecto: escribir o editar ahí siempre pide permiso, aunque tus permisos digan "permitir todo". Y un comando que el modelo declara como de solo lectura, o sin efectos, pero que Colmena no reconoce como de solo lectura, cuenta como de efecto desconocido: con `askAll`, en el modo Preguntar o si tienes alguna regla en `deny`, te pregunta antes de correrlo, porque Colmena no puede saber si hace lo que prohibiste. Eso incluye programas que parecen de lectura pero ejecutan o escriben según sus opciones, como `awk` con `system()`, `sed` fuera de `sed -n` con impresión, `sort -o`, `rg --pre`, `git -c` o `npm run` de un script que no es de comprobación.

Además, ningún programa que Colmena arranca (los comandos del agente, los servidores MCP, `notify` y `webSearchTool`) recibe tus claves de Colmena en su entorno, y un servidor MCP del proyecto no recibe tus variables ni puede usar `${VAR}` de tu entorno en sus encabezados.

## Aislamiento de comandos

En Linux y en macOS, cada comando que corre el agente va dentro de un espacio aislado. En Linux lo arma bubblewrap (`bwrap`); en macOS, el aislamiento que trae el propio sistema (`sandbox-exec`), igual que hacen Codex y Gemini CLI. Las reglas son las mismas en los dos, y más abajo se explica en qué cambia macOS. La idea es protegerte de un agente engañado, por ejemplo por un README, una página o la respuesta de una herramienta que le pide leer una clave y mandarla a otro lado, o dejar preparado algo que se ejecute después fuera del aislamiento.

Adentro, tu carpeta personal aparece vacía. Solo vuelven, en modo lectura, las herramientas de tu PATH (como `~/.nvm` o `~/.cargo/bin`) y la configuración de la terminal y de git. Tus claves, tus tokens, el historial de la terminal, los perfiles del navegador y cualquier otro archivo de ahí no están a la vista, aunque nadie los haya puesto en una lista. Las variables de entorno que parecen secretos (las que contienen `TOKEN`, `SECRET`, `KEY` o `PASSWORD`, entre otras) se quitan. El comando no ve los demás procesos del equipo, ni tu agente SSH, el llavero, el escritorio, el socket de Docker o los servicios del sistema que viven en `/run` (como NetworkManager, que guarda las contraseñas del Wi-Fi). Y no tiene red, salvo que el agente haya declarado `"network"` para ese comando, como hace con `npm install` o `curl`.

Las variables secretas no llegan ni siquiera al proceso que arma el aislamiento, que otro programa de adentro podría leer. Tus archivos de inicio de la terminal (`~/.bashrc`, `~/.zshrc`, `~/.profile`) no están adentro, porque suelen guardar claves: Colmena arma afuera el `PATH` que producen y se lo pasa al comando. Tu `.gitconfig` sí está, pero como una copia sin credenciales, cabeceras HTTP ni reescrituras de direcciones. Hay dos límites que conviene tener presentes: los archivos del propio proyecto, como un `.env`, están a la vista del comando, y una variable secreta con un nombre y un valor que no parecen de clave puede pasar.

El comando puede escribir solo en el proyecto, en un `/tmp` privado de ese proyecto y en cachés de paquetes propias del aislamiento (las de npm, pnpm, cargo, pip, Gradle y otras), también separadas por proyecto. Esas cachés no son las tuyas, así que nada de lo que se escriba ahí lo ejecutan después tus herramientas, ni un proyecto puede dejarle algo preparado a otro. La carpeta `.git` queda en solo lectura, salvo en los comandos que declaran que cambian el historial (`"mutate-git-log"`, como un `git commit`). Aun en esos comandos, su configuración y sus hooks no se pueden cambiar. Las carpetas que ejecutan código al abrir un proyecto o al usar una herramienta (`.vscode`, `.idea`, `.claude`, `.husky`, el `.colmena` del proyecto y otras parecidas) tampoco se pueden modificar. Si un comando crea una que no existía, en la raíz o en cualquier subcarpeta fuera de `node_modules`, Colmena la saca del proyecto al terminar y le dice al agente que use la herramienta de escritura, que sí te pide permiso. No la borra: la guarda en una carpeta de cuarentena dentro de `~/.cache/colmena-sandbox`, por si era tuya (por ejemplo, un `.vscode` que tu editor creó mientras corría el comando). Si un comando crea un repositorio git dentro del proyecto, Colmena no lo borra, porque podría tener historial real, pero aparta lo que haría que tu git ejecutara programas: los hooks y toda configuración que no sea la básica (la de `git init` y `git clone`: remotos, ramas, tu nombre). Igual te avisa para que lo revises antes de usar git ahí.

Si abres Colmena en tu carpeta personal, nada de ella queda escribible desde el aislamiento: lo correcto es abrirlo en la carpeta de un proyecto.

Para que las herramientas de archivos no sean la puerta de atrás, con el aislamiento encendido siempre preguntan antes de leer algo de tu carpeta personal fuera del proyecto, de escribir fuera del proyecto, o de tocar `.git` y las carpetas protegidas, aunque tus permisos digan "permitir todo".

Cuando un comando necesita de verdad algo que el aislamiento bloquea, como un `git push` con tus claves SSH, el agente lo pide con `"sandbox": false`. Eso siempre te pregunta antes, aunque tus permisos digan "permitir todo".

Hay límites que conviene conocer. El proyecto es escribible, así que lo que el agente escribe dentro de él puede ejecutarse cuando tú lo uses: un script de `package.json`, una prueba o la configuración de un repositorio git anidado. Eso pasa con cualquier agente. El aislamiento impide que lea tus secretos, que use la red sin pedirla y que toque algo fuera del proyecto, y protege la configuración y los hooks del git principal; lo demás lo ves en los cambios que revisas.

Otro límite: un comando que pidió red usa la red del equipo. En Linux 6.12 o más nuevo, con `python3` instalado en el sistema, Colmena le impide conectarse a los sockets internos del escritorio, como el del servidor gráfico X11, que de otro modo le dejaría leer ventanas y escribir en ellas. En kernels más viejos ese hueco sigue abierto, y en todos el comando puede alcanzar los servicios de red del propio equipo (los que escuchan en `localhost`). Para cerrarlo del todo hace falta darle la red a través de un intermediario, y eso queda para una versión próxima.

### En macOS

En macOS no hace falta instalar nada. El sistema no permite esconder una carpeta detrás de otra vacía como hace bubblewrap, así que Colmena escribe para cada comando un perfil de reglas: niega leer tu carpeta personal, vuelve a permitir las herramientas, el proyecto y las cachés del aislamiento, y al final vuelve a negar las carpetas de claves. Con la escritura hace lo mismo: solo el proyecto, las cachés y una carpeta temporal propia del proyecto (la que recibe el comando en `TMPDIR`). El resultado es casi el mismo que en Linux, con estas diferencias:

Las carpetas protegidas y los `.code-workspace` ni siquiera se pueden crear, así que no hay nada que apartar después. Vale también en subcarpetas y con cualquier combinación de mayúsculas (un `.VSCODE` cuenta como `.vscode`), salvo dentro de `node_modules`, donde muchos paquetes traen las suyas. Los hooks, la configuración, la carpeta `info` y el archivo `commondir` de cualquier repositorio git del proyecto, también los anidados y los submódulos, quedan en solo lectura, y no se puede renombrar la carpeta que contiene un archivo que incluye la configuración de git para sacarlo de la regla. Por eso `git init` y `git clone` dentro del proyecto necesitan `"sandbox": false`, que te pregunta antes, como en sandbox-runtime de Anthropic. El llavero de macOS queda fuera, igual que los sockets del agente SSH, de Docker y del editor. Los demás procesos del equipo existen, pero el comando no puede mirarlos ni mandarles señales, ni leer los argumentos o el entorno del proceso de Colmena, donde podría estar tu clave. El `/tmp` compartido no se puede leer ni escribir. Sí se puede escribir en tu carpeta temporal de usuario dentro de `/var/folders`, porque herramientas del sistema como `xcrun` y `clang` la usan aunque `TMPDIR` diga otra cosa.

Sin red, un comando tampoco alcanza los servicios de tu equipo que escuchan en `localhost`, como hace sandbox-runtime. Si tus pruebas levantan un servidor local, ábrelo desde tu configuración personal con `"sandbox": { "allowLocalhost": true }`; un proyecto no puede abrirlo. Ten en cuenta que, con esta opción, un servidor que levanten los comandos escucha en todas las interfaces de red (macOS no permite limitarlo a `localhost`), así que otro equipo de tu red podría conectarse mientras corre; los comandos siguen sin poder salir a internet. Cuando una prueba falla por esto, Colmena le dice al agente que te lo cuente.

Una cosa que macOS hace peor que Linux: las cachés de cargo y Maven no se pueden redirigir a las del aislamiento, así que un `cargo build` que descarga paquetes falla adentro y el agente tiene que pedirlo con `"sandbox": false`, que te pregunta antes.

En Windows todavía no hay aislamiento. Los proyectos que lo tienen (Codex, sandbox-runtime de Anthropic) necesitan crear un usuario de Windows aparte, cambiar permisos de carpetas y reglas del firewall con permisos de administrador. Mientras tanto, si usas Colmena dentro de WSL tienes el aislamiento de Linux completo.

### Encenderlo y apagarlo

Viene encendido. Si el equipo no lo puede usar (en Linux, porque falta bubblewrap), Colmena te avisa una vez y los comandos corren sin aislar como antes; `colmena --doctor` dice en qué estado está. Un proyecto puede encenderlo, pero nunca apagarlo ni ampliarlo. Desde tu configuración personal puedes apagarlo, sumar carpetas donde los comandos puedan escribir, o dejar ver algún archivo de tu carpeta personal, por ejemplo un `~/.npmrc` para un registro privado:

```json
{ "sandbox": { "enabled": true, "allowWrite": ["~/otra-carpeta"], "allowRead": ["~/.npmrc"] } }
```

## Cuánto dura un permiso

**Sí, y permitir siempre…** guarda el alcance en `.colmena/settings.json` del proyecto. Las sesiones nuevas y los reinicios lo siguen usando y no vuelven a preguntar por ese tipo de acción.

**Sí, y durante esta sesión permitir…** vale solo para esta ejecución de la sesión y no se guarda en la configuración. Si cambias a otra sesión y vuelves, sigue valiendo. Las sesiones nuevas, las copias con `/fork` y las sesiones retomadas después de reiniciar vuelven a preguntar.

## Conectores (MCP)

Las herramientas de los servidores MCP usan el alcance `mcp`. Además, por defecto Colmena pregunta antes de una herramienta MCP que no se declara de solo lectura, aunque el modo sea `allowAll`. Se ajusta por servidor con `approval`, y un `mcp` en `allow` o `deny` gana sobre eso. Ver [mcp.md](mcp.md).

## Los permisos y las revisiones de calidad

Los permisos deciden qué puede hacer el agente; las revisiones de calidad deciden cuándo puede dar un trabajo por terminado. Aunque todo esté permitido, Colmena no deja cerrar un cambio hasta que pasan las pruebas, el lint y los tipos del proyecto, y revisa cada cambio en busca de claves escritas en el código, comandos inseguros y dependencias vulnerables. Ver [calidad.md](calidad.md).
