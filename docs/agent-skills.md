# Skills

## Cuándo conviene una skill

Una skill vale la pena cuando un conjunto de instrucciones:

- Se usa en muchas tareas, como revisar código, preparar una versión o generar un informe.
- Es demasiado largo o detallado para pegarlo en cada pedido.
- Viene con recursos: plantillas, scripts, esquemas, ejemplos o documentos de referencia.
- Responde a una situación clara, como "llenar un formulario PDF" o "crear una migración de base de datos para este proyecto".

No conviene para:

- Lo que vale para una sola tarea.
- Reglas cortas del repositorio, que van en `AGENTS.md`.
- Acciones sobre servicios externos en vivo, que van en herramientas MCP.

## Dónde las busca Colmena

Colmena busca skills en este orden. Si dos tienen el mismo `name`, se queda con la de mayor prioridad.

| Prioridad | Alcance | Ruta | Para qué |
| --------- | ------- | ---- | -------- |
| 1 | Proyecto | `./.colmena/skills/` | Skills del proyecto para Colmena |
| 2 | Proyecto | `./.agents/skills/` | Skills del proyecto compartidas con otros agentes |
| 3 | Proyecto | `./.claude/skills/` | Skills del proyecto escritas para Claude Code |
| 4 | Usuario | `~/.colmena/skills/` | Tus skills para Colmena |
| 5 | Usuario | `~/.agents/skills/` | Tus skills compartidas con otros agentes |
| 6 | Usuario | `~/.claude/skills/` | Tus skills de Claude Code |
| 7 | Global | incluidas | Las skills que trae Colmena |

Si vienes de Claude Code, tus skills funcionan tal cual, sin moverlas. Si dos skills se llaman igual, gana la que está más arriba en la tabla. Los scripts que traen las skills de tu carpeta personal se pueden correr dentro del aislamiento: esas carpetas se ven en solo lectura, aunque el resto de `~/.claude` y `~/.colmena` sigue escondido, porque ahí se guardan credenciales.

Por ejemplo:

```text
.colmena/
└── skills/
    └── revision-de-codigo/
        ├── SKILL.md
        ├── checklist.md
        └── scripts/
            └── juntar-diff.sh
```

## La skill más simple

Cada skill vive en su propia carpeta y tiene un `SKILL.md`.

```markdown
---
name: revision-de-codigo
description: Revisa cambios de código buscando errores, regresiones, riesgos de seguridad y pruebas que faltan. Úsala cuando el usuario pida una revisión, revisar un pull request, revisar un diff o comprobar algo antes de fusionar.
---

# Revisión de código

Revisa con mentalidad de revisor. Los errores, las regresiones, los problemas de
seguridad y las pruebas que faltan van antes que los comentarios de estilo.

## Pasos

1. Lee el diff y el código que lo rodea.
2. Lista primero los hallazgos, del más grave al menos grave.
3. Indica archivo y línea en cada hallazgo.
4. Si no encontraste nada, dilo y menciona los riesgos o las pruebas que faltan.
```

Puedes escribir tus skills en español. El modelo las entiende igual, y una descripción en español coincide mejor con lo que escriben quienes trabajan en español.

## El encabezado de `SKILL.md`

Colmena lee el encabezado YAML al principio de `SKILL.md`.

| Campo | Obligatorio | Qué hace Colmena | Recomendación |
| ----- | ----------- | ---------------- | ------------- |
| `name` | Recomendado | Es el nombre único de la skill. Si falta, usa el nombre de la carpeta y cambia `_` por `-` | Minúsculas, números y guiones, igual que la carpeta |
| `description` | Recomendado | Sirve para elegirla sola y se muestra en `/skills` y en el menú de `/` | Di qué hace, cuándo usarla y las palabras con que se suele pedir |
| `metadata.allow-implicit-invocation` | Opcional | Con `false`, la skill no se elige sola, pero se puede elegir a mano | Para skills que solo quieres usar a pedido |

