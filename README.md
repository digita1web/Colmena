<p align="center">
  <img src="packages/vscode-ide-companion/resources/colmena_icon.svg" width="120" alt="Logo de Colmena: una abeja entre corchetes de código sobre una celda de panal"/>
</p>

<h1 align="center">Colmena</h1>

<p align="center">
  <strong>El agente de programación para DeepSeek, Claude, GPT y más que no entrega código sin probarlo.</strong><br/>
  En la terminal y en VS Code. En español. Gratis y de código abierto.
</p>

<p align="center">
  <a href="https://github.com/digita1web/Colmena/actions/workflows/ci.yml"><img src="https://github.com/digita1web/Colmena/actions/workflows/ci.yml/badge.svg" alt="CI"/></a>
  <a href="https://www.npmjs.com/package/@digita1web/colmena"><img src="https://img.shields.io/npm/v/@digita1web/colmena?label=npm" alt="Versión en npm"/></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licencia-Apache%202.0-blue" alt="Licencia Apache 2.0"/></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A5%2022-339933" alt="Node.js 22 o superior"/>
</p>

<p align="center">
  <a href="https://digita1web.github.io/Colmena/">Sitio web</a> ·
  <a href="docs/quickstart.md">Inicio rápido</a> ·
  <a href="docs/calidad.md">Cómo comprueba su trabajo</a> ·
  <a href="CHANGELOG.md">Cambios</a>
</p>

---

Un modelo puede escribir código que parece correcto y no funciona, y asegurar que terminó. Colmena no se queda con esa palabra: antes de cerrar una tarea comprueba que pasen las pruebas, el lint y los tipos de tu proyecto, revisa la seguridad de cada cambio y deja un informe de lo que verificó. Está hecha para los modelos de DeepSeek, así que usa el modelo rápido y barato para el trabajo de todos los días y el más fuerte solo donde un error cuesta caro.

<p align="center">
  <img src="docs/images/terminal.png" width="760" alt="Colmena en la terminal con sus colores miel: pantalla de bienvenida con el modelo deepseek-flash y el menú de comandos en español"/>
</p>

## Así se ve en VS Code

<table>
  <tr>
    <td width="50%"><img src="docs/images/vscode-chat.png" alt="Panel de Colmena en VS Code: arregla un error en src/carrito.js, escribe una prueba y corre npm test, que pasa 3 de 3"/></td>
    <td width="50%"><img src="docs/images/vscode-modos.png" alt="Menú de modos del panel: Preguntar, Automático y Plan, con Shift+Tab para cambiar"/></td>
  </tr>
  <tr>
    <td>Lee el código, lo arregla, escribe la prueba y corre <code>npm test</code> antes de decir que terminó. Abajo se ven el tiempo y el costo de la sesión, el contexto usado y el modelo.</td>
    <td>Tres modos: <b>Preguntar</b> pide permiso antes de cambiar algo, <b>Automático</b> sigue tus permisos y <b>Plan</b> propone un plan primero. <code>Shift+Tab</code> cambia de modo.</td>
  </tr>
</table>

<sub>Capturas de Colmena 0.9.3 sobre un proyecto de ejemplo. La terminal es Colmena tal como abre. En VS Code las herramientas y las pruebas corrieron de verdad, y las respuestas del modelo se fijaron de antemano para poder repetir la captura.</sub>

## Instalación

