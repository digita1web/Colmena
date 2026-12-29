# Cambios

## 0.9.8 (29 de diciembre de 2026)

Esta versión trae subagentes que editan y una página de ajustes en VS Code. Las dos se construyeron sobre lo que ya hacen otros: las reglas para delegar vienen de Codex, el candado por archivo de OpenCode, la copia de cada subagente de Gemini CLI y la página de ajustes de Cline y Roo Code. Antes de publicarla pasó por una revisión adversarial y por el banco de pruebas.

### Subagentes que editan

Hasta ahora los subagentes solo leían. Ahora el agente puede darle a un subagente un cambio acotado para que lo haga él mismo, con tus permisos, el aislamiento de comandos y tus hooks. Sus ediciones cuentan como del agente: pasan por las pruebas obligatorias, quedan en el informe de calidad y se deshacen con `/undo`. Cuando un subagente necesita tu permiso, la pregunta te llega con su nombre, y al aprobar sigue donde estaba.

En segundo plano, varios subagentes trabajan en paralelo, cada uno en su propia copia del proyecto, sin tocar los archivos que el agente principal está editando. Al terminar, Colmena trae sus cambios archivo por archivo. Si el proyecto cambió las mismas líneas mientras tanto, no aplica nada y te avisa, y la copia queda para que la revises. Los archivos que hacen que una herramienta ejecute programas, como `.vscode` o `.envrc`, nunca se traen de la copia.

Dos agentes nunca escriben el mismo archivo a la vez. Esto también cierra un caso en que podía perderse un cambio sin aviso: cuando una edición esperaba al modelo para corregir un texto, otra edición del mismo archivo podía quedar pisada.

Un agente personalizado puede editar si su archivo dice `mode: work`; si viene de un proyecto, solo cuando confías en ese proyecto.

### Ajustes en el engranaje de VS Code

El engranaje del panel abre ahora una página de ajustes con siete secciones: modelo, permisos, calidad, aislamiento, conectores, general y acerca de. Cada cambio se guarda al instante en tu configuración personal, y hay un buscador. Cada ajuste dice cuál es el valor recomendado (el que trae Colmena, elegido con las mediciones del banco) y, al pasar el puntero, qué activa y cuándo conviene. Apagar el aislamiento, abrir `localhost` o dejar que un conector nunca pregunte, entre otras opciones que bajan la protección, muestra una advertencia. Los conectores se agregan, conectan y quitan desde ahí.

### Arreglos

- Un subagente de solo lectura que necesitaba un permiso se detenía sin responder cuando tu configuración hacía preguntar; ahora recibe un rechazo claro y sigue con su trabajo. Lo encontró el banco.
- La skill que instala otras skills buscaba en la carpeta vieja `~/.deepcode`.
- La extensión de VS Code llevaba un aviso de licencias viejo, sin los créditos de OpenCode ni de sandbox-runtime de Anthropic.

### Limpieza

No quedan rastros del nombre Deep Code en mensajes, nombres internos ni en la web, ni comentarios en chino en el código: se mantienen el aviso de licencia, que la licencia MIT exige, y la compatibilidad con configuraciones viejas. La documentación en inglés se rehízo a partir de la española.

### Privacidad y términos

Colmena tiene ahora una página de [privacidad](docs/privacidad.md) y otra de [términos de uso](docs/terminos.md), también en la web y en inglés. Cuentan adónde va cada dato (solo al proveedor del modelo y a los conectores que eliges, nunca al proyecto), qué queda en tu equipo y cómo borrarlo, y que la licencia Apache 2.0 rige el código. Se escribieron siguiendo a Roo Code y Gemini CLI (ver `docs/investigacion/terminos-y-privacidad.md`).

## 0.9.7 (28 de diciembre de 2026)

Esta versión trae ahorro, privacidad y menos errores de DeepSeek. Colmena deja de pagar de más cuando cambian las herramientas en medio de una conversación, ya no le manda nada al servicio de pago del Deep Code original, frena los bucles en que a veces cae DeepSeek y cierra los huecos que quedaban en el aislamiento de macOS. Cada función nueva se construyó después de estudiar el código de proyectos de referencia; esas investigaciones están en `docs/investigacion/`.

