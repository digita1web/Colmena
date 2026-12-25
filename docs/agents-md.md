# AGENTS.md

`AGENTS.md` es un archivo de instrucciones del proyecto para agentes de programación con IA. Ahí se anotan las reglas que no cambian, para que Colmena sepa cómo instalar las dependencias, correr las pruebas, editar el código, preparar los cambios y seguir las costumbres del equipo.

Si te encuentras repitiendo cosas como "corre primero esta prueba", "no toques esa carpeta" o "en el pull request explica esto", ponlas en `AGENTS.md`.

## Qué poner

Las reglas estables del proyecto:

- La estructura del proyecto y sus carpetas importantes.
- Los comandos para instalar, desarrollar, compilar y probar.
- El estilo de código, los nombres y el formato.
- Qué pruebas se esperan y cómo se comprueba un cambio.
- Cómo se hacen los commits, los pull requests y las versiones.
- Notas de seguridad, de configuración y de manejo de claves.
- Reglas para agentes de IA que valen solo en este repositorio.

Qué no poner:

- Lo que vale para una sola tarea, como "esta vez edita solo la página de inicio de sesión".
- Flujos de trabajo complejos y reutilizables, que quedan mejor como skills.
- Conexiones con servicios externos, que se configuran con MCP.
- Claves de API, contraseñas, tokens u otros secretos.

## Crear el archivo

Dentro del proyecto, escribe:

```text
/init
```

Colmena te ayuda a crear o actualizar `AGENTS.md`. También puedes crearlo a mano:

```bash
touch AGENTS.md
```

Si quieres instrucciones solo para Colmena:

```bash
mkdir -p .colmena
touch .colmena/AGENTS.md
```

Dónde ponerlo:

| Archivo | Para qué |
| ------- | -------- |
| `AGENTS.md` | Reglas que sirven para cualquier herramienta de IA que use el proyecto |
| `.colmena/AGENTS.md` | Reglas solo para Colmena |
| `~/.colmena/AGENTS.md` | Tus reglas personales, para los proyectos que no tienen instrucciones propias |

## Una estructura que funciona

Corto, claro y accionable. Puedes empezar con secciones como estas:

```markdown
# Guía del repositorio

## Estructura

Las carpetas principales y dónde va el código nuevo.

## Comandos

- `npm install`: instala las dependencias.
- `npm test`: corre las pruebas.
- `npm run build`: compila el proyecto.

## Estilo de código

El formato, los nombres y las costumbres del framework.

## Pruebas

Cuándo agregar pruebas y qué comandos correr.

## Pull requests

Cómo escribir los commits, qué revisar antes de abrir un pull request, si llevan capturas o notas de versión.

## Notas para el agente

Reglas para agentes de IA, como archivos que no se tocan o comprobaciones antes de terminar.
```

No hacen falta todas. Deja solo las que ayudan en este repositorio.

## Cómo escribirlo

### Comandos concretos

Bien:

```markdown
## Comandos

- `npm install`: instala las dependencias.
- `npm test`: corre todas las pruebas.
- `npm run build`: revisa los tipos y compila.
```

Mal:

```markdown
Corre los comandos de siempre antes de terminar.
```

### Reglas explícitas

Bien:

```markdown
## Pruebas

Agrega o actualiza pruebas cuando cambies un comportamiento. Antes de dar algo
por terminado, corre `npm test` si solo cambiaste pruebas y `npm run build` si
cambiaste código.
```

Mal:

```markdown
Asegúrate de que todo funcione.
```

### Datos del repositorio

Bien:

```markdown
## Estructura

- `src/` tiene el código de la aplicación.
- `tests/` tiene las pruebas automáticas.
- `docs/` tiene la documentación para usuarios.
```

Mal:

```markdown
Es un proyecto TypeScript normal.
```

### Límites de seguridad

Bien:

```markdown
## Seguridad

No subas claves de API ni tokens. Las credenciales locales van en
`~/.colmena/settings.json` y los ejemplos del proyecto llevan valores falsos.
```

Mal:

```markdown
Cuidado con los secretos.
```

## Un ejemplo completo

```markdown
# Guía del repositorio

## Estructura

- `src/` tiene el código de la aplicación.
- `src/tests/` tiene las pruebas automáticas.
- `docs/` tiene la documentación para usuarios.
- `config/` tiene ejemplos de configuración.

## Comandos

- `npm install`: instala las dependencias.
- `npm test`: corre las pruebas automáticas.
- `npm run build`: revisa y compila.

## Estilo de código

TypeScript. Código legible, nombres claros y el mismo formato que el resto.
No metas refactorizaciones que no tienen que ver con la tarea.

## Pruebas

Agrega pruebas cuando cambies un comportamiento. Corre primero la prueba más
cercana al cambio y después `npm test` o `npm run build` antes de terminar.

## Notas para el agente

- No subas secretos ni archivos locales generados.
- Respeta los cambios que ya hizo el usuario.
- Si no pudiste correr alguna comprobación, explica por qué.
```

## AGENTS.md, skills y MCP

| Mecanismo | Para qué sirve |
| --------- | -------------- |
| `AGENTS.md` | Las reglas del repositorio que duran: comandos, estilo y cómo se comprueba un cambio |
| Skill | Flujos de trabajo reutilizables, conocimiento de un tema, plantillas, scripts y documentos de referencia |
| MCP | Herramientas externas y datos en vivo, como GitHub, un navegador o una base de datos |

En la práctica:

- "Cómo funciona este proyecto" va en `AGENTS.md`.
- "Cómo se hace este tipo de tarea" va en una skill.
- Lo que necesita un servicio externo va por MCP.

## Mantenerlo al día

- Actualiza los comandos cuando cambie el proyecto.
- Borra las reglas que ya no valen.
- Mantenlo corto; prioriza lo frecuente, lo importante y lo que es fácil olvidar.
- No pongas secretos.
- Si una regla vale solo para la tarea de hoy, dila en la conversación.
