# Cambios

## 0.9.9 (sin publicar)

### Destacado

- **Modo privado**: con `"privacy": { "enabled": true }` (o `COLMENA_PRIVACY=1`), antes de que un pedido salga de tu equipo Colmena cambia tus datos personales por marcas: tu usuario, tu carpeta personal, el nombre del equipo, tu nombre real, tu nombre y correo de git, los términos que agregues y los correos, teléfonos, tarjetas, IP y claves que encuentre. La respuesta vuelve con los valores reales antes de mostrarse o ejecutarse. Sirve igual con un modelo en la nube o uno local, no rompe la caché de DeepSeek y, si algo falla, el pedido no sale. Un proyecto puede encenderlo pero no apagarlo.
- **Privacidad con clics**: una sección nueva en el engranaje de VS Code enciende el modo privado, muestra qué se esconde solo, encuentra Tor si está corriendo y lo usa con un botón, abre una terminal con el comando que lo instala si no está, prueba por qué IP sales y tiene una vista previa de lo que recibiría el modelo. En la terminal, `/privacidad` abre un menú con lo mismo. La barra muestra 🛡️, y 🛡️🧅 cuando la IP va escondida. Una [guía paso a paso](docs/guia-modo-privado.md) lo explica para quien no programa.
- **Modelos en tu equipo**: `colmena --local` encuentra Ollama o LM Studio, elige un modelo que sepa usar herramientas y guarda la conexión; en VS Code, el engranaje lo hace con un clic. Colmena avisa cuando el modelo no sabe usar herramientas o cuando está cargado con menos contexto del que ocupan sus instrucciones (Ollama usa 4096 tokens por defecto y cortaría cada pedido sin avisar), y dice cómo arreglarlo. Los pedidos a tu equipo van directo, aunque haya un proxy o Tor.
- **Tus skills de Claude Code, tal cual**: Colmena lee también `.claude/skills` del proyecto y `~/.claude/skills`, como ya hacía con los agentes de `.claude/agents`. Si dos skills se llaman igual, ganan las de las carpetas de Colmena.
- **`--model` y `--effort`**: eligen el modelo y cuánto piensa solo para esa ejecución, también con `-x`, sin cambiar tu configuración guardada.
- **Tu IP, escondida**: con `privacy.proxy` (por ejemplo Tor, `socks5://127.0.0.1:9050`) todo lo que Colmena conecta sale por ese proxy, con el DNS resuelto por el proxy y un circuito de Tor propio. Si el proxy no responde, no sale nada. Solo tu configuración personal puede elegirlo, y `colmena --doctor` muestra por qué IP sales.

### Notas para actualizar

- El modo privado viene apagado: nada cambia hasta que lo enciendes. Con él encendido se apagan la búsqueda web de DeepSeek, la subida de archivos, el aviso de versiones nuevas y el envío de imágenes, porque saldrían sin enmascarar.
- `privacy.proxy` solo se toma de tu configuración personal o de `COLMENA_PRIVACY_PROXY`, nunca de un proyecto. Si el proxy no responde, Colmena no manda nada hasta que vuelva.
- La página de ajustes de VS Code suma la sección Privacidad, y `/privacidad` es un comando nuevo de la terminal.

### Mejoras

- Si Ollama está instalado pero apagado, Colmena lo dice en vez de pedir que lo instales, y el engranaje trae un botón para encenderlo y otro para apagarlo: abre una terminal con el comando listo (en Linux, `sudo systemctl start ollama`) y la página se actualiza sola cuando Ollama responde. `colmena --local` muestra el mismo comando.
- La verificación también cubre proyectos compilados: Maven y Gradle (con `./mvnw` o `./gradlew` si el proyecto los trae), CMake con pruebas (`ctest`), un Makefile con objetivo `test` o `check`, y .NET (`dotnet test`). Reconoce las pruebas de Java, C, C++, C# y F# por su nombre o carpeta, y acepta `mvn verify` o `./gradlew check` como si fueran la prueba. Los subagentes de revisión pueden correrlas, solo con sus objetivos de prueba y sin opciones que apunten fuera del proyecto.
- El botón de parar se probó en cada momento de un turno (comando corriendo, modelo pensando, subagente en segundo plano, pregunta de permiso, subagente que edita esperando permiso y revisión automática), con pruebas que quedan para que no vuelva a fallar.
- Después de una revisión que pidió el agente, la revisión automática solo mira lo que cambió desde entonces, y no corre si fueron solo pruebas o poca cosa. En el banco, repetirla entera después de tocar dos pruebas tardó 11 minutos y duplicó el costo.
- Armar cada comando aislado recorre el proyecto una sola vez en vez de dos: en un proyecto mediano, unos 100 ms menos por comando.

### Documentación y web

- La documentación dice con claridad que `/undo` devuelve lo que el agente cambió con sus herramientas de escribir y editar (también por un subagente que edita), pero no lo que cambiaron los comandos que corrió, como `sed -i` o `rm`.

### Correcciones

