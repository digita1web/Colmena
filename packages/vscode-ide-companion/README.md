# Colmena para VS Code

**El agente de programación con IA para DeepSeek que no entrega código sin probarlo.** En español, gratis y de código abierto.

El chat vive en la barra lateral, en el ícono de la abeja, y comparte configuración y sesiones con el comando `colmena` de la terminal.

![Panel de Colmena: arregla un error en src/carrito.js, escribe una prueba y corre npm test, que pasa 3 de 3](https://raw.githubusercontent.com/digita1web/Colmena/main/docs/images/vscode-chat.png)

![Menú de modos: Preguntar, Automático y Plan](https://raw.githubusercontent.com/digita1web/Colmena/main/docs/images/vscode-modos.png)

## Qué hace distinto

- **Comprueba antes de decir "listo".** Cuando el agente edita código, no puede cerrar el turno hasta que pasan las pruebas, el lint y los tipos de tu proyecto después de su último cambio. Si cambió código sin ninguna prueba, le pide una.
- **Revisa la seguridad de cada cambio.** Detiene claves escritas en el código, comandos de terminal armados con texto variable y dependencias con vulnerabilidades conocidas.
- **Un segundo par de ojos.** Los cambios grandes los revisa otro agente con `deepseek-v4-pro`, que no vio la conversación. El mismo modelo planea las tareas grandes y busca la causa de una prueba que sigue fallando.
- **Informe de calidad.** Cada tarea deja un informe de lo que se comprobó, ordenado según la norma ISO/IEC 25010:2023.
- **Tres modos.** **Preguntar** pide permiso antes de cambiar archivos, usar internet o conectores; **Automático** sigue tus permisos; **Plan** propone un plan antes de tocar algo. `Shift+Tab` cambia de modo.
- **Conectores.** Se conecta a GitHub, Supabase, Cloudflare, Vercel, Sentry, Linear, Notion y otros servicios con el estándar MCP, y pide permiso antes de que un conector cambie algo en tu cuenta.
- **Gasta menos.** Usa el modelo rápido y barato para el trabajo de todos los días, recorta las salidas largas y compacta la conversación a tiempo.
- **Privada.** No envía reportes de uso.

## Para empezar

1. Consigue una clave de la API de DeepSeek en [platform.deepseek.com](https://platform.deepseek.com/api_keys).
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

Los conectores se agregan desde la terminal con `colmena` y el comando `/conectores`, y la extensión los usa con la misma configuración. Los que piden iniciar sesión se autorizan una vez desde la terminal (`/mcp`), y la extensión reutiliza esa sesión.

## Más información

- Sitio web: [digita1web.github.io/Colmena](https://digita1web.github.io/Colmena/)
- Código, documentación y cambios: [github.com/digita1web/Colmena](https://github.com/digita1web/Colmena)
- Reportar un problema: [Issues](https://github.com/digita1web/Colmena/issues)

## Licencia

Apache 2.0. Los avisos de terceros están en el archivo NOTICE.
