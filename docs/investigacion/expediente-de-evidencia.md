# Investigación: expediente de evidencia del código escrito por IA

Fecha: 28 de diciembre de 2026.

## El problema

Las empresas adoptan agentes de código mucho más rápido de lo que pueden controlarlos:

- **Black Duck, junio de 2026:** de 831 ingenieros de empresa, el 97 % usa asistentes de IA, pero solo el 30 % tiene control formal sobre el código que generan: seguimiento, análisis y revisión.
- **Encuesta de Stack Overflow de 2026:** con 30 903 respuestas, el 48 % confía en lo que produce la IA solo cuando es fácil de verificar.
- **Grant Thornton, citado por IBM:** el 78 % de los directivos no está seguro de poder pasar una auditoría independiente de gobierno de IA en 90 días.

Fuentes: [nerdleveltech](https://nerdleveltech.com/ai-coding-governance-gap), [flynaut](https://www.flynaut.com/insights/ai-coding-tools-governance-developer-survey), [remio](https://www.remio.ai/post/the-ai-agent-governance-paradox-96-of-enterprises-use-them-12-can-govern-them).

## Qué existe

Herramientas de código abierto que registran qué agente escribió cada línea:

- **Git AI** (Apache-2.0): los agentes marcan lo que escriben y el registro se guarda en git notes, en `refs/notes/ai`. Sobrevive a rebase, squash y cherry-pick, y trae `git ai blame` y `git ai stats`.
- **agentdiff** (Apache-2.0): registra cada atribución firmada con ed25519, en referencias propias de git, y puede exigir reglas con `agentdiff policy check`.
- **Agent Blame** (Apache-2.0): guarda la atribución junto a git blame, con extensiones para navegador.
- **Agent Trace:** un formato JSON abierto, en borrador v0.1.0, que une rangos de código con el modelo y la conversación que los produjo.

Ninguna de las cuatro registra si se corrieron las pruebas ni si pasaron, ni qué permisos aprobó una persona, y ninguna produce un informe de auditoría ([repowise](https://repowise.dev/blog/engineering/ai-code-provenance-which-code-agents-wrote)). Dicen quién escribió el código, no si se comprobó que funciona.

## Qué tiene Colmena que las demás no

Colmena ya guarda, en cada tarea, la mayor parte de lo que falta:

- **Verificación:** qué comprobaciones del proyecto corrió el agente (pruebas, lint, tipos), cuáles pasaron y cuáles no.
- **Calidad:** el informe ISO 25010 de cada tarea.
- **Permisos:** cada permiso que la persona aprobó o negó, y para qué comando.
- **Aislamiento:** cómo corrió cada comando, si dentro del aislamiento o fuera con aprobación.
- **Modelo y conversación:** qué modelo trabajó y en qué sesión.

## La idea

Un **expediente de evidencia** por cada cambio:

- qué escribió la IA, línea por línea, en el formato Agent Trace para ser compatible con las otras herramientas;
- qué se comprobó y con qué resultado;
- qué aprobó una persona;
- cómo corrió cada comando;
- el informe de calidad.

Todo firmado con ed25519, como hace agentdiff, para que no se pueda alterar sin que se note, y guardado en git notes junto a cada commit. Después se puede pedir un informe en español, en PDF o Markdown, para una revisión o una auditoría.

Así se cubre la desconfianza que mide la encuesta: no basta con saber que el código lo escribió una IA; hace falta saber si se verificó y quién lo autorizó.

## Antes de implementar

1. Leer el código de Git AI y de agentdiff: cómo marcan los cambios, cómo usan git notes y cómo firman.
2. Leer el borrador de Agent Trace y decidir si Colmena lo escribe tal cual o con extensiones para la verificación y los permisos.
3. Revisar qué piden las normas de gestión de IA (ISO/IEC 42001) y los controles de auditoría (SOC 2) sobre el código generado. La búsqueda inicial no encontró requisitos explícitos.
4. Definir qué no debe guardarse: claves, contenido de archivos `.env` o texto de la conversación con datos personales.