- Con la carpeta personal abierta como proyecto, el botón de parar no detenía a un subagente de solo lectura y cada comando suyo tardaba minutos. Antes y después de cada comando, Colmena fotografiaba la carpeta entera para poder deshacer cambios, y lo hacía sin soltar el control: mientras tanto, la extensión no atendía el botón. Ahora la foto no bloquea, tiene un tiempo máximo y no se saca en la carpeta personal ni en las que la contienen; en ese caso Colmena avisa que no puede deshacer lo que cambie el subagente, cuyos comandos siguen limitados a los de lectura.
- Un agente personalizado escrito para Claude Code con `model: sonnet`, `opus` o `haiku` fallaba en cada pedido, porque Colmena le mandaba ese nombre al proveedor tal cual. Ahora esos nombres usan el modelo por defecto, como `inherit`.
- Con más de 50 agentes personalizados, Colmena descartaba en silencio los que sobraban, y descartaba justo los del proyecto y los de `.colmena/agents`: instalar una colección grande en `~/.claude/agents` los escondía. Ahora tienen prioridad los más específicos y Colmena avisa cuáles quedaron fuera.
- En la página de ajustes de VS Code, un ajuste que un proyecto sin tu confianza intentaba aflojar (por ejemplo, apagar el aislamiento) aparecía como "el proyecto define otro valor y ese es el que se aplica", aunque Colmena lo ignoraba y seguía el tuyo.
- `colmena --doctor` mostraba `telemetryEnabled: true` por defecto. La opción nunca hizo nada (Colmena no envía reportes de uso), pero el diagnóstico sugería lo contrario. Ahora dice `false`.
- Los scripts que traen las skills de tu carpeta personal (`~/.agents/skills`, `~/.claude/skills`, `~/.colmena/skills`) no existían dentro del aislamiento, porque esconde toda la carpeta personal: una skill que corría su propio script fallaba. Ahora esas carpetas se ven en solo lectura, y el resto de `~/.claude` y `~/.colmena`, con sus credenciales, sigue escondido.
- Con la revisión de calidad encendida y aislop sin instalar, la revisión se apagaba sin avisar durante el trabajo (solo lo decía `colmena --doctor`). Ahora Colmena lo avisa una vez por sesión, con el comando para instalarlo.
- Cuando el modelo respondía vacío, `colmena -x` imprimía una línea en blanco y terminaba como si todo hubiera salido bien. Ahora explica qué pasó y termina con error.
- Sin clave de API, `colmena -x` respondía "API key not found", en inglés y sin decir qué hacer. Ahora explica en español cómo pegarla, conectarse con OpenRouter o dónde se crea una clave de DeepSeek.
- En `colmena --help` quedaban en inglés "Options:", "Show help", "Show version number" y "[default: false]".
- Si Colmena se cortaba a mitad de guardar un mensaje (cierre forzado o apagón), el mensaje siguiente se pegaba a la línea rota y se perdía sin aviso. Ahora empieza en una línea propia; lo mismo vale para el registro de consumo.
- Algunos avisos salían en inglés aunque la interfaz estuviera en español: "Interrupted." al detener, "Request failed" cuando fallaba un pedido, los de compactación, el de conversación demasiado grande y el de historial no guardado.
- Con la carpeta personal como proyecto, los comandos aislados fallaban con `bwrap: Exceeded maximum number of arguments 9000`: el aislamiento montaba cada `.git` y `.vscode` que encontraba dentro de ella. Como esa carpeta no se muestra dentro del aislamiento, ya no se monta nada de su contenido.

### Créditos

Las reglas que encuentran datos privados y el enmascarado con marcas estables vienen de redact (MIT), el diseño del modo privado sigue al de Lumo Code de Proton, el túnel SOCKS5 es el de undici (MIT) y el aislamiento de circuitos sigue el manual de Tor (ver [NOTICE](NOTICE) y `docs/investigacion/modo-privado.md`).

## 0.9.8 (29 de diciembre de 2026)

### Destacado

- **Subagentes que editan**: el agente puede darle a un subagente un cambio acotado para que lo haga él mismo. En segundo plano, varios trabajan en paralelo, cada uno en su propia copia del proyecto, y Colmena junta sus cambios al terminar.
- **Ajustes en el engranaje de VS Code**: una página con todos los ajustes, el valor recomendado de cada uno, una explicación al pasar el puntero y advertencias en las opciones que bajan la protección.
- **Dos agentes nunca escriben el mismo archivo a la vez**: un candado por archivo evita que una edición pise a otra sin aviso.
- **Privacidad y términos de uso**: páginas nuevas que cuentan adónde va cada dato y qué rige el uso de Colmena.

### Notas para actualizar

- El engranaje del panel de VS Code ahora abre la página de ajustes. Para cambiar de proveedor o de clave, usa "Cambiar proveedor o clave" dentro de esa página o el comando "Colmena: Configurar proveedor y modelo".
- Un agente personalizado puede editar solo si su archivo dice `mode: work`; si viene de un proyecto, solo cuando confías en ese proyecto. Los demás siguen siendo de solo lectura.

