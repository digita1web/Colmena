# Investigación: aislamiento de comandos

Fecha: 28 de diciembre de 2026. Para la 0.9.7.

## Proyectos estudiados

- **sandbox-runtime de Anthropic** (`@anthropic-ai/sandbox-runtime` 0.0.84, Apache-2.0). Se leyó el código publicado en npm, sobre todo `dist/sandbox/macos-sandbox-utils.js` y `sandbox-utils.js`, y su README. Aísla en macOS, Linux y Windows (este último en versión alfa).
- **Codex de OpenAI.** Se leyó su documentación de aislamiento en Windows. En macOS usa Seatbelt, como sandbox-runtime.
- **Gemini CLI de Google.** Se leyó su documentación (`docs/cli/sandbox.md`). En macOS usa perfiles Seatbelt; en Windows, niveles de integridad con `icacls`.

## Cómo lo resuelve cada uno

**macOS.** Los tres usan `/usr/bin/sandbox-exec` con un perfil Seatbelt armado para cada comando. sandbox-runtime tiene dos modos: negar todo y permitir lo necesario, o permitir todo y negar lo peligroso ("allow by default"). Colmena tomó la base del segundo modo en la 0.9.6.

**Windows.** Codex corre los comandos con usuarios de Windows aparte, permisos de carpetas y reglas de firewall, instalados con permisos de administrador. Su modo sin administrador usa un token restringido y tiene una separación de red más débil. sandbox-runtime hace algo parecido: un usuario `srt-sandbox`, un token de escritura restringida, ACL que se suman a las existentes y un filtro WFP en el firewall; también necesita una instalación única como administrador. Gemini cambia el nivel de integridad de las carpetas con `icacls`, y ese cambio queda puesto después de la sesión.

**Red.** sandbox-runtime no deja salir a ningún comando directo a la red. Todo pasa por un intermediario HTTP y SOCKS5 que corre fuera del aislamiento y solo deja pasar los dominios permitidos. Aun con un dominio permitido, rechaza `localhost`, las direcciones locales de enlace, las de metadatos de la nube y las del propio equipo. En Linux el comando no tiene red propia y llega al intermediario por un socket Unix montado adentro, con `socat`. En macOS el perfil solo deja conectar al puerto del intermediario.

## Casos borde que cubre sandbox-runtime y Colmena 0.9.6 no

1. **Mayúsculas en macOS.** El disco de un Mac no distingue mayúsculas, así que `.VSCODE` es la misma carpeta que `.vscode` para VS Code. sandbox-runtime compara todo en minúsculas (`normalizeCaseForComparison`, con el comentario sobre `.cLauDe/Settings.locaL.json`). Las reglas de Colmena comparan el nombre exacto.
2. **Carpetas y archivos peligrosos a cualquier profundidad.** sandbox-runtime niega escribir `.vscode`, `.idea`, `.claude/commands` y `.claude/agents` en cualquier carpeta del proyecto. También `.gitconfig`, `.gitmodules`, `.bashrc`, `.bash_profile`, `.zshrc`, `.zprofile`, `.profile`, `.ripgreprc` y `.mcp.json`. Colmena solo protege los nombres de la raíz.
3. **Repositorios git anidados.** sandbox-runtime niega escribir `.git/hooks` y, salvo que se pida, `.git/config` en cualquier repositorio del proyecto. Colmena en Linux los aparta después del comando, pero en macOS solo avisa.
4. **localhost.** En macOS, sandbox-runtime no deja usar puertos locales salvo que se encienda `allowLocalBinding`. Colmena 0.9.6 lo deja abierto siempre.
5. **Red con intermediario.** Es la solución al límite de que un comando con red alcance los servicios del equipo. Colmena no la tiene en ninguna plataforma.
6. **`ps` y la terminal.** sandbox-runtime deja correr `/bin/ps` fuera del aislamiento, porque los servidores de lenguaje lo necesitan para saber si su proceso padre sigue vivo. Colmena no lo deja, para que `ps` no muestre el entorno de otros procesos. También niega mover el socket de tmux y escribir en la terminal con `TIOCSTI`; Colmena ya hace lo segundo.

## Lo que admiten que no resuelven

- En Linux, seccomp no puede filtrar sockets Unix por ruta, así que la opción `allowUnixSockets` no tiene efecto ahí (sandbox-runtime).
- En Windows, los programas que usan Schannel para TLS (`curl.exe`, `Invoke-WebRequest`, `dotnet restore`) no funcionan dentro del aislamiento (sandbox-runtime).
- Las rutas de lectura negadas se calculan al arrancar cada proceso, así que un archivo creado después sigue legible para un proceso que ya estaba corriendo (Codex en Windows).

## Plan para la 0.9.7

Se hacen los casos 1 a 4, comparando los nombres en minúsculas en macOS y con una prueba para cada caso en el Mac del CI. El caso 5, la red con intermediario, va en la versión siguiente, con su propia investigación del intermediario de sandbox-runtime. El caso 6 no se cambia: no se deja correr `ps` fuera del aislamiento.
