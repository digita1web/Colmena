<p align="center">
  <img src="packages/vscode-ide-companion/resources/colmena_icon.svg" width="140" alt="Logo de Colmena: una abeja sobre una celda de panal"/>
</p>

# Colmena

Agente de programación con IA para la terminal y VS Code, optimizado para los modelos de DeepSeek.

Colmena es un fork de [Deep Code](https://github.com/lessweb/deepcode-cli) (MIT, © lessweb). Su objetivo es ser más robusto, gastar menos tokens sin perder calidad y coordinar varios agentes según el tamaño de cada tarea.

[English (original)](README-en.md) · [中文 (original)](README-original-zh.md)

## Estado

En desarrollo temprano. Por ahora los paquetes internos siguen llamándose `@vegamo/deepcode-*` y la configuración se lee de `~/.deepcode/`. Ambos se renombrarán en una fase posterior, con migración automática.

## Qué cambia respecto a Deep Code

| Cambio | Estado |
|---|---|
| La salida larga de comandos conserva el principio y el final (donde suelen estar los errores) y guarda la copia completa en un archivo privado | Hecho |
| Borrar salidas viejas de herramientas sin llamar al modelo, para ahorrar tokens. Se desactiva con `"toolOutputPruning": false` | Hecho |
| Puerta de verificación: lint, tipos y pruebas del proyecto antes de dar una tarea por terminada | Planeado |
| Reparto de agentes según el tamaño de la tarea, con tope de agentes y de tokens | Planeado |

## Compilar desde el código

Requiere Node.js 22 o superior.

```bash
git clone https://github.com/digita1web/Colmena.git
cd Colmena
npm ci
npm run generate
npm run check
npm test
npm run build
```

La extensión de VS Code se empaqueta con `npm run build:vscode`.

## Configuración

Crea `~/.deepcode/settings.json`:

```json
{
  "env": {
    "MODEL": "deepseek-flash",
    "BASE_URL": "https://api.deepseek.com",
    "API_KEY": "sk-..."
  },
  "thinkingEnabled": true,
  "reasoningEffort": "high"
}
```

Nunca subas este archivo a un repositorio: contiene tu clave API.

## Licencia

MIT. Ver [LICENSE](LICENSE). Se conserva el copyright del proyecto original.