### Núcleo

#### Mejoras

- Nuevo modo `work` para subagentes: sus ediciones pasan por tus permisos, el aislamiento de comandos y tus hooks, cuentan como del agente en las pruebas obligatorias y el informe de calidad, y se deshacen con `/undo`.
- Cuando un subagente necesita tu permiso, la pregunta te llega con su nombre, y al aprobar sigue donde estaba. El modo Preguntar de VS Code y el modo plan también valen para los subagentes.
- Los subagentes en segundo plano trabajan en una copia aparte del proyecto, sin tocar lo que edita el agente principal. Colmena trae sus cambios archivo por archivo; si el proyecto cambió las mismas líneas mientras tanto, no aplica nada, te avisa y deja la copia para que la revises.
- Los archivos que hacen que una herramienta ejecute programas, como `.vscode` o `.envrc`, nunca se traen de la copia de un subagente.
- El agente ya no espera a los subagentes con `sleep`: sus respuestas le llegan solas.
- Mensajes, nombres internos y web usan solo el nombre Colmena. Se mantienen el aviso de licencia MIT de Deep Code y la compatibilidad con configuraciones viejas.

#### Correcciones

- Una edición que esperaba al modelo para corregir un texto podía quedar pisada por otra edición del mismo archivo.
- Un subagente de solo lectura que necesitaba un permiso se detenía sin responder cuando tu configuración hacía preguntar; ahora recibe un rechazo claro y sigue. Lo encontró el banco de pruebas.
- La skill que instala otras skills buscaba en la carpeta vieja `~/.deepcode`.

### VS Code

#### Mejoras

- Página de ajustes con siete secciones (modelo, permisos, calidad, aislamiento, conectores, general y acerca de) y buscador. Cada cambio se guarda al instante en tu configuración personal. El valor recomendado de cada ajuste es el que trae Colmena, elegido con las mediciones del banco.
- Los conectores se agregan, conectan, desconectan y quitan desde los ajustes.

#### Correcciones

- La extensión llevaba un aviso de licencias viejo, sin los créditos de OpenCode ni de sandbox-runtime de Anthropic.

### Documentación y web

- Páginas de [privacidad](docs/privacidad.md) y [términos de uso](docs/terminos.md), también en la web y en inglés. Se escribieron siguiendo a Roo Code y Gemini CLI (`docs/investigacion/terminos-y-privacidad.md`).
- La guía de calidad explica cuándo conviene repartir el trabajo en subagentes, con las mediciones del banco.
- La documentación en inglés se rehízo a partir de la española.
- La web es más fácil de encontrar en los buscadores y en los asistentes de IA (`llms.txt`).

### Créditos

Las reglas para delegar vienen de Codex, el candado por archivo de OpenCode, la copia de cada subagente de Gemini CLI y la página de ajustes de Cline y Roo Code (ver [NOTICE](NOTICE)). Antes de publicarse, la versión pasó por una revisión adversarial y por el banco de pruebas.

## 0.9.7 (28 de diciembre de 2026)

### Destacado

- **Biblioteca de herramientas, como en Codex**: las herramientas de los conectores se buscan con `ToolSearch` y se usan con `CallTool`. La lista de herramientas no cambia en toda la conversación, y así DeepSeek no vuelve a cobrarla entera.
- **DeepCode Plus ya no se usa**: Colmena no le manda nada al servicio de pago del Deep Code original.
- **Menos errores de DeepSeek**: freno de bucles, rescate de llamadas escritas como texto y filtro de llamadas mal formadas.
- **Aislamiento de macOS más sólido**: carpetas protegidas en subcarpetas y con cualquier mayúscula, repositorios anidados protegidos y `localhost` cerrado sin red.

### Notas para actualizar

- En macOS, `git init` y `git clone` dentro del proyecto necesitan salir del aislamiento, y eso te pregunta.
- En macOS, un comando sin internet ya no alcanza los servicios de tu equipo (`localhost`). Si tus pruebas levantan un servidor local, ábrelo con `"sandbox": { "allowLocalhost": true }` en tu configuración personal.
- Ya no existen `colmena --plus`, la herramienta UnderstandImage ni las skills de imágenes y video. La búsqueda web sigue con la de DeepSeek o con un script propio. Si te quedó una clave de Plus, Colmena la ignora, la sigue tratando como secreta y `colmena --doctor` te avisa para que la borres.

### Mejoras