Por ejemplo:

```yaml
---
name: migracion-db
description: Crea y revisa migraciones de base de datos de este proyecto. Úsala cuando el usuario pida agregar columnas, cambiar el esquema, escribir migraciones o comprobar que se pueden revertir.
metadata:
  allow-implicit-invocation: false
---
```

> Por ahora Colmena solo interpreta esos campos. Otros campos pueden servir para compatibilidad con otras herramientas o como documentación, pero no limitan los permisos de Colmena.

## Una buena `description`

La `description` es lo que más pesa para encontrar la skill. Al elegir skills solas, Colmena le pasa al modelo solo el `name` y la `description` de cada una, así que cuanto más concreta, mejor funciona.

Un patrón que sirve:

```text
<Qué hace la skill>. Úsala cuando <tipo de tarea, tipo de archivo, tema, frases del usuario o palabras clave>.
```

Bien:

```yaml
description: Extrae tablas de archivos PDF, llena formularios PDF y une documentos. Úsala cuando trabajes con PDF, formularios, facturas, estados de cuenta o extracción de documentos.
```

```yaml
description: Genera rutas, servicios y modelos de petición de FastAPI. Úsala cuando edites un proyecto FastAPI, agregues endpoints, configures dependencias o actualices el esquema OpenAPI.
```

Mal:

```yaml
description: Ayuda con documentos
description: Skill útil del proyecto
description: Instrucciones de herramientas
```

Para revisar:

- Di la capacidad concreta, no solo el tema.
- Di cuándo se usa, no solo qué resultado da.
- Incluye las palabras que la gente suele escribir.
- Nombra los tipos de archivo, frameworks, comandos o temas que importan.
- Evita frases tan amplias que la skill se active en tareas que no tienen que ver.

## El cuerpo de la skill

El cuerpo de `SKILL.md` se escribe para un agente, no para un lector cualquiera: directo, accionable y fácil de comprobar.

Una estructura que funciona:

```markdown
# Nombre de la skill

Para qué sirve, en una o dos frases.

## Cuándo usarla

- Úsala cuando ...
- No la uses cuando ...

## Pasos

1. Lee ...
2. Corre ...
3. Edita ...
4. Comprueba ...

## Reglas

- Conserva ...
- Nunca ...
- Pregunta al usuario cuando ...

## Ejemplos

...
```

Al escribirla:

- Usa pasos en imperativo, como "Lee primero el esquema" o "Corre las pruebas después de editar".
- Escribe las restricciones obligatorias como reglas explícitas.
- Marca los límites de las operaciones riesgosas, como borrar archivos, migrar datos o mandar peticiones.
- Explica los casos comunes, como "si no hay archivo de configuración, busca primero en las rutas por defecto".
- Saca de `SKILL.md` el material de referencia largo.

## Archivos de apoyo

Una skill puede tener archivos junto a `SKILL.md`:

```text
mi-skill/
├── SKILL.md
├── references/
│   └── api.md
├── examples/
│   └── peticion.json
├── scripts/
│   └── validar.py
└── templates/
    └── informe.md
```

Sirven para lo que haría a `SKILL.md` demasiado largo o difícil de recorrer:

- Documentos largos, especificaciones y notas de API en `references/`.
- Ejemplos de entrada y salida en `examples/`.
- Comandos reutilizables en `scripts/`.
- Esqueletos de documentos o de código en `templates/`.
- En `SKILL.md`, explica cuándo hace falta cada archivo.

Por ejemplo:

```markdown
## Pasos

1. Lee `references/esquema.md` antes de cambiar los tipos generados.
2. Usa `templates/migracion.sql` para crear una migración nueva.
3. Corre `python scripts/revisar_migracion.py <archivo>` antes de dar por terminado.
```

## Cómo se usan

Una skill se puede activar sola o a mano.

### Sola

Después de cada mensaje tuyo, Colmena mira el `name` y la `description` de las skills disponibles y elige las que corresponden a la tarea. Las elegidas se cargan en la sesión.

