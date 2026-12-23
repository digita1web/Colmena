# Calidad del código en Colmena

Colmena revisa el trabajo del agente antes de darlo por terminado. Son tres puertas que actúan al final de cada turno y un informe que queda como evidencia. Todo viene encendido; cada pieza se puede apagar.

Ninguna de estas piezas certifica el código. Reúnen evidencia y obligan al agente a revisar su propio trabajo; las certificaciones (ISO 9001, ISO 27001, SOC 2) las otorga un auditor externo a una organización, no una herramienta.

## 1. Puerta de calidad y seguridad (`qualityGate`)

Al terminar el turno, [aislop](https://github.com/scanaislop/aislop) revisa **solo las líneas que el agente cambió** y le devuelve los problemas para que los corrija (como máximo 2 rondas). Su telemetría va siempre apagada.

- Los problemas de **seguridad** van primero: claves escritas en el código, `eval`, inyección SQL, XSS.
- Colmena reconoce además los formatos de claves reales (Stripe, AWS, GitHub, GitLab, Slack, Google, OpenAI/DeepSeek/Anthropic, llaves privadas, tokens Bearer) en las líneas nuevas, **aunque aislop no esté instalado**. Al avisar, nunca repite la clave.
- Al empezar cada pedido, Colmena guarda una copia de `package.json`. Si el agente agrega una dependencia con vulnerabilidades conocidas, aunque sea con `npm install`, debe actualizarla. Solo cuentan las que agregó él.
- Si quedan problemas tras las rondas, te avisa; si alguno es de seguridad, el aviso lo dice.

Límites conocidos: no ve problemas fuera de las líneas cambiadas, no detecta una inyección de shell como `execSync("ls " + entrada)`, y la auditoría de dependencias es solo de npm.

```json
{ "qualityGate": { "enabled": true, "maxRounds": 2, "timeoutMs": 60000 } }
```

`command` (el ejecutable de aislop) solo se puede fijar en tu configuración personal, nunca en la de un proyecto.

## 2. Puerta de verificación (`verificationGate`)

Si el agente editó código, no puede dar el turno por terminado mientras las comprobaciones del propio proyecto no hayan pasado **después de su última edición**.

- Colmena detecta las comprobaciones: scripts `typecheck`, `lint` y `test` de `package.json` (con npm, pnpm, yarn o bun), pytest, ruff, `cargo test` y `go test`.
- **Colmena no ejecuta nada por su cuenta**: vigila los comandos que corre el agente y su código de salida, así que los permisos de bash siguen aplicando. No cuenta una ejecución cuyo resultado se pueda esconder (`npm test | tail`, `npm test || true`, `; echo`).
- Si el agente no las corrió o fallaron, lo manda de vuelta. Tras 2 rondas sin éxito te avisa de que el trabajo quedó **sin verificar**.
- Si una comprobación falla por problemas que ya existían y que no son parte del pedido, el agente no debe arreglarlos: debe mostrar que su cambio no agrega fallos y decírtelo.
- **Pruebas primero** (`requireTests`): si el agente cambió código sin tocar ningún archivo de pruebas, le pide **una vez** una prueba que falle sin el cambio y pase con él, o una frase que explique por qué no hace falta. Si aun así no la agrega, te avisa.
- Editar solo documentación (`.md`, `.txt`, …) no exige comprobaciones.

```json
{ "verificationGate": { "enabled": true, "maxRounds": 2, "requireTests": true } }
```

Para elegir tú las comprobaciones en vez de detectarlas: `"commands": ["make check"]`. Solo en tu configuración personal: por defecto Colmena deja correr comandos sin preguntar, y un proyecto descargado podría usar esa lista para hacer que el agente ejecute cualquier cosa.

`colmena --doctor` muestra qué comprobaciones se exigirán en la carpeta actual.

## 3. Informe de calidad (`qualityReport`)

Al terminar cada tarea que cambió archivos, Colmena guarda un informe en Markdown (para leer) y JSON (para herramientas) con:

- lo pedido, los archivos cambiados y la respuesta final del agente;
- cada comprobación del proyecto: comando, veces que corrió y último resultado;
- lo que la revisión de calidad y seguridad devolvió al agente y lo que quedó pendiente;
- si el cambio trae pruebas;
- el veredicto (**verificado** o **sin verificar**) con sus motivos;
- una tabla según **ISO/IEC 25010:2023**. Solo se evalúan las características que Colmena mide (adecuación funcional, seguridad, mantenibilidad); el resto aparece como **No evaluado**, nunca como cumplido.

Por defecto queda en `~/.colmena/projects/<proyecto>/reports/`. Para guardarlo dentro del proyecto (una carpeta relativa a él):

```json
{ "qualityReport": { "enabled": true, "dir": "docs/calidad" } }
```

Las claves que aparezcan en el pedido o en la respuesta se guardan enmascaradas. Con `colmena -x` la ruta del informe y los avisos de trabajo sin verificar salen por stderr, sin cambiar el código de salida.

## Skills incluidas

- `verification-before-completion` y `systematic-debugging`, de [obra/superpowers](https://github.com/obra/superpowers) (MIT).
- `research-first`, `running-spikes`, `pushback`, `writing-tests` y `simplifying-a-codebase`, de [mtschoen/skills-working-method](https://github.com/mtschoen/skills-working-method) (MIT).

## Medir el efecto

`bench/` contiene tareas de prueba con pruebas ocultas para comparar Colmena con estas piezas encendidas y apagadas:

```bash
node bench/validate.mjs            # comprueba que las pruebas ocultas sean justas
node bench/run.mjs --reps 3 --work /tmp/colmena-bench
node bench/summary.mjs
```