- En una conversación larga, cambiar la lista de herramientas hacía que DeepSeek volviera a cobrar toda la conversación: ese pedido salía unas 30 veces más caro, por ejemplo cada vez que un conector terminaba de conectarse. Con la biblioteca, la lista queda igual haya o no conectores. Codex lo hace con una función que solo tiene la API de OpenAI; Colmena lo hace por su cuenta para que funcione con DeepSeek. Lo comprobamos con DeepSeek real.
- Una herramienta usada por la biblioteca pasa por los mismos permisos y hooks que antes, y por `CallTool` no se pueden usar las herramientas propias de Colmena.
- Si cambian las herramientas propias de Colmena en medio de una conversación larga, por ejemplo con un agente personalizado nuevo, el cambio espera a que resumas la conversación o abras otra, y Colmena te avisa una vez.
- Freno de bucles: en sesiones largas, DeepSeek a veces repite la misma herramienta sin avanzar (en otro proyecto repitió `git status` 50 veces). Colmena lo detecta como Gemini CLI: la primera vez le pide al modelo que cambie de enfoque, y la segunda detiene la tarea y te avisa.
- Si DeepSeek escribe una llamada a herramienta como texto en vez de hacerla, Colmena la reconoce y la ejecuta con los permisos de siempre. Si viene a medias, no ejecuta nada y le pide que la repita.

### Correcciones

- Una llamada sin nombre o sin identificador quedaba en el historial y hacía que DeepSeek rechazara todos los pedidos siguientes. Ahora no se reenvía, el modelo se entera de que se ignoró y, si insiste tres veces, la tarea se detiene.

### Seguridad y privacidad

- DeepCode Plus era el servicio de pago del Deep Code original, de otra persona. Con una clave suya, Colmena podía mandarle la conversación, las búsquedas web con el identificador de máquina de VS Code y las imágenes, y le consultaba la suscripción antes de cada respuesta. Las skills de imágenes y video lo llamaban incluso sin clave. Se quitó todo: el enrutamiento por Plus, UnderstandImage, esa búsqueda web, `colmena --plus`, las dos skills y los enlaces a sus paquetes pagos.
- En macOS, las carpetas que ejecutan código, como `.vscode`, `.idea`, `.claude` o `.envrc`, quedan protegidas también en subcarpetas y con cualquier combinación de mayúsculas, salvo dentro de `node_modules`. Los hooks y la configuración de cualquier repositorio git del proyecto quedan protegidos, también al renombrar la carpeta que los contiene.
- En Linux, la limpieza después de cada comando también aparta las carpetas que ejecutan código creadas en subcarpetas, y las que ya existían quedan de solo lectura. En macOS esa limpieza ahora aparta lo que un comando haya creado (antes solo avisaba) y deja sin efecto los hooks y la configuración peligrosa de un repositorio nuevo.
- Una revisión adversarial cerró además: el archivo `commondir` de git, que podía apuntar git a otra configuración; una carpeta `node_modules` dentro de una carpeta protegida, que en macOS servía para esquivar la protección; y un proyecto grande, donde la revisión podía tomar una carpeta tuya por una nueva.

### Créditos

Cada función nueva se construyó después de estudiar el código de proyectos de referencia; esas investigaciones están en `docs/investigacion/`.

## 0.9.6 (27 de diciembre de 2026)

### Destacado

- **Seguridad**: una auditoría externa de la 0.9.5 y nuestras revisiones encontraron lugares donde un repositorio ajeno o un agente engañado podían saltarse las protecciones, y todos quedaron corregidos. El más grave venía del Deep Code original: abrir Colmena en un repositorio preparado y escribir cualquier mensaje bastaba para que ejecutara programas en tu equipo. Conviene actualizar.
- **Aislamiento en macOS**: los comandos del agente corren aislados también en macOS.
- **Hooks**: comandos tuyos que corren solos en momentos fijos de cada tarea, con el formato de Claude Code.
- **Subagentes personalizados**: tus propios revisores y exploradores en `.colmena/agents/`.

### Notas para actualizar

- Algunos programas que Colmena daba por inofensivos, como `awk` con `system`, ciertos usos de `sed`, `sort -o` o `npm run deploy`, ahora cuentan como de efecto desconocido, y si tienes reglas `deny`, preguntan.
- Un proyecto en el que no confiaste ya no puede aflojar protecciones, como apagar la verificación o la revisión, ni elegir un modelo caro: eso espera tu confianza y aparece en la pregunta.
- Sin aislamiento, como en Windows, Colmena lo avisa, y un comando que toca `.colmena`, `.git` o `.vscode` siempre pregunta.

### Mejoras

