# Investigación: trabajos grandes, menos errores y una biblioteca de herramientas

Fecha: 28 de diciembre de 2026.

Tres ideas que se apoyan entre sí: que Colmena pueda con tareas largas, que el modelo siga el camino correcto porque Colmena se lo exige y no porque se acuerde, y que el modelo busque las herramientas en una biblioteca en vez de cargarlas todas.

## 1. Biblioteca de herramientas (búsqueda de herramientas)

**El problema.** Según la documentación de Anthropic, un modelo elige peor la herramienta correcta cuando tiene más de 30 a 50 disponibles. Además, las definiciones ocupan mucho: cinco conectores comunes (GitHub, Slack, Sentry, Grafana y Splunk) suman unos 55 000 tokens antes de empezar a trabajar ([Anthropic, tool search tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool)).

**Cómo lo resuelven.**
- El modelo arranca con pocas herramientas: las 3 a 5 más usadas y una herramienta para buscar.
- Cuando necesita otra, la busca por nombre o descripción y recibe solo las que coinciden (5 por defecto).
- Anthropic informa que así se ahorra más del 85 % de esos tokens y que la elección sigue siendo buena con miles de herramientas.

La búsqueda de Anthropic corre en sus servidores y solo sirve para Claude, pero el mismo documento explica cómo hacerla en el propio programa. Para DeepSeek, Colmena tendría que hacerla así.

**Qué tener en cuenta en Colmena.** DeepSeek cobra 50 veces menos por los tokens que se repiten del pedido anterior. Si cada herramienta descubierta cambia la lista de herramientas que va al principio del pedido, se rompe esa caché. Hay que medir dónde agregar las herramientas descubiertas para no perderla, por ejemplo al final de la conversación y no en la lista inicial.

**Qué entraría en la biblioteca.**
- Las herramientas de los conectores MCP.
- Las de los subagentes personalizados.
- Herramientas propias de Colmena para tareas grandes, de la sección 3.

## 2. Que el modelo escriba un programa en vez de muchas llamadas ("code mode")

