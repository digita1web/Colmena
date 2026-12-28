# Investigación: aislamiento de comandos

Fecha: 28 de diciembre de 2026. Para la 0.9.7.

## Proyectos estudiados

- **sandbox-runtime de Anthropic** (`@anthropic-ai/sandbox-runtime` 0.0.84, Apache-2.0). Se leyó el código publicado en npm, sobre todo `dist/sandbox/macos-sandbox-utils.js` y `sandbox-utils.js`, y su README. Aísla en macOS, Linux y Windows (este último en versión alfa).
- **Codex de OpenAI.** Se leyó su documentación de aislamiento en Windows y el código de su perfil de macOS: `codex-rs/sandboxing/src/seatbelt.rs`, `seatbelt_base_policy.sbpl` y `seatbelt_network_policy.sbpl`.
- **Gemini CLI de Google.** Se leyó su documentación (`docs/cli/sandbox.md`). En macOS usa perfiles Seatbelt; en Windows, niveles de integridad con `icacls`.

## Cómo lo resuelve cada uno

**macOS.** Los tres usan `/usr/bin/sandbox-exec` con un perfil Seatbelt armado para cada comando. sandbox-runtime tiene dos modos: negar todo y permitir lo necesario, o permitir todo y negar lo peligroso ("allow by default"). Colmena tomó la base del segundo modo en la 0.9.6.

**Windows.** Codex corre los comandos con usuarios de Windows aparte, permisos de carpetas y reglas de firewall, instalados con permisos de administrador. Su modo sin administrador usa un token restringido y tiene una separación de red más débil. sandbox-runtime hace algo parecido: un usuario `srt-sandbox`, un token de escritura restringida, ACL que se suman a las existentes y un filtro WFP en el firewall; también necesita una instalación única como administrador. Gemini cambia el nivel de integridad de las carpetas con `icacls`, y ese cambio queda puesto después de la sesión.

**Red.** sandbox-runtime no deja salir a ningún comando directo a la red. Todo pasa por un intermediario HTTP y SOCKS5 que corre fuera del aislamiento y solo deja pasar los dominios permitidos. Aun con un dominio permitido, rechaza `localhost`, las direcciones locales de enlace, las de metadatos de la nube y las del propio equipo. En Linux el comando no tiene red propia y llega al intermediario por un socket Unix montado adentro, con `socat`. En macOS el perfil solo deja conectar al puerto del intermediario.

## Casos borde que cubre sandbox-runtime y Colmena 0.9.6 no

1. **Mayúsculas en macOS.** El disco de un Mac no distingue mayúsculas, así que `.VSCODE` es la misma carpeta que `.vscode` para VS Code. sandbox-runtime compara en minúsculas (`normalizeCaseForComparison`, con el comentario sobre `.cLauDe/Settings.locaL.json`), pero solo en Linux y Windows: su perfil de macOS no lo hace, y el de Codex tampoco. Ninguno de los dos lo resuelve en macOS, así que primero hay que comprobar en un Mac si Seatbelt compara las rutas con o sin mayúsculas. Si no las distingue, no hay hueco; si las distingue, las reglas de nombres se escriben como expresiones que aceptan cualquier combinación (`[vV][sS]...`).
2. **Carpetas y archivos peligrosos a cualquier profundidad.** sandbox-runtime niega escribir `.vscode`, `.idea`, `.claude/commands` y `.claude/agents` en cualquier carpeta del proyecto. También `.gitconfig`, `.gitmodules`, `.bashrc`, `.bash_profile`, `.zshrc`, `.zprofile`, `.profile`, `.ripgreprc` y `.mcp.json`. Colmena solo protege los nombres de la raíz.
3. **Repositorios git anidados.** sandbox-runtime niega escribir `.git/hooks` y, salvo que se pida, `.git/config` en cualquier repositorio del proyecto. Colmena en Linux los aparta después del comando, pero en macOS solo avisa.
4. **Renombrar una carpeta que contiene algo protegido.** Si `sub/.git` es de solo lectura por su ruta, `mv sub otra` lo deja en `otra/.git`, donde la regla ya no lo alcanza. Codex lo explica en `seatbelt.rs` ("Renaming an allowed ancestor relocates its protected descendants past their pathname carveouts") y niega `file-write-unlink` sobre cada carpeta que contiene una ruta protegida; sandbox-runtime hace lo mismo con sus reglas que impiden mover. Colmena 0.9.6 tiene este hueco en macOS. Las reglas por nombre a cualquier profundidad (caso 2) no lo tienen, porque valen en cualquier lugar; las que dependen de una ruta fija sí.
5. **localhost.** En macOS, sandbox-runtime no deja usar puertos locales salvo que se encienda `allowLocalBinding`. Colmena 0.9.6 lo deja abierto siempre.
6. **Red con intermediario.** Es la solución al límite de que un comando con red alcance los servicios del equipo. Colmena no la tiene en ninguna plataforma.
7. **`ps` y la terminal.** sandbox-runtime deja correr `/bin/ps` fuera del aislamiento, porque los servidores de lenguaje lo necesitan para saber si su proceso padre sigue vivo. Colmena no lo deja, para que `ps` no muestre el entorno de otros procesos. También niega mover el socket de tmux y escribir en la terminal con `TIOCSTI`; Colmena ya hace lo segundo.

Otros detalles de Codex: para negar una carpeta protegida usa a la vez `literal` y `subpath`, porque según su comentario `subpath` solo deja crear la carpeta por primera vez. En las reglas de negación de Colmena la prueba en el Mac del CI mostró que `mkdir .vscode` sí queda negado, pero conviene agregar `literal` igual. Con red, Codex deja usar `com.apple.SecurityServer` para los certificados TLS; Colmena no, para que el llavero quede fuera, y hasta ahora `curl`, `git` y `npm` funcionaron sin él.

En Linux, sandbox-runtime busca con ripgrep los nombres peligrosos que ya existen a cualquier profundidad y los monta en solo lectura, hasta cierta profundidad. Los que un comando crea después no los cubre. Colmena aparta después del comando los que se crean en la raíz, y esa es la parte a extender.

## Lo que admiten que no resuelven

- En Linux, seccomp no puede filtrar sockets Unix por ruta, así que la opción `allowUnixSockets` no tiene efecto ahí (sandbox-runtime).
- En Windows, los programas que usan Schannel para TLS (`curl.exe`, `Invoke-WebRequest`, `dotnet restore`) no funcionan dentro del aislamiento (sandbox-runtime).
- Las rutas de lectura negadas se calculan al arrancar cada proceso, así que un archivo creado después sigue legible para un proceso que ya estaba corriendo (Codex en Windows).

## Plan para la 0.9.7

Primero, una prueba en el Mac del CI que diga si Seatbelt distingue mayúsculas (caso 1). Después se hacen los casos 1 a 5, cada uno con su prueba en el Mac del CI: nombres por expresión a cualquier profundidad, `.git/hooks` y `.git/config` de cualquier repositorio, negar renombrar las carpetas que contienen una ruta protegida, y `localhost` opcional. En Linux se extiende la limpieza posterior a los nombres en subcarpetas. El caso 6, la red con intermediario, va en la versión siguiente, con su propia investigación del intermediario de sandbox-runtime. El caso 7 no se cambia: no se deja correr `ps` fuera del aislamiento.