- Aislamiento en macOS con `sandbox-exec`, el que trae el sistema, como hacen Codex y Gemini CLI. No hay que instalar nada. Las reglas son las de Linux: tu carpeta personal oculta salvo las herramientas, escritura solo en el proyecto y en cachés propias, `.git` y las carpetas protegidas en solo lectura, y sin red salvo que el comando la pida. El llavero de macOS y los demás procesos quedan fuera. Las diferencias con Linux están en [permisos](docs/permission.md#en-macos). En Windows todavía no hay aislamiento; dentro de WSL funciona el de Linux.
- Hooks antes de que el agente use una herramienta, después, cuando le escribes y cuando está por terminar: para formatear cada archivo que edita, frenar un `git push --force` o pedirle que corra las pruebas antes de cerrar. Un hook recibe los datos por la entrada estándar y nunca dentro del comando. Los de un proyecto ajeno no corren hasta que confíes en él, y Colmena vuelve a preguntar si alguno cambia. El detalle está en [hooks](docs/hooks.md).
- Subagentes personalizados: un archivo con nombre, descripción, instrucciones y, si quieres, modelo, en `.colmena/agents/` o `~/.colmena/agents/`. El agente los usa cuando la descripción encaja o cuando se lo pides por nombre, en solo lectura. Los de Claude Code en `.claude/agents/` funcionan tal cual. El detalle está en [calidad](docs/calidad.md#subagentes-personalizados).

### Correcciones

- Un índice de sesiones dañado ya no borra la lista de conversaciones.

### Seguridad

- Colmena lee las skills del proyecto en cada mensaje, y el componente que leía su encabezado ejecutaba como programa uno escrito de cierta forma. Ahora solo se acepta el formato normal de texto.
- El programa que arma el aislamiento conservaba tus variables de entorno, y cualquier comando de adentro podía leerlas. Ahora arranca sin los secretos, tus `~/.bashrc` y `~/.profile` ya no se ven adentro (Colmena arma afuera el `PATH` que producen) y tu `.gitconfig` entra como copia sin credenciales.
- Un comando podía dejar un `bwrap` falso en una carpeta del proyecto que estuviera en tu `PATH`, o crear un repositorio git con configuración que tu git ejecutaría después. Colmena usa siempre el `bwrap` del sistema y aparta, sin borrarlos, los hooks y la configuración peligrosa de los repositorios que crea un comando.
- Un comando que pide red ya no puede hablar con el escritorio (X11) para leer tus ventanas o escribir en ellas, en Linux 6.12 o más nuevo.
- La pregunta de confianza no mostraba las variables de entorno ni las cabeceras de los conectores, y por ahí se podía cargar código. Ahora las muestra, y las variables que cargan código nunca se toman de un proyecto.
- Un enlace simbólico dentro del proyecto que apunta afuera ya no cuenta como del proyecto, ni para escribir ni para que `LookupLibrary` lea su contenido.
- El revisor de calidad corre aislado y sin claves, `UnderstandImage` ya no envía nada sin una clave Plus, las conversaciones guardadas son privadas de tu usuario y la publicación en las tiendas quedó más protegida.

## 0.9.5 (26 de diciembre de 2026)

### Destacado

- **Varios modelos con OpenRouter**: con una clave de OpenRouter llegas a Claude, GPT, Gemini y muchos más, y cada subagente puede usar uno distinto, por ejemplo Claude para el trabajo principal, GPT para revisar y Gemini para explorar.
- **El paquete de npm, completo**: se corrige el paquete de la 0.9.4.

### Mejoras

- Conectarse es como en Cline, pero sin copiar la clave. En VS Code, la pantalla de la clave deja elegir entre DeepSeek y OpenRouter: "Conectar con OpenRouter" abre el navegador, inicias sesión y la clave llega sola. Después eliges el modelo en una lista con buscador, con el contexto y el precio de cada uno. El selector de modelo del panel muestra los de OpenRouter.
- En la terminal, `colmena --openrouter` hace la misma conexión, y `colmena --openrouter openai/gpt-5` elige el modelo. También se puede pegar una clave a mano.
- La conexión usa PKCE y un código de verificación, como recomienda OpenRouter, así que un código interceptado no sirve, y la clave queda solo en tu configuración personal.
- A mano basta con `BASE_URL` en `https://openrouter.ai/api/v1`, la clave en `API_KEY` y el modelo en `MODEL` y en los modelos de los subagentes. Colmena ya no les manda a otros servicios los campos propios de DeepSeek y pide el razonamiento con el parámetro de OpenRouter. También funciona apuntando directo a OpenAI o a Gemini. El detalle está en [configuración](docs/configuration.md#otros-modelos-claude-gpt-y-gemini-con-openrouter).
- Claude y Gemini firman su razonamiento y exigen recibirlo de vuelta cuando usan herramientas; Colmena lo guarda y lo devuelve en cada paso.
- `/consumo` muestra el costo real que cobra OpenRouter por cada petición, sin tabla de precios. Para Claude, la ventana de contexto por defecto baja a 200K, para que la compactación llegue antes de pasarse.
- La búsqueda web y la Files API siguen siendo solo de DeepSeek.

### Correcciones

- La 0.9.4 llegó a npm sin el comprobador de TypeScript. En la terminal instalada desde npm, la revisión de tipos al editar quedaba apagada sin avisar y `LookupLibrary` solo mostraba la versión y el README de un paquete. El aislamiento y las protecciones de seguridad funcionaban completos, y la extensión de VS Code no estaba afectada. Ahora el paquete trae esos archivos, el armado falla si faltan y la publicación se prueba instalando el paquete tal como lo recibe un usuario.

## 0.9.4 (26 de diciembre de 2026)

### Destacado

- **Comandos aislados en Linux**: los comandos del agente corren dentro de un espacio aislado con bubblewrap.
- **Colmena ya no ejecuta nada del proyecto por su cuenta**: se cerraron varios lugares, heredados del Deep Code original, por donde Colmena mismo podía ejecutar código de un proyecto.
- **Subagentes en segundo plano**: el agente lanza subagentes que trabajan mientras él sigue.
- **Que el agente no invente**: la herramienta `LookupLibrary` consulta las librerías instaladas, y cada edición de TypeScript se revisa en el acto.

### Notas para actualizar

- El aislamiento viene encendido. Si el equipo no tiene bubblewrap, Colmena avisa una vez y sigue como antes. Si un comando necesita salir, como un `git push` con tus claves SSH, te pregunta siempre.

### Mejoras

- Dentro del aislamiento, tu carpeta personal aparece vacía salvo las herramientas y la configuración de la terminal y de git; tus claves, tokens e historial no están a la vista, y las variables que parecen secretos se quitan. Los comandos solo escriben en el proyecto, en un `/tmp` privado y en cachés propias, y no tienen internet salvo que el agente lo pida. `.git` y las carpetas de los editores quedan protegidas. git, las pruebas, `npm install` y `pnpm` siguen funcionando. El detalle está en [permisos](docs/permission.md#aislamiento-de-comandos).
- Como en Claude Code, el agente puede pedir la revisión de lo que ya terminó y avanzar con el resto, o mandar a explorar varias cosas a la vez. Las respuestas llegan como mensajes y el turno no termina hasta que todos respondieron. Corren hasta cuatro a la vez, dentro del aislamiento y con el proyecto en solo lectura.
- `LookupLibrary` consulta la versión exacta, qué exporta y la declaración y la documentación de una función o clase. Lee `node_modules` con el comprobador de TypeScript y los paquetes de Python desde el entorno virtual del proyecto. Si el nombre no existe, sugiere los parecidos; si la librería no está instalada, le pide al agente que no escriba contra una API que solo recuerda.
- Cada edición de un archivo TypeScript devuelve en el mismo paso los errores de tipos que introdujo, en vez de esperar a las comprobaciones del final. Solo lee archivos, sin ejecutar nada del proyecto ni usar la red, y corre en un hilo aparte. Se apaga con `"verificationGate": { "checkOnEdit": false }`. El detalle está en [calidad](docs/calidad.md#que-el-agente-no-invente).

### Seguridad

- La extensión de VS Code cargaba el componente de imágenes `sharp` desde la carpeta abierta: un repositorio con uno falso ejecutaba código apenas el agente leía una imagen. Ahora solo se carga desde la extensión y se instala desde el registro oficial de npm.
- En Windows, los programas que Colmena arranca por nombre (`git`, `where.exe`, `powershell`, `npm` y otros) se buscaban primero en la carpeta del proyecto; ahora siempre se usan los del sistema.
- La actualización de Colmena ya no lee el `.npmrc` del proyecto, y la revisión automática ya no ejecuta los filtros de git que declara un repositorio.
- Antes de publicarla, cuatro revisiones seguidas de otro agente intentaron romper estas protecciones con ataques reales, y todo lo que encontraron quedó corregido.

## 0.9.3 (26 de diciembre de 2026)

### Destacado

- **Seguridad: proyectos de confianza**: un repositorio ajeno ya no puede ejecutar programas en tu equipo ni llevarse tu clave con solo abrir Colmena en su carpeta.
- **Ver lo que hizo el agente en VS Code**: cada herramienta muestra lo que entró y lo que salió, y una edición se ve como cambio con colores.
- **La terminal con los colores de Colmena**: el color miel, también en el logo.

### Notas para actualizar

- La primera vez que abres un proyecto con configuración que ejecuta algo, Colmena te muestra cada comando y te pregunta si confías. En la terminal la respuesta por defecto es "No", y en VS Code aparece un aviso al abrir el panel. Mientras no confíes, el proyecto se abre igual con lo inofensivo.
- El plan automático queda apagado por defecto: en 16 corridas las tareas salieron igual de bien con y sin plan, y con plan costaron un 60 % más (`bench/results/2026-12-26-plan/ANALISIS.md`). Se enciende con `"subagents": { "autoPlan": true }`.

### Mejoras

- Al tocar el recuadro de una herramienta se abre una pestaña de VS Code: una edición abre la comparación del archivo completo, un archivo nuevo se compara contra vacío, una lectura abre el archivo en la línea leída y un comando muestra su salida entera.
- Las preguntas con opciones usan todo el ancho en un panel angosto: cada opción es una tarjeta que se toca entera, la elegida queda en color miel y el botón para responder no se pierde. Mientras hay una pregunta abierta, la caja de abajo dice dónde contestar.
- El "Pensando" del modelo aparece plegado, porque DeepSeek razona en inglés aunque le escribas en español.
- La barra inferior, la ayuda del menú `/`, la bienvenida y el menú para deshacer de la terminal están en español, y el chat muestra las rutas relativas al proyecto.
- El README y la página del Marketplace muestran capturas, la instalación en VS Code apunta al Marketplace y a Open VSX, y el `.vsix` se adjunta solo a cada versión de GitHub.

### Correcciones

- Si respondías a un permiso denegado, la respuesta quedaba atascada en la cola.
- Si abres Colmena o VS Code en tu carpeta personal, tu configuración cuenta como tuya y no te pregunta si confías en ella.

### Seguridad

- Un repositorio podía ejecutar programas al abrir Colmena si su `.colmena/settings.json` declaraba un servidor MCP, un comando para la barra de estado o un script de aviso; o colar variables como `BASH_ENV` o `NODE_OPTIONS` en los comandos del agente; o cambiar `BASE_URL`, y en la terminal tu clave salía hacia ese servidor apenas abrías. También podía pedir tus secretos en los encabezados de un servidor MCP y aflojar tus permisos. Venía del Deep Code original.
- Ahora esas partes esperan tu confianza. Nunca se toman de un proyecto, aunque confíes: la dirección de la API, tus claves y las variables que hacen que una shell o un lenguaje ejecuten código. Un proyecto solo puede hacer tus permisos más estrictos, y ningún programa que Colmena arranca recibe tus claves.
- Escribir tu configuración o la lista de proyectos de confianza siempre pide permiso, para que un agente engañado no pueda confiar un proyecto por su cuenta.
- Una segunda revisión, de otro agente que intentó romper el arreglo, encontró huecos y quedaron corregidos. El detalle está en [permisos](docs/permission.md#proyectos-de-confianza).

## 0.9.2 (25 de diciembre de 2026)

### Destacado

- **Nueva barra de escritura en VS Code**: adjuntar imágenes, comandos, modo, tiempo, costo, contexto y modelo, todo a mano.
- **Menú de modos en VS Code**: Preguntar, Automático y Plan.
- **Borrar conversaciones** desde el historial del panel.
- **Más en español**, empezando por la pantalla de la clave de API.

### Mejoras

- En la barra de escritura, `+` adjunta imágenes desde el disco, `/` abre los comandos y las skills, y el modo queda siempre visible. A la derecha se ven el tiempo y el costo aproximado de la sesión, el anillo de contexto en color miel y el modelo con su modo de pensamiento (por ejemplo, `deepseek-flash · alto`); al tocarlo eliges otro, y queda guardado como con `/model`.
- Los modos también se recorren con `Shift+Tab`. Preguntar pide permiso antes de cambiar archivos, salir a la red, usar conectores o correr comandos de efecto desconocido; Automático sigue tus permisos; Plan propone un plan antes de cambiar algo. Preguntar se suma a tu configuración y nunca la afloja, se recuerda al reiniciar VS Code y, si lo cambias mientras Colmena trabaja, vale desde la siguiente acción. Detalles en [permisos](docs/permission.md#modos-en-vs-code).
- Cada conversación del historial tiene una papelera. VS Code pide confirmar, no deja borrar una conversación que está trabajando y, si borras la que tienes abierta, empiezas una nueva. Los grupos del historial salen en español.
- La pantalla de la clave de API y sus errores están en español en la terminal y en VS Code. El globo del anillo de contexto usa palabras claras ("Tokens en uso", "Ventana de contexto", "Uso de la sesión"), y los errores dicen "La solicitud falló". Las descripciones de las skills y los textos que quedaban en chino salen en español.
- Al cambiar de modelo desde VS Code, la conversación guarda la misma nota que deja `/model`, en el mismo lugar: la configuración del proyecto si existe, si no la tuya.
- Las conversaciones de más de un día muestran el tiempo en días, y el costo no aparece cuando el modelo no tiene precio conocido.

### Correcciones

- Un título de conversación con etiquetas HTML ya no se interpreta como HTML.
- La pantalla de la clave mostraba inglés, o chino con una clave china de DeepCode Plus.

## 0.9.1 (25 de diciembre de 2026)

### Destacado

- **Conectores bajo tu control**: un conector ya no actúa en tu cuenta sin avisar.
- **Publicación con aprobación**: cada versión de npm espera a que un mantenedor la apruebe con verificación en dos pasos.

### Notas para actualizar

- Por defecto, Colmena usa sin preguntar las herramientas que un servidor declara de solo lectura y pide permiso antes de cualquier otra, aunque tus permisos estén en "permitir todo". Cada servidor se ajusta con `approval`: `"writes"` (por defecto), `"always"` o `"never"`. Un `mcp` en `permissions.allow` o `permissions.deny` gana sobre eso.

### Mejoras

- DeepWiki, que solo lee pero no lo declara, entra desde `/conectores` con `"approval": "never"`.
- En `/mcp`, cada servidor remoto con sesión guardada tiene "Cerrar sesión", y cada servidor de tu configuración personal tiene "Quitar de mi configuración".
- `colmena --doctor` suma una sección de conectores: de dónde sale cada clave y si la variable existe, si hay sesión guardada y cuándo pregunta, sin conectarse a nada.
- El flujo de publicación usa la identidad de GitHub (Trusted Publishing) y ya no guarda ninguna clave de npm.

## 0.9.0 (25 de diciembre de 2026)

### Destacado

- **Primera versión en npm**: se instala con `npm install -g @digita1web/colmena`.
- **Conectores**: `/conectores` agrega con Enter conectores oficiales, y Colmena se conecta a servidores MCP remotos con solo su dirección.
- **Un modelo más fuerte donde hace falta**: planear, depurar y revisar con `deepseek-v4-pro`.
- **En español**: la interfaz, la ayuda, los errores y la documentación.

### Mejoras

- Los conectores oficiales son GitHub, GitLab, Supabase, Cloudflare (documentación, Workers y observabilidad), Vercel, Sentry, Linear, Notion, Stripe, Context7, DeepWiki, Hugging Face y Playwright. Cada dirección se comprobó contra el registro oficial de MCP, y una búsqueda en ese registro encuentra cualquier otro servidor, marcado como no verificado.
- Las conexiones usan la librería oficial de MCP. Los servidores que piden iniciar sesión se autorizan con el navegador desde `/mcp`; el token se guarda en el llavero del sistema o en un archivo que solo tu usuario puede leer, y nunca se abre el navegador sin que lo pidas. Una clave se puede pasar en `headers` como `${VARIABLE}`.
- La herramienta Agent suma los modos `plan` y `debug`, que con DeepSeek corren en `deepseek-v4-pro`, igual que la revisión. Si una prueba falla tres veces seguidas después de intentos de arreglo, o sigue fallando después de que la puerta de verificación devolvió al agente, Colmena le pide la causa a un subagente de depuración y le pasa el diagnóstico. En la medición del 25 de diciembre (`bench/results/2026-12-25-debug/ANALISIS.md`) flash no se atascó y la depuración no llegó a activarse, y flash no pidió un plan por su cuenta en ninguna tarea difícil.
- La interfaz de la terminal, `colmena --help`, los mensajes de error y del modo `--exec`, el informe de `colmena --doctor` y la descripción de la extensión de VS Code están en español; el inglés sigue con `COLMENA_LANGUAGE=en`. Los once documentos que venían en chino están en español y al día.
- Página web en https://digita1web.github.io/Colmena/ y un README nuevo.

### Correcciones

- El CI ya no prueba macOS con Node 22: GitHub casi nunca tenía máquinas para esa combinación y el resultado salía en rojo sin que fallara nada.

## 0.8.0 (24 de diciembre de 2026)

### Destacado

- **Primera versión publicada de Colmena**: parte de Deep Code 0.7.2 y le suma, sobre todo, controles para que el agente no dé por terminado un trabajo sin comprobarlo.
- **Calidad y seguridad**: pruebas, lint y tipos obligatorios, revisión de seguridad y un segundo agente que revisa los cambios grandes.
- **Costo y uso a la vista**: `/consumo` y `/contexto`.

### Notas para actualizar

- La configuración vive en `~/.colmena` y `.colmena/`, y las variables de entorno usan el prefijo `COLMENA_` (`DEEPCODE_` sigue funcionando).
- El paquete de npm se llama `@digita1web/colmena`, y la extensión de VS Code, `digita1web.colmena`.
- Licencia Apache 2.0. Las versiones publicadas hasta el commit `f954efa` siguen bajo MIT.

### Mejoras

- El agente no puede cerrar un turno en el que editó código hasta que las pruebas, el lint y los tipos del proyecto pasen después de su último cambio. Colmena detecta esas comprobaciones en `package.json`, pytest, ruff, cargo y go, mira los comandos que corre el agente y no ejecuta nada por su cuenta. Si el agente cambió código sin tocar ninguna prueba, le pide una.
- Al final de cada turno, aislop revisa las líneas cambiadas, con los problemas de seguridad primero. Colmena busca además claves con formato real y comandos de terminal armados con texto variable en JavaScript, TypeScript, Python, Go, PHP y Ruby, y obliga a actualizar una dependencia vulnerable que haya agregado el agente.
- Cuando un cambio es grande, un segundo agente con contexto limpio lo revisa con `deepseek-v4-pro`. Solo puede ejecutar comandos de lectura, y Colmena deshace cualquier cambio que haga. Al terminar cada tarea queda un informe de calidad con lo que se comprobó y una tabla según ISO/IEC 25010:2023.
- La documentación, los comentarios y los mensajes de commit que escribe el agente siguen reglas para que se lean como escritos por una persona.
- `/consumo` y `/contexto` muestran tokens, caché, costo y qué ocupa el contexto. Las salidas largas se recortan, las viejas dejan de reenviarse y la conversación se compacta a un tamaño razonable.
- La interfaz está en español, con inglés disponible, `/ajustes` reúne la configuración en un menú y Colmena respeta `HTTPS_PROXY`.
- La puerta de calidad funciona en Windows.

### Privacidad

- Colmena no envía reportes de uso. La búsqueda web usa la búsqueda oficial de DeepSeek o un script propio, y el servicio del Deep Code original solo se usa con una clave Plus configurada a propósito.