**La idea.** En vez de llamar herramientas una por una, el modelo escribe un pequeño programa que las usa: repite, decide, corre en paralelo y pasa datos de una llamada a la siguiente sin leerlos todos. Cloudflare la publicó en septiembre de 2025 ([Code Mode](https://blog.cloudflare.com/code-mode/)). Su argumento es que los modelos vieron muchísimo código real y pocos ejemplos de llamadas a herramientas, así que escriben código mejor de lo que encadenan llamadas. Después la adoptaron Anthropic y OpenAI, que la llaman programmatic tool calling, y también OpenCode y goose.

**Por qué sirve para trabajos grandes.** Una tarea que toca 200 archivos o 50 llamadas a un conector se vuelve un solo programa. Se gastan menos tokens, hay menos pasos donde equivocarse y el resultado intermedio no llena la conversación.

**Por qué encaja con Colmena.** El programa tiene que correr aislado, sin internet y solo con las herramientas autorizadas, como en Cloudflare. Colmena ya tiene ese aislamiento en Linux y macOS.

## 3. Trabajos grandes con reglas que se cumplen ("spec-driven")

**Cómo lo hacen.**
- **Kiro, de AWS (cerrado):** obliga a escribir requisitos, diseño y lista de tareas antes del código, y una persona aprueba cada etapa. Con la lista de tareas arma un grafo de dependencias y corre en paralelo las tareas que no dependen entre sí.
- **Las alternativas abiertas (licencia MIT):** GitHub Spec Kit, OpenSpec, cc-sdd y BMAD producen los mismos archivos.

**El hueco.** Una comparación señala que escribir la especificación y hacerla cumplir son problemas distintos. En las herramientas abiertas, la especificación es un archivo de texto que el agente puede seguir o no. Ninguna obliga a cumplir el flujo como lo hace Kiro con sus aprobaciones ([MarkTechPost, mayo de 2026](https://www.marktechpost.com/2026/05/08/9-best-ai-tools-for-spec-driven-development-in-2026-kiro-bmad-gsd-and-more-compare/), [testmuai](https://www.testmuai.com/blog/spec-driven-development-tools/)).

**Lo que Colmena ya tiene para cerrar ese hueco.**
- La puerta de verificación, que no deja terminar con las comprobaciones fallando.
- Los hooks, que corren reglas fijas en momentos fijos.
- La revisión del plan y los subagentes.

Lo que falta es usarlos para que cada tarea de la lista se verifique antes de pasar a la siguiente, y para correr en paralelo las que no dependen entre sí. Así la especificación no queda como texto: Colmena la hace cumplir.

## Lo que haría única a Colmena

Juntar las tres, con DeepSeek y en español:

1. Una lista de tareas que Colmena hace cumplir: cada tarea se verifica antes de la siguiente, y las independientes corren en paralelo con subagentes.
2. Una biblioteca donde el modelo encuentra las herramientas que necesita, sin cargarlas todas ni romper la caché.
3. Programas que corren aislados para las partes repetitivas de una tarea grande.

## Antes de implementar

1. Leer el código de GitHub Spec Kit y OpenSpec (formato de la lista de tareas) y de cc-sdd (cómo lo conecta con el agente).
2. Leer la receta de búsqueda de herramientas con embeddings de Anthropic y cómo lo hace OpenCode con DeepSeek, si lo hace.
3. Leer cómo hace Code Mode el aislamiento del programa (el paquete `agents/codemode` de Cloudflare) y compararlo con el aislamiento de Colmena.
4. Medir en el banco, con tareas grandes nuevas, cuánto mejora cada parte y cuánto cuesta. Gasta saldo de DeepSeek: estimar el costo antes.

## Medición: qué le pasa a la caché de DeepSeek al cambiar la lista de herramientas (28 de diciembre de 2026)

Dos guiones contra la API de DeepSeek (`deepseek-flash`, sin modo de pensamiento), con las herramientas reales de Colmena (`getTools`) y documentación del proyecto como contenido. Costo total: 0,029 dólares.

**Prompt de sistema largo y conversación corta** (26 000 tokens, casi todo en el prompt de sistema):

| Pedido | Caché aprovechada |
| --- | --- |
| Misma lista de herramientas, un turno más | 99,5 % |
| Herramienta nueva agregada al final de la lista | 99,1 % |
| Herramienta nueva enviada como mensaje al final | 99,2 % |
| Herramienta nueva agregada al principio de la lista | 90,9 % |

**Prompt de sistema corto y conversación larga** (21 600 tokens, casi todo en la conversación):

| Pedido | Caché aprovechada | Costo del pedido |
| --- | --- | --- |
| Misma lista de herramientas, un turno más | 99,0 % | 0,0002 |
| Herramienta nueva agregada al final de la lista | 9,5 % | 0,0059 |
| Herramienta nueva agregada al principio de la lista | 0 % | 0,0065 |

**Conclusión.** DeepSeek pone la lista de herramientas después del prompt de sistema y antes de la conversación. Cambiar la lista conserva el prompt de sistema en caché, pero obliga a cobrar de nuevo toda la conversación: en una sesión larga, ese pedido cuesta unas 30 veces más.

Esto confirma lo que encontró la investigación del código (`trabajos-grandes-codigo.md`): hoy, cuando un conector MCP se conecta, se desconecta o cambia sus herramientas en medio de una sesión (`initMcpServers`, `addMcpServers` y siguientes en `session.ts`), se pierde la caché de toda la conversación. La biblioteca de herramientas tiene que mantener la lista fija durante toda la sesión y entregar las herramientas encontradas como mensajes al final, que en la primera prueba conservaron el 99,2 %.

## Prueba en vivo de la biblioteca de herramientas (28 de diciembre de 2026)

Con la API real de DeepSeek (`deepseek-flash`), el prompt y las herramientas reales de Colmena, y una biblioteca de cuatro herramientas de conectores (GitHub, Slack, Supabase) cuya respuesta era simulada. El pedido fue abrir un issue en un repositorio de ejemplo. El modelo:

1. buscó con `ToolSearch` "create issue in github repository";
2. llamó `CallTool` con el nombre exacto `mcp__github__create_issue` y los argumentos correctos (`repo` y `title`, sin inventar `body`);
3. respondió en español que el issue estaba creado.

Costo: 0,0014 dólares. La corrió el dueño en su terminal, porque el clasificador de seguridad no dejó correrla a Claude.