- Una skill ya cargada no se vuelve a cargar en la misma sesión.
- Una skill con `metadata.allow-implicit-invocation: false` no se carga sola.
- La elección tiene en cuenta las instrucciones de `AGENTS.md`.
- Si ninguna corresponde, no se carga ninguna.

### A mano

Escribe `/` en el cuadro de texto para abrir el menú de skills y comandos y elige una. `/skills` muestra todas.

| Comando | Qué hace |
| ------- | -------- |
| `/` | Abre el menú de skills y comandos |
| `/skills` | Muestra las skills disponibles |
| `/<nombre-de-la-skill>` | Elige esa skill en el menú |

## Activar y desactivar skills

Con `enabledSkills` en `settings.json` activas o desactivas skills por nombre:

```json
{
  "enabledSkills": {
    "revision-de-codigo": true,
    "migracion-db": false
  }
}
```

- Las skills que no aparecen están activas.
- Con `false` se ocultan todas las skills con ese nombre.
- Lo que diga el proyecto reemplaza lo del usuario, skill por skill.

Más detalles en [configuration.md](configuration.md).

## Skills, `AGENTS.md` y MCP

| Mecanismo | Sirve para | No sirve para |
| --------- | ---------- | ------------- |
| `AGENTS.md` | Reglas del repositorio que duran: estilo, comandos de prueba, costumbres del equipo | Flujos complejos reutilizables o instrucciones para varios proyectos |
| Skill | Flujos reutilizables, conocimiento de un tema, plantillas, scripts, documentos de referencia | Requisitos de una sola tarea |
| MCP | Sistemas externos, datos en vivo, navegadores, bases de datos, GitHub | Instrucciones que son solo texto |

En la práctica:

- Las reglas del repositorio van en `AGENTS.md`.
- Los flujos reutilizables van en skills.
- Las acciones sobre servicios externos van por MCP.

## Ejemplo: una skill para preparar versiones

```markdown
---
name: revisar-version
description: Prepara y comprueba una versión del proyecto. Úsala cuando el usuario pida publicar, sacar una versión, subir el número de versión, actualizar el changelog o hacer las comprobaciones previas.
---

# Revisar versión

Prepara una versión segura de este repositorio.

## Pasos

1. Lee `package.json` y el changelog.
2. Revisa los commits o el diff desde la última etiqueta de versión.
3. Cambia la versión y el changelog solo si el usuario lo pide.
4. Corre las pruebas y la compilación del proyecto.
5. Informa la versión, los archivos cambiados, el resultado de las comprobaciones y los riesgos pendientes.

## Reglas

- No publiques paquetes si el usuario no lo pidió.
- No crees ni subas etiquetas de git sin aprobación explícita.
- Respeta el estilo del changelog.
```

## Si algo falla

### La skill no aparece en `/skills`

Revisa que:

1. La carpeta esté en uno de los lugares donde busca Colmena.
2. El archivo se llame `SKILL.md`.
3. `SKILL.md` esté dentro de su propia carpeta, como `.colmena/skills/mi-skill/SKILL.md`.
4. `enabledSkills` no la tenga en `false`.
5. Otra skill con el mismo nombre y más prioridad no la esté tapando.

### No se activa sola cuando debería

Revisa que:

1. La `description` diga con claridad cuándo usarla y con qué palabras se pide.
2. La skill no sea tan amplia que el modelo no sepa dónde termina.
3. `metadata.allow-implicit-invocation` no esté en `false`.
4. El pedido mencione el tema o el tipo de archivo con suficiente claridad.

### La skill es demasiado larga

1. Deja en `SKILL.md` los pasos y las reglas principales.
2. Pasa la documentación larga a `references/`.
3. Pasa los comandos repetidos a `scripts/`.
4. Explica cuándo tiene que leer el agente cada archivo de apoyo.

## Referencias

- [Especificación de Agent Skills](https://agentskills.io/specification)
