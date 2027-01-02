# Colmena para VS Code

**El agente de programación con IA que no entrega código sin probarlo.** Para DeepSeek, Claude, GPT, Gemini y más. En español, gratis y de código abierto.

El chat vive en la barra lateral, en el ícono de la abeja, y comparte configuración y sesiones con el comando `colmena` de la terminal.

![Panel de Colmena: arregla un error en src/carrito.js, escribe una prueba y corre npm test, que pasa 3 de 3](https://raw.githubusercontent.com/digita1web/Colmena/main/docs/images/vscode-chat.png)

![Menú de modos: Preguntar, Automático y Plan](https://raw.githubusercontent.com/digita1web/Colmena/main/docs/images/vscode-modos.png)

## Qué hace distinto

- **Comprueba antes de decir "listo".** Cuando el agente edita código, no puede cerrar el turno hasta que pasan las pruebas, el lint y los tipos de tu proyecto después de su último cambio. Si cambió código sin ninguna prueba, le pide una.
- **Revisa la seguridad de cada cambio.** Detiene claves escritas en el código, comandos de terminal armados con texto variable y dependencias con vulnerabilidades conocidas.
- **Un segundo par de ojos.** Los cambios grandes los revisa otro agente con `deepseek-v4-pro`, que no vio la conversación. El mismo modelo planea las tareas grandes y busca la causa de una prueba que sigue fallando.
- **Otros modelos.** Con OpenRouter trabaja con Claude, GPT, Gemini y muchos más, y cada subagente puede usar uno distinto. En el engranaje, "Cambiar proveedor o clave": inicias sesión en el navegador y la clave llega sola.
- **Comandos aislados.** En Linux y macOS, cada comando del agente corre aislado: solo escribe en el proyecto, no ve los archivos de claves de tu carpeta personal y no tiene internet salvo que lo pida. Salir del aislamiento siempre te pregunta.
- **Proyectos ajenos sin sorpresas.** Un repositorio clonado no arranca programas ni afloja protecciones hasta que confíes en él.
- **Hooks y subagentes a tu medida.** Comandos tuyos que corren solos en cada paso, como formatear lo que el agente edita o frenar un comando peligroso, y revisores con tus propias instrucciones y modelo en `.colmena/agents/`. En el formato de Claude Code.
- **Informe de calidad.** Cada tarea deja un informe de lo que se comprobó, ordenado según la norma ISO/IEC 25010:2023.
- **Tres modos.** **Preguntar** pide permiso antes de cambiar archivos, usar internet o conectores; **Automático** sigue tus permisos; **Plan** propone un plan antes de tocar algo. `Shift+Tab` cambia de modo.
- **Conectores.** Se conecta a GitHub, Supabase, Cloudflare, Vercel, Sentry, Linear, Notion y otros servicios con el estándar MCP, y pide permiso antes de que un conector cambie algo en tu cuenta.
- **Gasta menos.** Usa el modelo rápido y barato para el trabajo de todos los días, recorta las salidas largas y compacta la conversación a tiempo. Las herramientas de los conectores van en una biblioteca, como en Codex, para que DeepSeek no vuelva a cobrar toda la conversación cuando un conector se conecta.
- **Corrige los fallos de DeepSeek.** Frena los bucles, rescata las llamadas que escribe como texto y no reenvía las mal formadas.
- **Subagentes que editan.** Para un trabajo que se reparte en partes independientes, varios subagentes trabajan en paralelo, cada uno en su propia copia del proyecto, y Colmena junta los cambios. Sus preguntas de permiso te llegan con su nombre.
- **Ajustes en el engranaje.** Modelo, permisos, calidad, aislamiento, conectores y más, sin editar archivos: cada ajuste dice el valor recomendado y qué activa, y las opciones riesgosas avisan.
- **Modelos en tu equipo.** En el engranaje, sección Modelo, "Buscar modelos locales" encuentra Ollama o LM Studio y usa su modelo con un clic: nada sale de tu equipo. Avisa si el modelo no sabe usar herramientas o si su contexto no alcanza, y dice cómo arreglarlo.
- **Modo privado, con clics.** En el engranaje, sección Privacidad: tus datos personales se cambian por marcas antes de salir de tu equipo y vuelven a ser los reales aquí. Ves qué se esconde solo, agregas tus propios términos y tienes una vista previa de lo que recibe el modelo. Para esconder también tu IP, Colmena encuentra Tor si está corriendo y lo usa con un botón, o abre una terminal con el comando que lo instala. Verás 🛡️ junto al modelo, y 🛡️🧅 cuando la IP va escondida.
- **Privada.** No envía reportes de uso ni usa servicios de terceros: tu código solo va al modelo que configuras.

## Para empezar

1. Consigue una clave de la API de DeepSeek en [platform.deepseek.com](https://platform.deepseek.com/api_keys), o abre los ajustes con el engranaje del panel y toca "Cambiar proveedor o clave" para conectarte con OpenRouter y elegir otro modelo.
2. Crea `~/.colmena/settings.json`:

   ```json
   {
     "env": {
       "MODEL": "deepseek-flash",
       "BASE_URL": "https://api.deepseek.com",
       "API_KEY": "sk-..."
     }
   }
   ```

3. Abre el chat con el ícono de la abeja de la barra lateral y escribe lo que necesitas.

La interfaz está en español. Para usarla en inglés, agrega `"language": "en"` a la configuración.

## Conectores

Los conectores se agregan, conectan y quitan desde el engranaje, sección Conectores, o en la terminal con `/conectores`. Los dos usan la misma configuración, y los que piden iniciar sesión abren el navegador una vez.

## Más información

- Sitio web: [digita1web.github.io/Colmena](https://digita1web.github.io/Colmena/)
- Código, documentación y cambios: [github.com/digita1web/Colmena](https://github.com/digita1web/Colmena)
- Reportar un problema: [Issues](https://github.com/digita1web/Colmena/issues)

## Licencia

Apache 2.0. Los avisos de terceros están en el archivo NOTICE.