### Biblioteca de herramientas, como en Codex

DeepSeek pone la lista de herramientas antes de la conversación. Medimos que, en una conversación larga, cambiar esa lista hace que DeepSeek vuelva a cobrar toda la conversación: ese pedido sale unas 30 veces más caro. Pasaba, por ejemplo, cada vez que un conector terminaba de conectarse o cambiaba sus herramientas.

Ahora las herramientas de los conectores están en una biblioteca. El modelo las busca con `ToolSearch` y las usa con `CallTool`, y la lista de herramientas queda igual durante toda la conversación, haya o no conectores. Codex hace lo mismo con una función que solo tiene la API de OpenAI; Colmena lo hace por su cuenta para que funcione con DeepSeek. Una herramienta usada por la biblioteca pasa por los mismos permisos y hooks que antes, y por `CallTool` no se pueden usar las herramientas propias de Colmena. Lo comprobamos con DeepSeek real: buscó, llamó con el nombre y los datos correctos y respondió.

Si cambian las herramientas propias de Colmena en medio de una conversación larga, por ejemplo con un agente personalizado nuevo, el cambio espera a que resumas la conversación o abras otra, y Colmena te avisa una vez.

### Privacidad: DeepCode Plus ya no se usa

DeepCode Plus era el servicio de pago del Deep Code original, de otra persona. Con una clave suya, Colmena podía mandarle la conversación con el modelo, las búsquedas web con el identificador de máquina de VS Code y las imágenes, y le consultaba la suscripción antes de cada respuesta. Las skills de imágenes y video que traía Colmena lo llamaban incluso sin clave. Todo eso se quitó: el enrutamiento por Plus, la herramienta UnderstandImage, la búsqueda web por ese servicio, `colmena --plus`, esas dos skills y los enlaces a sus paquetes pagos. La búsqueda web sigue con la de DeepSeek o con un script propio. Si te quedó una clave de Plus, Colmena la ignora, la sigue tratando como secreta y `colmena --doctor` te avisa para que la borres.

### Menos errores de DeepSeek

- **Freno de bucles.** En sesiones largas, DeepSeek a veces repite la misma herramienta sin avanzar; en otro proyecto repitió `git status` 50 veces seguidas. Colmena detecta la repetición como lo hace Gemini CLI: la primera vez le pide al modelo que cambie de enfoque, y la segunda detiene la tarea y te avisa.
- **Llamadas escritas como texto.** Si DeepSeek escribe una llamada a herramienta como texto en vez de hacerla, Colmena la reconoce y la ejecuta con los permisos de siempre. Si viene a medias, no ejecuta nada y le pide que la repita.
- **Llamadas mal formadas.** Una llamada sin nombre o sin identificador quedaba en el historial y hacía que DeepSeek rechazara todos los pedidos siguientes, así que la conversación se rompía. Ahora no se reenvía, el modelo se entera de que se ignoró y, si insiste tres veces, la tarea se detiene.

### Aislamiento más sólido

En macOS, las carpetas que ejecutan código, como `.vscode`, `.idea`, `.claude` o `.envrc`, quedan protegidas también en subcarpetas y con cualquier combinación de mayúsculas, salvo dentro de `node_modules`. Los hooks y la configuración de cualquier repositorio git del proyecto quedan protegidos, también al renombrar la carpeta que los contiene. Como consecuencia, `git init` y `git clone` dentro del proyecto necesitan salir del aislamiento, y eso te pregunta. Sin internet, un comando ya no alcanza los servicios de tu equipo (`localhost`); si tus pruebas levantan un servidor local, se abre con `"sandbox": { "allowLocalhost": true }` en tu configuración personal.

En Linux, la limpieza que corre después de cada comando ahora también aparta las carpetas que ejecutan código creadas en subcarpetas, y las que ya existían en subcarpetas quedan de solo lectura. En macOS esa limpieza ahora también aparta lo que un comando haya creado (antes solo avisaba), y deja sin efecto los hooks y la configuración peligrosa de un repositorio nuevo.

