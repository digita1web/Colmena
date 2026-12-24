<p align="center">
  <img src="packages/vscode-ide-companion/resources/colmena_icon.svg" width="140" alt="Logo de Colmena: una abeja entre corchetes de código sobre una celda de panal"/>
</p>

# Colmena

Agente de programación con IA para la terminal y VS Code, pensado para los modelos de DeepSeek. Escribe código con el estilo de tu proyecto, revisa lo que cambia y te muestra cuánto cuesta cada sesión.

> Estado: en desarrollo. Por ahora se instala desde el código fuente; todavía no está en npm ni en el Marketplace de VS Code.

## Qué hace

Colmena es un fork de Deep Code al que le fuimos agregando lo que echábamos de menos al trabajar con DeepSeek: que el agente compruebe su trabajo antes de decir que terminó, que no deje claves ni dependencias vulnerables en el código y que se sepa cuánto cuesta cada sesión.

### Antes de dar el trabajo por terminado

Cuando el agente edita código, no puede cerrar el turno hasta que las comprobaciones del propio proyecto (tipos, lint, pruebas) pasen después de su último cambio. Colmena las detecta solas en `package.json`, pytest, ruff, cargo y go. No ejecuta nada por su cuenta: mira los comandos que corre el agente y su código de salida. Si después de dos intentos siguen fallando, te avisa de que el trabajo quedó sin verificar. Si el agente cambió código sin tocar ninguna prueba, le pide una vez que agregue una que falle sin el cambio y pase con él, o que explique por qué no hace falta.

Al terminar cada turno, [aislop](https://github.com/scanaislop/aislop) revisa solo las líneas que cambió el agente y le devuelve lo que encuentre, con un máximo de dos rondas y la telemetría apagada. Los problemas de seguridad van primero: claves escritas en el código, `eval`, inyección SQL o XSS. Colmena además reconoce por su cuenta los formatos de claves reales (Stripe, AWS, GitHub, Slack, Google, OpenAI, DeepSeek, llaves privadas), aunque aislop no esté instalado, y obliga a actualizar una dependencia vulnerable si la agregó el agente, también cuando la instaló con `npm install`. También busca comandos de terminal armados con texto variable, como `` execSync(`ls ${carpeta}`) `` en JavaScript u `os.system("ls " + carpeta)` en Python, que aislop no ve, y le pide al agente pasar los argumentos por separado. No lo detecta todo: por ejemplo, un comando partido en varias líneas se le escapa.

Cuando el cambio es grande (tres archivos de código u 80 líneas, por defecto), Colmena le pide a un segundo agente que lo revise. Ese revisor no ha visto la conversación, corre en `deepseek-v4-pro`, no puede modificar nada y devuelve los problemas con archivo y línea. El agente principal también puede pedir una revisión por su cuenta, o mandar a un subagente a explorar el código. Revisar cuesta varias veces lo que cuesta la tarea, por eso no se hace en cambios pequeños.

Al final de cada tarea que cambió archivos queda un informe, en Markdown y JSON, con lo que se pidió, los archivos tocados, cada comprobación con su comando y resultado, lo que encontraron las revisiones y un veredicto: verificado o sin verificar. Incluye una tabla según ISO/IEC 25010:2023 en la que lo que Colmena no mide aparece como "No evaluado". Es evidencia reunida de forma automática, no una certificación. El detalle de todo esto está en [docs/calidad.md](docs/calidad.md).

El agente también trae reglas de escritura: imitar el estilo del proyecto, reutilizar lo que ya existe, no esconder errores, no inventar APIs y escribir documentación que suene a una persona. Y algunas skills de método de trabajo, como investigar antes de decidir, escribir buenas pruebas o depurar buscando la causa.

### Gastar menos

La salida larga de un comando se recorta dejando el principio y el final, que es donde suelen estar los errores, y la copia completa queda en un archivo privado. Las salidas viejas de herramientas dejan de reenviarse al modelo sin romper la caché de DeepSeek, y la conversación se compacta a un tamaño razonable aunque el modelo acepte un millón de tokens.

`/consumo` muestra los tokens, el acierto de caché y el costo estimado de la sesión, con los precios de DeepSeek y su descuento fuera de horas pico. `/contexto` muestra qué ocupa la ventana de contexto, y la barra de estado lleva la cuenta mientras trabajas.

### Lo demás

La interfaz está en español, con inglés disponible. `/ajustes` reúne en un solo menú el modelo, el pensamiento, la compactación y la poda. Colmena respeta `HTTPS_PROXY`, `HTTP_PROXY` y `NO_PROXY`.

No envía reportes de uso a nadie. La búsqueda web usa la búsqueda oficial de DeepSeek (unos 0,75 USD por cada mil búsquedas) o un script tuyo (`webSearchTool`). El servicio del Deep Code original solo se usa si configuras a propósito una clave DeepCode Plus.

## Requisitos

- Node.js 22 o superior.
- Una clave de la API de DeepSeek.
- Opcional, para la revisión de calidad: `npm install -g aislop`.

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

Después recarga VS Code y aparece la abeja en la barra lateral.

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

No subas este archivo a ningún repositorio, porque contiene tu clave. Un proyecto puede tener su propia configuración en `.colmena/settings.json`, que tiene prioridad sobre la tuya.

Ajustes propios de Colmena (todos opcionales):

| Ajuste | Para qué |
|---|---|
| `"language": "en"` | Interfaz en inglés. También se puede forzar con la variable `COLMENA_LANGUAGE`. |
| `"toolOutputPruning": false` | Desactiva la poda de salidas viejas. |
| `"autoCompactWindow": 150000` | Umbral de compactación automática. Es más cómodo cambiarlo desde `/ajustes`. |
| `"qualityGate": { "enabled": false }` | Desactiva la revisión de calidad con aislop. También acepta `maxRounds` (0 a 5) y `timeoutMs`. El comando del revisor (`command`) solo se puede fijar en tu configuración personal, nunca en la de un proyecto. |
| `"verificationGate": { "enabled": false }` | Desactiva la verificación obligatoria. También acepta `maxRounds` (0 a 5) y `"requireTests": false` para no pedir pruebas. Para elegir tú las comprobaciones en vez de detectarlas: `"commands": ["make check"]`, solo en tu configuración personal, nunca en la de un proyecto. `colmena --doctor` muestra cuáles se exigirán en la carpeta actual. |
| `"qualityReport": { "dir": "docs/calidad" }` | Guarda los informes de calidad dentro del proyecto (una carpeta relativa a él) en vez del almacenamiento de Colmena. `"enabled": false` los desactiva. |
| `"subagents": { "enabled": false }` | Desactiva los subagentes (revisor y explorador). `reviewModel` y `exploreModel` eligen sus modelos; por defecto la revisión usa `deepseek-v4-pro` con DeepSeek y la exploración, el modelo principal. `"autoReview": { "enabled": false }` deja solo las revisiones que pida el agente; `minFiles` y `minLines` cambian desde cuándo un cambio cuenta como grande. |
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

Colmena se distribuye bajo la [licencia Apache 2.0](LICENSE). Las versiones publicadas hasta el 24 de diciembre de 2026 (commit `f954efa`) siguen disponibles bajo MIT. El código que viene de Deep Code conserva su aviso MIT, y las skills de terceros, la licencia de su autor; todo está detallado en [NOTICE](NOTICE). El nombre y el logo de Colmena no se licencian con el código.