Necesitas Node.js 22 o superior y una [clave de la API de DeepSeek](https://platform.deepseek.com/api_keys).

```bash
npm install -g @digita1web/colmena
```

Crea `~/.colmena/settings.json` con tu clave:

```json
{
  "env": {
    "MODEL": "deepseek-flash",
    "BASE_URL": "https://api.deepseek.com",
    "API_KEY": "sk-..."
  }
}
```

Entra a la carpeta de tu proyecto y escribe `colmena`. Para revisar que todo quedó bien configurado: `colmena --doctor`.

**VS Code:** instálala desde el [Marketplace](https://marketplace.visualstudio.com/items?itemName=digita1web.colmena) (en VS Code, busca "Colmena" en Extensiones) o desde la terminal con `code --install-extension digita1web.colmena`. En Cursor, VSCodium y otros editores compatibles está en [Open VSX](https://open-vsx.org/extension/digita1web/colmena). El chat aparece con el ícono de la abeja y usa la misma configuración. También está el `.vsix` de cada [versión](https://github.com/digita1web/Colmena/releases/latest).

Para compilar desde el código, ver [Desarrollo](#desarrollo).

## Qué la hace distinta

**No da por terminado lo que no comprobó.** Cuando el agente edita código, no puede cerrar el turno hasta que las comprobaciones del proyecto pasen después de su último cambio; Colmena las detecta solas en `package.json`, pytest, ruff, cargo, go, Maven, Gradle, CMake, make y .NET. Si el código cambió sin ninguna prueba, le pide una.

**Revisa la seguridad de cada cambio.** Busca claves escritas en el código, comandos de terminal armados con texto variable en seis lenguajes y dependencias con vulnerabilidades conocidas, y obliga al agente a corregirlos.

**Comprueba en vez de inventar.** Antes de usar una librería, el agente puede consultar lo que tu proyecto tiene instalado: la versión exacta, qué funciones existen y cómo se usan, en JavaScript, TypeScript y Python. Si pregunta por una función que no existe, Colmena se lo dice y le sugiere las parecidas. Y cada vez que edita un archivo de TypeScript, recibe en el mismo paso los errores de tipos que esa edición introdujo, para corregirlos antes de seguir. Desde la 0.9.4.

**Comandos aislados.** En Linux y macOS, cada comando del agente corre dentro de un espacio aislado: no ve los archivos de claves de tu carpeta personal ni las variables de entorno que parecen secretos, solo escribe en el proyecto y no tiene internet salvo que lo pida. Lo que está dentro del propio proyecto, como un archivo `.env`, sí queda a la vista, y la detección de variables secretas se guía por sus nombres y valores, así que no es infalible. Salir del aislamiento siempre te pregunta. Desde la 0.9.4 en Linux y la 0.9.6 en macOS; en Windows, dentro de WSL.

**Un proyecto ajeno no ejecuta nada sin tu permiso.** Un repositorio que clonas puede traer su propia configuración, pero los servidores, scripts, hooks y variables que arrancarían programas esperan a que confíes en él, igual que lo que aflojaría una protección o elegiría un modelo caro. Colmena nunca carga ni ejecuta por su cuenta código de la carpeta abierta. La 0.9.6 cerró además todos los hallazgos de una auditoría de seguridad externa y de tres revisiones adversariales propias.

**Otro agente revisa, con un modelo más fuerte.** Los cambios grandes los revisa otro agente que no vio la conversación, con `deepseek-v4-pro`. El mismo modelo planea las tareas grandes cuando el agente lo pide y busca la causa de una prueba que sigue fallando. Esos subagentes son de solo lectura, y Colmena deshace lo que intenten cambiar. Desde la 0.9.4 también trabajan en segundo plano, como en Claude Code: el agente sigue avanzando mientras ellos revisan o exploran, y recibe sus respuestas antes de terminar.

**Hooks y subagentes a tu medida.** Los hooks corren comandos tuyos en momentos fijos, por ejemplo formatear cada archivo que el agente edita o frenar un comando peligroso antes de que corra. Los subagentes personalizados son revisores o exploradores con tus propias instrucciones y su modelo, en `.colmena/agents/`. Los dos usan el formato de Claude Code. Desde la 0.9.6.

**Subagentes que editan, en paralelo.** Para un trabajo que se reparte en partes independientes, el agente le da cada parte a un subagente que la hace él mismo, con tus permisos, el aislamiento y las mismas revisiones de calidad. En segundo plano, cada uno trabaja en su propia copia del proyecto y Colmena junta los cambios al final; si dos tocaron las mismas líneas, no aplica nada y te avisa. Cuando un subagente necesita permiso, la pregunta te llega con su nombre. Desde la 0.9.8.

**Modelos en tu equipo.** `colmena --local` (o el engranaje de VS Code) encuentra Ollama o LM Studio y usa su modelo: nada sale de tu equipo y no pagas por pedido. Colmena avisa si el modelo no sabe usar herramientas o si su contexto no alcanza para sus instrucciones, un problema que con Ollama pasa por defecto y nadie avisa. Desde la 0.9.9.

**Modo privado.** Con `/privacidad`, antes de que un pedido salga de tu equipo Colmena cambia tus datos personales por marcas: tu usuario, tu carpeta, tu nombre, tus correos, tus claves y los términos que agregues. La respuesta vuelve con lo real antes de mostrarse o ejecutarse. Sirve igual con la API que con un modelo local, y no rompe la caché de DeepSeek. También puede esconder tu IP con Tor, configurado con clics desde el engranaje. Paso a paso en la [guía del modo privado](docs/guia-modo-privado.md). Desde la 0.9.9.

**Ajustes en VS Code sin editar archivos.** El engranaje del panel abre una página con el modelo, los permisos, la calidad, el aislamiento, los conectores y más. Cada ajuste dice cuál es el valor recomendado y qué activa, y las opciones que bajan la protección muestran una advertencia. Desde la 0.9.8.

**Corrige los fallos conocidos de DeepSeek.** Frena los bucles en que a veces cae en sesiones largas, rescata las llamadas a herramientas que escribe como texto y no reenvía las mal formadas, que romperían la conversación. Desde la 0.9.7.

**Un informe de cada tarea.** Cada tarea deja un informe en Markdown y JSON con lo que se comprobó, lo que encontraron las revisiones y un veredicto, ordenado según la norma ISO/IEC 25010:2023. Sirve como evidencia, pero no es una certificación.

**DeepSeek u otros modelos.** Está pensada para DeepSeek, pero con OpenRouter también trabaja con Claude, GPT, Gemini y muchos más, y cada subagente puede usar uno distinto. Conectarse es un botón: se abre el navegador, inicias sesión y la clave llega sola, sin copiarla. Desde la 0.9.5.

**Gasta menos.** Recorta las salidas largas, deja de reenviar las viejas sin romper la caché de DeepSeek y compacta la conversación a tiempo. `/consumo` y `/contexto` muestran los tokens, la caché y el costo de la sesión. Las herramientas de los conectores van en una biblioteca que el modelo consulta con `ToolSearch`, como en Codex: la lista de herramientas no cambia en toda la conversación, y así DeepSeek no vuelve a cobrarla entera cuando un conector se conecta (en una conversación larga, ese pedido costaba unas 30 veces más). Desde la 0.9.7.

**En español.** La interfaz, la ayuda, los mensajes y la documentación están en español, con inglés disponible (`COLMENA_LANGUAGE=en`).

**Privada.** No envía reportes de uso. Tu código solo sale de tu equipo en las peticiones al modelo que configuras.

Las mediciones que respaldan estas decisiones, con su costo, están en [`bench/results/`](bench/results/).

## Conectores (MCP)

Colmena se conecta a herramientas externas con el estándar MCP. Escribe `/conectores` para agregar con Enter conectores oficiales verificados: GitHub, Supabase, Cloudflare, Vercel, Sentry, Linear, Notion, Stripe, Context7 y otros, o para buscar cualquier servidor en el registro oficial. Los que piden iniciar sesión se autorizan con el navegador, y el token queda guardado de forma privada.

Un conector no actúa en tu cuenta sin avisar: Colmena usa sin preguntar las herramientas que solo leen y te pide permiso antes de las que pueden crear, cambiar o borrar algo. Desde `/mcp` cierras la sesión de un conector o lo quitas, y `colmena --doctor` muestra cómo está configurado cada uno.

También se configuran a mano, locales con un comando o remotos con su dirección:

```json
{
  "mcpServers": {
    "deepwiki": { "url": "https://mcp.deepwiki.com/mcp" }
  }
}
```

La guía completa está en [docs/mcp.md](docs/mcp.md).

## Comandos principales

| Comando | Qué hace |
|---|---|
| `/plan` | Modo plan: el agente planea contigo antes de tocar código |
| `/consumo`, `/contexto` | Tokens, caché y costo de la sesión; qué ocupa el contexto |
| `/ajustes`, `/model` | Modelo, pensamiento, compactación y poda |
| `/conectores` | Agrega conectores: GitHub, Supabase, Cloudflare y más |
| `/mcp` | Servidores MCP: estado, herramientas e inicio de sesión |
| `/new`, `/resume`, `/fork` | Conversación nueva, retomar una anterior o copiar la actual |
| `/undo` | Devuelve el código, la conversación o los dos a un punto anterior (no deshace lo que cambiaron los comandos) |

Escribe `/` dentro de Colmena para ver todos.

## Documentación

| Tema | Documento |
|---|---|
| Primeros pasos | [Inicio rápido](docs/quickstart.md) |
| Calidad y seguridad | [Cómo comprueba Colmena su trabajo](docs/calidad.md) |
| Configuración | [Todas las opciones](docs/configuration.md) |
| Permisos | [Qué puede hacer el agente sin preguntar](docs/permission.md) |
| Conectores | [MCP](docs/mcp.md) |
| Modo plan | [Planear antes de implementar](docs/plan-mode.md) |
| Skills | [Flujos de trabajo reutilizables](docs/agent-skills.md) |
| Instrucciones del proyecto | [AGENTS.md](docs/agents-md.md) |
| Avisos | [Notificaciones al terminar](docs/notify.md) |
| Hooks | [Comandos que corren solos en cada paso](docs/hooks.md) |
| Subagentes personalizados | [Revisores y exploradores con tus instrucciones](docs/calidad.md#subagentes-personalizados) |
| Arquitectura | [Cómo está hecha](docs/architecture.md) |
| Hoja de ruta | [Lo que viene](docs/hoja-de-ruta.md) |
| Privacidad | [Qué pasa con tus datos](docs/privacidad.md) |
| Términos | [Términos de uso](docs/terminos.md) |

La documentación también está en inglés: cada archivo tiene su versión `_en.md`.

## Desarrollo

```bash
git clone https://github.com/digita1web/Colmena.git
cd Colmena
npm ci && npm run generate && npm run build
cd packages/cli && npm link     # deja el comando colmena disponible
```

```bash
npm run check          # tipos, lint y formato
npm test               # pruebas de los tres paquetes
npm run build:vscode   # empaqueta la extensión de VS Code
```

El código está en tres paquetes: `packages/core` (el agente), `packages/cli` (la terminal) y `packages/vscode-ide-companion` (la extensión). Las pruebas corren en inglés (`COLMENA_LANGUAGE=en`). Cómo se publica una versión está en [docs/publicar.md](docs/publicar.md).

Si encuentras un error o tienes una idea, abre un [issue](https://github.com/digita1web/Colmena/issues).

## Licencia

Colmena se distribuye bajo la [licencia Apache 2.0](LICENSE). Las versiones publicadas hasta el 24 de diciembre de 2026 (commit `f954efa`) siguen disponibles bajo MIT. Parte del código viene de [Deep Code](https://github.com/lessweb/deepcode-cli) y conserva su aviso MIT; ese aviso, las licencias de las skills de terceros y las de las librerías incluidas están en [NOTICE](NOTICE). El nombre y el logo de Colmena no se licencian con el código. Ver también los [términos de uso](docs/terminos.md) y la [privacidad](docs/privacidad.md).