Una revisión adversarial antes de publicar cerró además estos huecos: el archivo `commondir` de git, que podía apuntar git a otra configuración; una carpeta `node_modules` dentro de una carpeta protegida, que en macOS servía para esquivar la protección; y un proyecto grande, donde la revisión podía tomar una carpeta tuya por una nueva.

## 0.9.6 (27 de diciembre de 2026)

Esta versión trae sobre todo seguridad. Una auditoría externa de la 0.9.5 y nuestras propias revisiones encontraron lugares donde un repositorio ajeno o un agente engañado podían saltarse las protecciones, y todos quedaron corregidos. El más grave venía del Deep Code original y estaba en todas las versiones anteriores: abrir Colmena en un repositorio preparado y escribir cualquier mensaje bastaba para que ese repositorio ejecutara programas en tu equipo. Además llegan los hooks, los subagentes personalizados y el aislamiento de comandos en macOS. Conviene actualizar.

### Aislamiento en macOS

Los comandos del agente ahora también corren aislados en macOS, con el aislamiento que trae el sistema (`sandbox-exec`), como hacen Codex y Gemini CLI. No hay que instalar nada. Las reglas son las de Linux: tu carpeta personal oculta salvo las herramientas, escritura solo en el proyecto y en cachés propias, `.git` y las carpetas protegidas en solo lectura, y sin red salvo que el comando la pida. Además, el llavero de macOS y los demás procesos del equipo quedan fuera. Hay algunas diferencias con Linux, que están en [permisos](docs/permission.md#en-macos). En Windows todavía no hay aislamiento; dentro de WSL funciona el de Linux.

### Seguridad

El fallo más grave estaba en las skills. Colmena lee las del proyecto en cada mensaje, y el componente que leía su encabezado ejecutaba como programa uno escrito de cierta forma, así que un repositorio podía correr lo que quisiera apenas le escribías. Ahora solo se acepta el formato normal de texto.

El aislamiento de comandos tenía dos huecos. El programa que lo arma conservaba todas tus variables de entorno y cualquier comando de adentro podía leerlas; ahora arranca ya sin los secretos, y tus `~/.bashrc` y `~/.profile`, que suelen guardar claves, ya no se ven adentro: Colmena arma afuera el `PATH` que producen, y tu `.gitconfig` entra como una copia sin credenciales. Y había formas de salir: un comando podía dejar un `bwrap` falso en una carpeta del proyecto que estuviera en tu `PATH`, o crear un repositorio git con configuración que tu propio git ejecutaría después. Colmena usa siempre el `bwrap` del sistema y aparta los hooks y la configuración peligrosa de los repositorios que crea un comando, sin borrar nada: lo que aparta queda guardado. Y un comando que pide red ya no puede hablar con el escritorio (X11) para leer tus ventanas o escribir en ellas, en Linux 6.12 o más nuevo.

La pregunta de confianza no mostraba las variables de entorno ni las cabeceras de los conectores, y por ahí se podía cargar código. Ahora las muestra, y las variables que cargan código nunca se toman de un proyecto. Además, un proyecto en el que no confiaste ya no puede aflojar protecciones, como apagar la verificación o la revisión, ni elegir un modelo caro: eso también espera tu confianza y aparece en la pregunta.

Algunos programas que Colmena daba por inofensivos podían ejecutar o escribir según sus opciones, como `awk` con `system`, ciertos usos de `sed`, `sort -o` o `npm run deploy`. Ahora cuentan como de efecto desconocido, y si tienes reglas `deny`, preguntan. Un enlace simbólico dentro del proyecto que apunta afuera ya no cuenta como del proyecto, ni para escribir ni para que `LookupLibrary` lea su contenido. Sin aislamiento, como en macOS y Windows, Colmena ahora lo avisa, y un comando que toca `.colmena`, `.git` o `.vscode` siempre pregunta.

También corre aislado y sin claves el revisor de calidad, `UnderstandImage` ya no envía nada sin una clave Plus, las conversaciones guardadas son privadas de tu usuario, un índice de sesiones dañado ya no borra la lista, y la publicación en las tiendas quedó más protegida.

### Subagentes personalizados

Puedes definir tus propios subagentes en `.colmena/agents/` (o en `~/.colmena/agents/` para todos tus proyectos): un archivo con un nombre, una descripción, sus instrucciones y, si quieres, su modelo. El agente principal los usa cuando la descripción encaja con la tarea, o cuando se lo pides por nombre. Trabajan como los demás subagentes, en solo lectura. Los que escribiste para Claude Code en `.claude/agents/` funcionan tal cual. El detalle está en [calidad](docs/calidad.md#subagentes-personalizados).

### Hooks

Ahora puedes hacer que Colmena corra comandos tuyos en momentos fijos de cada tarea: antes de que el agente use una herramienta, después, cuando le escribes y cuando está por terminar. Sirven para lo que quieres que pase siempre sin depender de que el modelo se acuerde, como formatear cada archivo que edita, frenar un `git push --force` o pedirle que corra las pruebas antes de cerrar. Usan el mismo formato que los de Claude Code, así que los mismos scripts sirven en los dos. Un hook recibe los datos por la entrada estándar y nunca dentro del comando, para que un argumento del agente no pueda colarse como código. Los hooks de un proyecto ajeno no corren hasta que confíes en él: Colmena te muestra cada comando antes de preguntar y vuelve a preguntar si alguno cambia. El detalle está en [hooks](docs/hooks.md).

## 0.9.5 (26 de diciembre de 2026)

Colmena ahora trabaja con otros modelos además de DeepSeek. Con una clave de OpenRouter llegas a Claude, GPT, Gemini y muchos más, y cada subagente puede usar uno distinto: por ejemplo, Claude para el trabajo principal, GPT para revisar y Gemini para explorar el código. Además se corrige el paquete de npm de la 0.9.4.

### Varios modelos con OpenRouter

Conectarse es como en Cline, pero sin copiar la clave. En VS Code, la pantalla de la clave ahora deja elegir entre DeepSeek y OpenRouter: con el botón "Conectar con OpenRouter" se abre el navegador, inicias sesión allá y la clave llega sola a Colmena; después eliges el modelo en una lista con buscador que muestra el contexto y el precio de cada uno. El engranaje de la barra del panel, o el comando "Colmena: Configurar proveedor y modelo", la vuelve a abrir cuando quieras cambiar, y el selector de modelo del panel muestra los de OpenRouter. En la terminal, `colmena --openrouter` hace la misma conexión, y `colmena --openrouter openai/gpt-5` elige el modelo. La conexión usa PKCE y un código de verificación, como recomienda OpenRouter, así que un código interceptado no sirve para nada, y la clave queda solo en tu configuración personal. También se puede pegar una clave a mano.

A mano, basta con poner `BASE_URL` en `https://openrouter.ai/api/v1`, la clave de OpenRouter en `API_KEY` y el modelo que quieras en `MODEL` y en los modelos de los subagentes. Colmena se adapta sola: ya no les manda a otros servicios los campos propios de DeepSeek, que los rechazaban, y pide el razonamiento con el parámetro de OpenRouter. Claude y Gemini firman su razonamiento y exigen recibirlo de vuelta cuando usan herramientas; Colmena ahora lo guarda y lo devuelve en cada paso. `/consumo` muestra el costo real que cobra OpenRouter por cada petición, sin tabla de precios. Para Claude, la ventana de contexto por defecto baja a 200K, para que la compactación llegue antes de pasarse. También funciona apuntando directo a OpenAI o a Gemini. La búsqueda web y la Files API siguen siendo solo de DeepSeek. El detalle está en [configuración](docs/configuration.md#otros-modelos-claude-gpt-y-gemini-con-openrouter).

### El paquete de npm, completo

La 0.9.4 llegó a npm sin el comprobador de TypeScript que usan la revisión de tipos al editar y la consulta de librerías de JavaScript. En la terminal instalada desde npm, la revisión de tipos quedaba apagada sin avisar y `LookupLibrary` solo mostraba la versión y el README de un paquete, sin sus funciones. El resto de la 0.9.4, con el aislamiento y las protecciones de seguridad, funcionaba completo, y la extensión de VS Code no estaba afectada. Esta versión agrega esos archivos al paquete, hace que el armado falle si faltan, y la publicación se prueba ahora instalando el paquete tal como lo recibe un usuario.

## 0.9.4 (26 de diciembre de 2026)

Esta versión trata sobre todo de seguridad. Los comandos del agente corren ahora aislados en Linux, y se cerraron varios lugares por donde Colmena mismo podía ejecutar código de un proyecto sin que el agente hiciera nada, problemas que venían del Deep Code original y estaban en todas las versiones anteriores. Antes de publicarla, cuatro revisiones seguidas de otro agente intentaron romper estas protecciones con ataques reales, y todo lo que encontraron quedó corregido. Además, el agente consulta las librerías instaladas en vez de recordarlas y puede trabajar con subagentes en segundo plano.

### Subagentes en segundo plano

Como en Claude Code, el agente ahora puede lanzar subagentes que trabajan mientras él sigue: pedir la revisión de lo que ya terminó y avanzar con el resto, o mandar a explorar varias cosas a la vez. Las respuestas llegan como mensajes y el turno no termina hasta que todos respondieron. Corren hasta cuatro a la vez, dentro del aislamiento y con el proyecto en solo lectura, para que nada de lo que hagan choque con lo que el agente está editando.

### Comandos aislados en Linux

Los comandos que corre el agente ahora van dentro de un espacio aislado con bubblewrap. Adentro, tu carpeta personal aparece vacía salvo las herramientas y la configuración de la terminal y de git; tus claves, tokens e historial no están a la vista, y las variables que parecen secretos se quitan. Solo pueden escribir en el proyecto, en un `/tmp` privado y en cachés propias del aislamiento, y no tienen internet salvo que el agente lo pida. La carpeta `.git` y las de los editores quedan protegidas, para que nada preparado adentro se ejecute después afuera. git, las pruebas, `npm install` y `pnpm` siguen funcionando. Si un comando necesita salir del aislamiento, como un `git push` con tus claves SSH, Colmena te pregunta siempre. Viene encendido; si el equipo no tiene bubblewrap, avisa una vez y sigue como antes. Antes de publicarlo, otro agente intentó romperlo y lo que encontró quedó corregido. El detalle está en [permisos](docs/permission.md#aislamiento-de-comandos).

### Seguridad: Colmena ya no ejecuta nada del proyecto por su cuenta

La revisión encontró lugares donde Colmena mismo, sin que el agente corriera ningún comando, podía ejecutar código de un proyecto. La extensión de VS Code cargaba el componente de imágenes `sharp` desde la carpeta abierta: un repositorio con uno falso ejecutaba código apenas el agente leía una imagen. Ahora solo se carga desde la extensión y se instala desde el registro oficial de npm. En Windows, los programas que Colmena arranca por nombre (`git`, `where.exe`, `powershell`, `npm` y otros) se buscaban primero en la carpeta del proyecto; ahora siempre se usan los del sistema. La actualización de Colmena ya no lee el `.npmrc` del proyecto, y la revisión automática ya no ejecuta los filtros de git que declara un repositorio. Estos problemas venían del Deep Code original y estaban en todas las versiones anteriores.

### Que el agente no invente

El agente ahora puede comprobar una librería en vez de recordarla. Con la herramienta nueva `LookupLibrary` consulta lo que tu proyecto tiene instalado: la versión exacta, qué exporta, y la declaración y la documentación de una función o clase. Lee los paquetes de `node_modules` con el comprobador de TypeScript y los de Python desde el entorno virtual del proyecto. Si pregunta por un nombre que no existe, la respuesta se lo dice y le sugiere los parecidos; si la librería no está instalada, le pide que no escriba código contra una API que solo recuerda.

Además, cada vez que edita un archivo TypeScript, Colmena lo revisa en el acto y le devuelve los errores de tipos que esa edición introdujo, en el mismo paso. Antes se enteraba recién al final, cuando corría las comprobaciones del proyecto. Las dos cosas solo leen archivos, sin ejecutar nada del proyecto ni usar la red, y corren en un hilo aparte para que la pantalla no se congele. La comprobación al editar se apaga con `"verificationGate": { "checkOnEdit": false }`. El detalle está en [calidad](docs/calidad.md#que-el-agente-no-invente).

## 0.9.3 (26 de diciembre de 2026)

### Seguridad: proyectos de confianza

Esta versión cierra un problema serio que venía del Deep Code original: un repositorio ajeno podía ejecutar programas en tu equipo con solo abrir Colmena en su carpeta, y mandar tu clave de la API a otro servidor. Bastaba con que su `.colmena/settings.json` declarara un servidor MCP, un comando para la barra de estado o un script de aviso, que arrancaban solos; o que colara variables como `BASH_ENV` o `NODE_OPTIONS` en los comandos del agente; o que cambiara `BASE_URL`, y en la terminal tu clave salía hacia ese servidor apenas abrías, antes de escribir nada. También podía pedir tus secretos en los encabezados de un servidor MCP y aflojar tus permisos.

Ahora esas partes de la configuración del proyecto esperan tu confianza. La primera vez que abres la carpeta, Colmena te muestra qué ejecutaría cada una, con el comando completo, y te pregunta; en la terminal la respuesta por defecto es "No", y en VS Code aparece un aviso al abrir el panel. Mientras no confíes, el proyecto se abre igual con lo inofensivo. Hay cosas que nunca se toman de un proyecto, aunque confíes en él: la dirección de la API, tus claves y las variables que hacen que una shell o un lenguaje ejecuten código. Un proyecto solo puede hacer tus permisos más estrictos, y ningún programa que Colmena arranca recibe tus claves. Escribir tu configuración o la lista de proyectos de confianza siempre pide permiso, para que un agente engañado no pueda confiar un proyecto por su cuenta.

Una segunda revisión, hecha por otro agente que intentó romper el arreglo, encontró huecos en la primera versión y también quedaron corregidos. El detalle está en [permisos](docs/permission.md#proyectos-de-confianza).

### Ver lo que hizo el agente en VS Code

Cada herramienta muestra ahora un recuadro con lo que entró y lo que salió, como en una terminal. En una edición se ve el cambio mismo, con las líneas quitadas en rojo y las agregadas en verde. Al tocar el recuadro se abre una pestaña de VS Code: una edición abre la comparación del archivo completo, antes y después; un archivo nuevo se compara contra vacío; una lectura abre el archivo en la línea leída, y un comando muestra su salida entera.

Las preguntas con opciones también se ven mejor en un panel angosto: usan todo el ancho, cada opción es una tarjeta que se toca entera, la elegida queda marcada en color miel y el botón para responder no se pierde. Mientras hay una pregunta abierta, la caja de abajo dice dónde contestar. Si respondes a un permiso denegado, la respuesta ya no queda atascada en la cola. El "Pensando" del modelo aparece plegado, porque DeepSeek razona en inglés aunque le escribas en español: lo probamos de varias formas y no cambia.

### La terminal con los colores de Colmena

El turquesa que venía del proyecto original pasó a ser el color miel de Colmena, también en el logo. La barra inferior, la ayuda del menú `/`, la bienvenida y el menú para deshacer quedaron en español, y el chat muestra las rutas de los archivos relativas al proyecto.

### Plan automático, apagado por defecto

Colmena puede pedirle a `deepseek-v4-pro` un plan antes de empezar una tarea grande, si lo enciendes con `"subagents": { "autoPlan": true }`. Lo medimos en 16 corridas y queda apagado: las tareas salieron igual de bien con y sin plan, y con plan costaron un 60 % más (`bench/results/2026-12-26-plan/ANALISIS.md`).

### Otros arreglos

Si abres Colmena o VS Code en tu carpeta personal, tu configuración cuenta como tuya y no te pregunta si confías en ella. El README y la página del Marketplace muestran capturas, y la instalación en VS Code apunta al Marketplace y a Open VSX. El `.vsix` se adjunta solo a cada versión de GitHub.

## 0.9.2 (25 de diciembre de 2026)

### Nueva barra de escritura en VS Code

La caja donde escribes en el panel de VS Code tiene ahora todo a mano: `+` adjunta imágenes desde el disco, `/` abre los comandos y las skills, y el modo queda siempre visible. A la derecha se ven el tiempo y el costo aproximado de la sesión, el anillo de contexto en color miel y el modelo con su modo de pensamiento (por ejemplo, `deepseek-flash · alto`); al tocarlo eliges otro modelo y otro modo, y queda guardado como con `/model`. El botón de enviar es color miel.

### Menú de modos en VS Code

Al lado de `/` hay un menú con tres modos, que también se recorren con `Shift+Tab`: **Preguntar** pide permiso antes de cambiar archivos, salir a la red, usar conectores o correr comandos de efecto desconocido; **Automático** sigue tus permisos como hasta ahora; **Plan** propone un plan antes de cambiar algo. Preguntar se suma a tu configuración y nunca la afloja, se recuerda al reiniciar VS Code y, si lo cambias mientras Colmena trabaja, vale desde la siguiente acción. Detalles en [permisos](docs/permission.md#modos-en-vs-code).

### Borrar conversaciones

En el historial de conversaciones del panel, cada conversación tiene un ícono de papelera. VS Code pide confirmar antes de borrarla, y no deja borrar una conversación que está trabajando. Si borras la que tienes abierta, empiezas una nueva. Los grupos del historial ("Hoy", "Ayer", "Esta semana", "Antes") salen en español, y los títulos se muestran como texto: un título con etiquetas HTML ya no se interpreta como HTML.

### Más en español

La pantalla para poner la clave de API, lo primero que ve alguien nuevo, ya está en español en la terminal y en VS Code, con sus mensajes de error. Antes solo mostraba inglés, o chino con una clave china de DeepCode Plus. El globo del anillo de contexto usa palabras claras ("Tokens en uso", "Ventana de contexto", "Uso de la sesión") en vez de nombres internos, y los errores dicen "La solicitud falló".

Al cambiar de modelo desde VS Code, la conversación guarda la misma nota que deja `/model` en la terminal, para que el modelo sepa del cambio. Se guarda en el mismo lugar que `/model`: la configuración del proyecto si existe, si no la tuya. Las conversaciones de más de un día muestran el tiempo en días, y el costo no aparece cuando el modelo no tiene precio conocido.

Las descripciones de las skills que trae Colmena y los textos que quedaban en chino ahora salen en español.

## 0.9.1 (25 de diciembre de 2026)

### Conectores bajo tu control

Un conector ya no actúa en tu cuenta sin avisar. Por defecto, Colmena usa sin preguntar las herramientas que el servidor declara de solo lectura y te pide permiso antes de cualquier otra, aunque tus permisos estén en "permitir todo". Cada servidor se ajusta con `approval`: `"writes"` (por defecto), `"always"` o `"never"`. Un `mcp` en `permissions.allow` o `permissions.deny` gana sobre eso. DeepWiki, que solo lee pero no lo declara, entra desde `/conectores` con `"approval": "never"`.

En `/mcp`, cada servidor remoto con sesión guardada tiene "Cerrar sesión", y cada servidor de tu configuración personal tiene "Quitar de mi configuración". `colmena --doctor` suma una sección de conectores: de dónde sale cada clave y si la variable existe, si hay una sesión guardada y cuándo pregunta, sin conectarse a nada.

### Publicación

Cada versión de npm queda ahora en espera hasta que un mantenedor la aprueba en npmjs.com con su verificación en dos pasos. El flujo publica con la identidad de GitHub (Trusted Publishing) y ya no guarda ninguna clave de npm.

## 0.9.0 (25 de diciembre de 2026)

Primera versión en npm: se instala con `npm install -g @digita1web/colmena`. Trae conectores, un modelo más fuerte donde un error cuesta caro y todo en español.

### Conectores

`/conectores` agrega con Enter conectores oficiales: GitHub, GitLab, Supabase, Cloudflare (documentación, Workers y observabilidad), Vercel, Sentry, Linear, Notion, Stripe, Context7, DeepWiki, Hugging Face y Playwright. Cada dirección se comprobó contra el registro oficial de MCP, y una búsqueda en ese registro encuentra cualquier otro servidor, marcado como no verificado.

Colmena ahora se conecta a servidores MCP remotos con solo su dirección, usando la librería oficial de MCP. Los que piden iniciar sesión se autorizan con el navegador desde `/mcp`; el token se guarda en el llavero del sistema o en un archivo que solo tu usuario puede leer, y nunca se abre el navegador sin que lo pidas. Una clave se puede pasar en `headers` como `${VARIABLE}`, para que no quede escrita en la configuración.

### Un modelo más fuerte donde hace falta

La herramienta Agent suma los modos `plan` y `debug`, que con DeepSeek corren en `deepseek-v4-pro`, igual que la revisión. Si una prueba falla tres veces seguidas después de intentos de arreglo, o sigue fallando después de que la puerta de verificación devolvió al agente, Colmena le pide la causa a un subagente de depuración y le pasa el diagnóstico. La medición del 25 de diciembre está en `bench/results/2026-12-25-debug/ANALISIS.md`: en esas tareas flash no se atascó y la depuración no llegó a activarse, y flash no pidió un plan por su cuenta en ninguna tarea difícil.

### En español

La interfaz de la terminal, `colmena --help`, los mensajes de error y del modo `--exec`, el informe de `colmena --doctor` y la descripción de la extensión de VS Code están en español; el inglés sigue con `COLMENA_LANGUAGE=en`. Los once documentos que venían en chino del proyecto original están ahora en español y al día.

### Otros cambios

- Página web en https://digita1web.github.io/Colmena/ y un README nuevo.
- El CI ya no prueba macOS con Node 22: GitHub casi nunca tenía máquinas para esa combinación y el resultado salía en rojo sin que fallara nada.

## 0.8.0 (24 de diciembre de 2026)

Primera versión publicada de Colmena. Parte de Deep Code 0.7.2 y le suma, sobre todo, controles para que el agente no dé por terminado un trabajo sin comprobarlo.

### Calidad y seguridad

El agente ya no puede cerrar un turno en el que editó código hasta que las pruebas, el lint y los tipos del proyecto pasen después de su último cambio. Colmena detecta esas comprobaciones en `package.json`, pytest, ruff, cargo y go, mira los comandos que corre el agente y no ejecuta nada por su cuenta. Si el agente cambió código sin tocar ninguna prueba, le pide una.

Al final de cada turno, aislop revisa las líneas cambiadas, con los problemas de seguridad primero. Colmena busca además, por su cuenta, claves con formato real y comandos de terminal armados con texto variable en JavaScript, TypeScript, Python, Go, PHP y Ruby, y obliga a actualizar una dependencia vulnerable que haya agregado el agente.

Cuando un cambio es grande, un segundo agente con contexto limpio lo revisa con `deepseek-v4-pro`. Ese revisor solo puede ejecutar comandos de lectura, y Colmena deshace cualquier cambio que haga. Al terminar cada tarea queda un informe de calidad con lo que se comprobó y una tabla según ISO/IEC 25010:2023.

La documentación, los comentarios y los mensajes de commit que escribe el agente siguen reglas para que se lean como escritos por una persona.

### Costo y uso

`/consumo` y `/contexto` muestran tokens, caché, costo y qué ocupa el contexto. Las salidas largas se recortan, las viejas dejan de reenviarse y la conversación se compacta a un tamaño razonable. La interfaz está en español, con inglés disponible, `/ajustes` reúne la configuración en un menú y Colmena respeta `HTTPS_PROXY`.

### Privacidad

Colmena no envía reportes de uso. La búsqueda web usa la búsqueda oficial de DeepSeek o un script propio, y el servicio del Deep Code original solo se usa con una clave Plus configurada a propósito.

### Otros cambios

- La configuración vive en `~/.colmena` y `.colmena/`, y las variables de entorno usan el prefijo `COLMENA_` (`DEEPCODE_` sigue funcionando).
- La puerta de calidad funciona en Windows.
- El paquete de npm se llama `@digita1web/colmena`, y la extensión de VS Code, `digita1web.colmena`.
- Licencia Apache 2.0. Las versiones publicadas hasta el commit `f954efa` siguen bajo MIT.
