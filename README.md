<p align="center">
  <img src="packages/vscode-ide-companion/resources/colmena_icon.svg" width="140" alt="Logo de Colmena: una abeja entre corchetes de código sobre una celda de panal"/>
</p>

# Colmena

Agente de programación con IA para la terminal y VS Code, pensado para los modelos de DeepSeek. Escribe código con el estilo de tu proyecto, revisa lo que cambia y te muestra cuánto cuesta cada sesión.

> **Estado:** en desarrollo. Se instala desde el código fuente; todavía no está publicado en npm ni en el Marketplace de VS Code.

## Qué hace

| Área | Qué hay |
|---|---|
| **Calidad del código** | Reglas de escritura en el prompt del agente: imitar el estilo del proyecto, reutilizar lo que existe, diseño simple, comentar solo el porqué, no esconder errores, no inventar APIs. |
| | Revisión automática: al terminar cada turno, [aislop](https://github.com/scanaislop/aislop) revisa **solo las líneas que el agente cambió** y le devuelve los problemas para corregirlos (como máximo 2 rondas). Su telemetría va siempre apagada. |
| | Seguridad: los problemas de seguridad van primero y se corrigen antes que el resto (claves escritas en el código, `eval`, inyección SQL, XSS). Colmena reconoce además los formatos de claves reales (Stripe, AWS, GitHub, GitLab, Slack, Google, OpenAI/DeepSeek/Anthropic, llaves privadas, tokens Bearer) aunque aislop no esté instalado. Si el agente agrega una dependencia con vulnerabilidades conocidas, aunque sea con `npm install`, debe actualizarla. Lo que siga sin resolver se te avisa. No detecta todo: por ejemplo, una inyección de shell armada con `execSync("ls " + entrada)` se le escapa a aislop. |
| | Informe de calidad: al terminar cada tarea que cambió archivos, Colmena guarda un informe (Markdown y JSON) con lo pedido, los archivos cambiados, cada comprobación con su comando y resultado, lo que encontraron las revisiones, el veredicto (verificado o sin verificar) y una tabla según ISO/IEC 25010:2023 que marca como "No evaluado" lo que Colmena no mide. Por defecto queda en `~/.colmena/projects/<proyecto>/reports/`. Es evidencia automática, no una certificación. |
| | Verificación obligatoria: si el agente editó código, no puede dar el turno por terminado mientras las comprobaciones del propio proyecto (tipos, lint, pruebas) no hayan pasado después de su última edición. Colmena las detecta solas (`package.json`, pytest, ruff, cargo, go) y vigila los comandos que el agente corre; no ejecuta nada por su cuenta. Si tras 2 rondas siguen fallando, te avisa de que el trabajo quedó sin verificar. Si cambió código sin tocar ninguna prueba, le pide una vez que agregue una que falle sin el cambio y pase con él (o que explique en una frase por qué no hace falta); si aun así no la agrega, te avisa. Incluye las skills `verification-before-completion` y `systematic-debugging` de [obra/superpowers](https://github.com/obra/superpowers). |
| | Skills integradas de método de trabajo: investigar antes de decidir, probar con experimentos cortos, cuestionar premisas, escribir buenas pruebas y simplificar código. |
| **Ahorro de tokens** | La salida larga de comandos conserva el principio y el final (donde suelen estar los errores) y guarda la copia completa en un archivo privado. |
| | Las salidas viejas de herramientas dejan de reenviarse al modelo, sin perder el historial y sin romper la caché de DeepSeek. |
| | Compactación automática a un tamaño razonable aunque el modelo admita 1M de tokens. |
| **Consumo visible** | `/consumo`: tokens, acierto de caché y costo estimado de la sesión, con los precios de DeepSeek y su descuento fuera de horas pico. |
| | `/contexto`: qué ocupa la ventana de contexto y cuánto falta para compactar. |
| | Barra de estado con caché y costo. |
| **Ajustes** | `/ajustes`: modelo, pensamiento, compactación y poda en un solo menú, para todos los proyectos o solo para el actual. |
| **Idioma** | Interfaz en español por defecto, con inglés disponible. |
| **Red** | Respeta `HTTPS_PROXY`, `HTTP_PROXY` y `NO_PROXY`. |
| **Privacidad** | Colmena no envía reportes de uso. La búsqueda web va a la búsqueda oficial de DeepSeek (0,75 USD por cada 1.000 búsquedas, según DeepSeek) o a tu propio script (`webSearchTool`). El servicio de DeepCode original solo se usa si configuras a propósito una clave DeepCode Plus. |

Detalle de las puertas de calidad, verificación y seguridad, del informe y de cómo medir su efecto: [docs/calidad.md](docs/calidad.md).

## Requisitos

- Node.js 22 o superior.
- Una clave de la API de DeepSeek.
- Opcional, para la revisión automática: `npm install -g aislop`.

## Instalación desde el código

```bash
git clone https://github.com/digita1web/Colmena.git
cd Colmena
npm ci
npm run generate
npm run build
cd packages/cli && npm link
```

Desde ese momento el comando `colmena` funciona en cualquier carpeta. Para comprobar la configuración, la conexión con la API y si la revisión de calidad está activa:

```bash
colmena --doctor
```

### Extensión de VS Code

```bash
npm run build:vscode
code --install-extension packages/vscode-ide-companion/colmena-0.7.2.vsix
```

Después recarga VS Code: aparece la abeja en la barra lateral.

## Configuración

Crea `~/.colmena/settings.json`. Si ya usabas `~/.deepcode`, Colmena copia esa carpeta la primera vez que arranca, así que no hace falta hacer nada.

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

**No subas este archivo a ningún repositorio: contiene tu clave.** Un proyecto puede tener su propia configuración en `.colmena/settings.json`, que tiene prioridad sobre la tuya.

Ajustes propios de Colmena (todos opcionales):

| Ajuste | Para qué |
|---|---|
| `"language": "en"` | Interfaz en inglés. También se puede forzar con la variable `COLMENA_LANGUAGE`. |
| `"toolOutputPruning": false` | Desactiva la poda de salidas viejas. |
| `"autoCompactWindow": 150000` | Umbral de compactación automática. Es más cómodo cambiarlo desde `/ajustes`. |
| `"qualityGate": { "enabled": false }` | Desactiva la revisión automática. También acepta `maxRounds` (0 a 5) y `timeoutMs`. El comando del revisor (`command`) solo se puede fijar en tu configuración personal, nunca en la de un proyecto. |
| `"verificationGate": { "enabled": false }` | Desactiva la verificación obligatoria. También acepta `maxRounds` (0 a 5) y `"requireTests": false` para no pedir pruebas. Para elegir tú las comprobaciones en vez de detectarlas: `"commands": ["make check"]`, solo en tu configuración personal, nunca en la de un proyecto. `colmena --doctor` muestra cuáles se exigirán en la carpeta actual. |
| `"qualityReport": { "dir": "docs/calidad" }` | Guarda los informes de calidad dentro del proyecto (una carpeta relativa a él) en vez del almacenamiento de Colmena. `"enabled": false` los desactiva. |
| `"pricing": { "modelo": { "cacheHit": 0.006, "cacheMiss": 0.3, "output": 1.2, "offPeakMultiplier": 0.5 } }` | Precios por millón de tokens si cambian los de DeepSeek o usas otro modelo. |

## Comandos principales

| Comando | Qué hace |
|---|---|
| `/ajustes` | Modelo, pensamiento, compactación y poda. |
| `/model` | Cambia de modelo y nivel de pensamiento. |
| `/consumo` | Tokens, caché y costo de la sesión. |
| `/contexto` | Qué ocupa el contexto. |
| `/compact` | Compacta la conversación ahora. |
| `/new`, `/resume`, `/fork` | Conversación nueva, retomar una anterior o copiar la actual. |
| `/undo` | Restaura archivos o conversación a un punto anterior. |
| `/plan` | Modo plan: el agente piensa y propone antes de tocar código. |

Escribe `/` en Colmena para ver la lista completa.

## Desarrollo

```bash
npm run check   # tipos, lint y formato
npm test        # pruebas de los tres paquetes
```

Las pruebas corren en inglés (`COLMENA_LANGUAGE=en`); las de la interfaz en español fijan su idioma. La prueba de punta a punta con aislop real es opcional: `COLMENA_TEST_AISLOP=$(which aislop) npm test`.

## Licencia

MIT. Ver [LICENSE](LICENSE). Las skills integradas de terceros conservan su licencia en su propia carpeta.
