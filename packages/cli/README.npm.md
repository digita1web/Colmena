# Colmena

Colmena es un agente de programación con IA para la terminal, pensado para DeepSeek y, con OpenRouter, también para Claude, GPT, Gemini y muchos más. Escribe código con el estilo de tu proyecto y no da por terminado un cambio hasta que pasan las pruebas, el lint y los tipos del propio proyecto.

Al final de cada turno revisa las líneas que cambió, con los problemas de seguridad primero: claves escritas en el código, dependencias con vulnerabilidades conocidas o comandos de terminal armados con texto del usuario. Cuando el cambio es grande, un segundo agente que no vio la conversación lo revisa, y al terminar queda un informe con lo que se comprobó. No envía reportes de uso, y muestra cuánto cuesta cada sesión.

En Linux y macOS, cada comando del agente corre aislado: solo escribe en el proyecto, no ve los archivos de claves de tu carpeta personal y no tiene internet salvo que lo pida. Un repositorio que clonas no arranca programas ni afloja protecciones hasta que confíes en él. Con los hooks, Colmena corre comandos tuyos en momentos fijos, como formatear cada archivo que el agente edita; y en `.colmena/agents/` puedes escribir subagentes con tus propias instrucciones. Los dos usan el formato de Claude Code. Para un trabajo que se reparte en partes independientes, varios subagentes editan en paralelo, cada uno en su propia copia del proyecto, y Colmena junta los cambios al final.

Con `colmena --local` usa un modelo que corre en tu equipo, con Ollama o LM Studio, y avisa si no sabe usar herramientas o si su contexto no alcanza. Con el modo privado (`/privacidad`), tus datos personales no salen de tu equipo: antes de cada pedido, tu usuario, tu carpeta, tu nombre, tus correos y tus claves se cambian por marcas, y vuelven a ser los reales aquí. Con `privacy.proxy` todo sale por Tor u otro proxy, y el proveedor tampoco ve tu IP; si el proxy no responde, no sale nada. Funciona igual con la API que con un modelo local.

Gasta menos con DeepSeek: las herramientas de los conectores van en una biblioteca que el modelo consulta, como en Codex, así la lista de herramientas no cambia y DeepSeek no vuelve a cobrar toda la conversación. Frena los bucles en que a veces cae DeepSeek, rescata las llamadas que escribe como texto y no reenvía las mal formadas. Y no usa servicios de terceros: tu código solo va al modelo que configuras.

## Instalación

```bash
npm install -g @digita1web/colmena
```

Requiere Node.js 22 o superior y una clave de la API de DeepSeek. Crea `~/.colmena/settings.json`:

```json
{
  "env": {
    "MODEL": "deepseek-flash",
    "BASE_URL": "https://api.deepseek.com",
    "API_KEY": "sk-..."
  }
}
```

Después corre `colmena` en la carpeta de tu proyecto. `colmena --doctor` comprueba la configuración y la conexión con la API. Para usar otros modelos, `colmena --openrouter` te conecta con OpenRouter desde el navegador, sin copiar la clave.

La documentación completa, la extensión de VS Code y el código están en [github.com/digita1web/Colmena](https://github.com/digita1web/Colmena).

## Licencia

Apache 2.0. Los avisos de terceros están en el archivo NOTICE.
