# Hoja de ruta de Colmena

Queremos que DeepSeek, usado con Colmena, entregue trabajo a la altura de los mejores modelos. Ninguna herramienta hace más inteligente a un modelo, pero sí puede lograr que se equivoque menos, revise lo que hizo y no deje cosas a medias. Antes de dar por bueno un paso lo medimos con el banco de pruebas de `bench/`.

La aprobamos el 23 de diciembre de 2026 y avanzamos en este orden.

## Hecho

- Revisión de calidad y seguridad, verificación con pedido de pruebas e informe de calidad (ver [calidad.md](calidad.md)).
- Variables de entorno `COLMENA_*`.
- Privacidad: Colmena no envía reportes de uso, la búsqueda web va a DeepSeek y el servicio del Deep Code original solo se usa con una clave Plus.
- Primera medición con el banco de pruebas (`bench/results/2026-12-23/ANALISIS.md`).
- Revisor independiente: subagentes de solo lectura para revisar, con `deepseek-v4-pro`, y para explorar el código. Colmena lanza la revisión sola cuando el cambio es grande.
- Reglas para que la documentación, los comentarios y los commits que escribe Colmena se lean como escritos por una persona.
- Subagentes de solo lectura de verdad: solo pueden correr comandos de lectura y Colmena deshace cualquier cambio que hagan.
- Detector de inyección de shell en JavaScript, TypeScript, Python, Go, PHP y Ruby.
- Medición del revisor: se queda en `deepseek-v4-pro` y solo revisa los cambios grandes (3 archivos u 80 líneas).
- Versión 0.8.0 publicada en GitHub (24 de diciembre de 2026), con la extensión y el instalador del comando adjuntos.
- Página web en https://digita1web.github.io/Colmena/.
- Publicado en npm (`@digita1web/colmena`), en el Marketplace de VS Code y en Open VSX, sin claves guardadas: cada tienda confía en el flujo de GitHub y cada versión de npm la aprueba un mantenedor. La última es la 0.9.4, del 26 de diciembre de 2026.
- Conectores sobre el estándar MCP: remotos, con inicio de sesión por navegador, catálogo `/conectores` y permiso antes de escribir (ver `docs/mcp.md`).
- Panel de VS Code con modos Preguntar, Automático y Plan, borrar conversaciones y la interfaz en español.
- Modelo para cada tarea: planear, depurar y revisar corren en `deepseek-v4-pro` y el resto en el modelo principal. Si una comprobación falla tres veces seguidas, o sigue fallando después de que la puerta devolvió al agente, Colmena le pide la causa a un subagente de depuración. En la medición del 25 de diciembre (`bench/results/2026-12-25-debug/ANALISIS.md`) flash resolvió solo las tareas de depuración y no pidió un plan en ninguna tarea difícil.
- Plan automático antes de las tareas grandes, apagado por defecto: en la medición del 26 de diciembre (`bench/results/2026-12-26-plan/ANALISIS.md`) flash resolvió igual de bien con y sin plan, y el plan costó un 60 % más. Se enciende con `"subagents": { "autoPlan": true }`.
- Proyectos de confianza (0.9.3): un repositorio ajeno ya no puede ejecutar programas ni llevarse tu clave con solo abrir Colmena en su carpeta (ver [permisos](permission.md#proyectos-de-confianza)).
- Subagentes en segundo plano, como en Claude Code, hasta cuatro a la vez y de solo lectura (0.9.4).
- Comandos aislados en Linux con bubblewrap, encendidos por defecto, revisados por cuatro rondas adversariales (0.9.4; ver [permisos](permission.md#aislamiento-de-comandos)).
- Colmena ya no ejecuta por su cuenta código del proyecto abierto: `sharp` en VS Code, programas de Windows, la actualización con npm y la revisión automática (0.9.4).
- Que el agente no invente (0.9.4): la herramienta `LookupLibrary` le muestra qué trae de verdad una librería instalada, y cada edición de TypeScript se revisa en el acto y le devuelve los errores que introdujo (ver [calidad](calidad.md#que-el-agente-no-invente)).
- Varios modelos con OpenRouter (0.9.5, sin publicar): Claude, GPT, Gemini y muchos más con una sola clave, y cada subagente, también los de segundo plano, puede usar uno distinto. Conectarse es como en Cline pero sin copiar la clave: en VS Code un botón abre el navegador, inicias sesión y la clave llega sola, con PKCE; después eliges el modelo en una lista con buscador. En la terminal, `colmena --openrouter`. `/consumo` muestra lo que cobra OpenRouter de verdad (ver [configuración](configuration.md#otros-modelos-claude-gpt-y-gemini-con-openrouter)).
- El paquete de npm trae otra vez el comprobador de TypeScript que le faltó a la 0.9.4, y cada versión se prueba instalando el paquete tal como lo recibe un usuario (0.9.5, sin publicar).
- En VS Code cada herramienta muestra lo que entró y lo que salió, las ediciones en rojo y verde, y al tocarla se abre en una pestaña. La terminal pasó a los colores miel de Colmena.

## Siguiente

La 0.9.5 está hecha y probada. Antes de publicarla falta probarla con una cuenta real de OpenRouter (Claude y Gemini usando herramientas), cosa que hace el dueño con el botón de conexión, sin pasar la clave por ningún chat. Lo que viene después se reparte en versiones que el dueño confirmará.

1. Hooks: acciones tuyas que se disparan solas en momentos fijos, como formatear después de editar o bloquear un comando antes de que corra. Los de un proyecto ajeno esperarán tu confianza, igual que hoy los conectores.
2. Subagentes personalizados, definidos en archivos con su propio prompt, modelo y herramientas.
3. Red a través de un intermediario para los comandos aislados que piden internet, para que tampoco alcancen el escritorio ni los servicios locales del equipo.
4. Dar al modelo herramientas para buscar en el código, en vez de que lo haga todo con comandos de terminal, para que no se pierda en proyectos grandes.
5. Revisar los paquetes antes de instalarlos. Los modelos a veces inventan nombres de paquetes, y hay quien registra esos nombres con código malicioso. Antes de un `npm install` o `pip install` de algo nuevo, Colmena comprobaría que el paquete existe, cuánto tiempo tiene y cuánta gente lo usa, y preguntaría si algo se ve raro.
6. Hacer más sólido el trabajo con imágenes. Pegarlas ya funciona; falta la vista previa y confirmar que el modelo de verdad las vio, en la terminal y en VS Code.
7. Subagentes que puedan editar. Los de solo lectura ya trabajan en segundo plano y en paralelo desde la 0.9.4, y desde la 0.9.5 cada uno puede usar otro modelo.
8. El selector `/model` de la terminal con la lista de modelos de OpenRouter, como ya tiene el panel de VS Code.
9. Agregar al banco tareas más difíciles, donde flash se equivoque de verdad, para medir cada uno de estos pasos y saber si el plan automático ayuda. Entre ellas, tareas con librerías que cambiaron después del entrenamiento de DeepSeek, para medir `LookupLibrary` y la revisión al editar.

## Después

- Plan Colmena Plus: una suscripción con clave propia que incluya saldo de DeepSeek y servicios, sobre la base de la suscripción Plus que trae el código. Antes hay que revisar si las condiciones de DeepSeek permiten revender.
- Un proveedor distinto por subagente, con su propia dirección y clave (por ejemplo DeepSeek directo para el trabajo principal y Anthropic directo para revisar). Con OpenRouter hoy no hace falta, porque una sola clave llega a todos.
- Búsqueda web y subida de imágenes por archivos con otros modelos: hoy son solo de DeepSeek.
- Aislamiento de comandos en macOS.
- Plugins que reúnan skills, hooks, subagentes y conectores en una sola instalación.
- Leer documentación de internet cuando la librería no está instalada: una herramienta para abrir páginas, que aproveche los `llms.txt` que publican muchos sitios, y que el agente sepa cuándo usar Context7 si está conectado.
- Una biblioteca del proyecto en `.colmena/conocimiento/`, con lo que ya se comprobó sobre el proyecto y de dónde salió cada nota.
- Llevar la revisión al editar a Python, con pyright.
- Medir la cobertura de las pruebas (opcional).
- Sumar semgrep como opción para cubrir más casos de seguridad.
- Llevar `/consumo`, `/contexto` y `/ajustes` al panel de VS Code y traducir el panel de trayectoria.
