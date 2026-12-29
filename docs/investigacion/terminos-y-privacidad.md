# Términos y privacidad

Fecha: 29 de diciembre de 2026. Después de la 0.9.8.

Colmena no tenía ni términos ni política de privacidad. Antes de escribirlos miré cómo los resuelven cuatro herramientas parecidas, y también el código de Colmena, para no prometer nada que no se cumpla.

## Lo que hacen otros

Roo Code tiene un `PRIVACY.md` en la raíz del repositorio, corto y ordenado según adónde va cada dato. El código y los archivos se quedan en tu equipo, y los fragmentos que hacen falta se mandan al proveedor de IA que elegiste. Los comandos corren en tu equipo. Las claves se guardan en tu equipo y solo llegan a ese proveedor. Aparte, cuenta qué telemetría junta (anónima, con PostHog, encendida por defecto y fácil de apagar), qué terceros intervienen y que cada proveedor de IA tiene su propia política. Termina con cómo avisan los cambios y un contacto. Es el modelo que más se parece a Colmena.

Gemini CLI tiene `docs/resources/tos-privacy.md`. Separa dos cosas: el programa tiene licencia Apache 2.0, y los términos y la privacidad que se aplican son los del servicio de Google que usas, que dependen de cómo inicias sesión. Lo resuelve con una tabla que lleva a cada documento, y explica cómo apagar las estadísticas de uso. De ahí tomo esa separación: la licencia rige el código, y los datos que mandas al modelo quedan bajo los términos de tu proveedor.

Aider tiene una política de sitio web clásica, porque junta analítica de su herramienta y de su página, con cookies y socios de analítica. Cline publica un aviso de empresa con cuentas, pagos y marketing, y separa el caso de usar tus propias claves (Cline no ve nada) del de usar sus claves. Ninguno de los dos aplica a Colmena, que no tiene cuentas, ni pagos, ni analítica. Lo que sí tomo de Cline es la advertencia de que algunos proveedores pueden usar lo que les mandas para entrenar.

Ninguno de estos proyectos tiene términos de uso para el programa en sí más allá de la licencia. Los términos de verdad aparecen cuando hay un servicio: una cuenta, claves del propio proyecto o un plan de pago.

## Lo que hace Colmena, según el código

- No hay telemetría. `telemetryEnabled` y `TELEMETRY_ENABLED` se aceptan por compatibilidad, pero no hacen nada, y `colmena --doctor` corre el comprobador de calidad con `AISLOP_NO_TELEMETRY` y `DO_NOT_TRACK`.
- Las peticiones al modelo van a `BASE_URL`: DeepSeek por defecto, u OpenRouter u otro compatible si lo configuras.
- La búsqueda web oficial va a DeepSeek (`/v1/tools/search`, en `tools/deepseek-search.ts`). Los archivos e imágenes que adjuntas pasan por la Files API de DeepSeek, y sus identificadores quedan en `~/.colmena/files-api-cache.json`, sin la clave.
- `LookupLibrary` solo lee archivos instalados y no usa la red.
- El comando instalado desde npm pregunta a `registry.npmjs.org` si hay una versión nueva (`update-check.ts`). La extensión de VS Code baja `sharp` del mismo registro cuando hace falta (`sharp-loader.ts`).
- Los conectores MCP solo se conectan a los servidores que tú agregas. Sus credenciales van al llavero del sistema o, si no hay, a `~/.colmena/mcp-auth` con permisos `0600`.
- En tu equipo quedan `~/.colmena/settings.json` (con tu clave), las sesiones en `~/.colmena/projects/`, el historial en `~/.colmena/history.jsonl` y los informes de calidad en `~/.colmena/projects/<proyecto>/reports/`.
- La web es una página estática en GitHub Pages, sin cookies ni analítica. Las fuentes salen de Google Fonts, así que Google y GitHub ven la IP de quien la visita.

DeepSeek dice en su política de privacidad que guarda los datos en la República Popular China, y sus términos de la plataforma se rigen por la ley de China continental. La privacidad tiene que decirlo con claridad, para que cada persona elija proveedor sabiendo eso.

## Qué voy a hacer

- `docs/privacidad.md` y `docs/privacy_en.md`, con la estructura de Roo Code: adónde va cada dato, qué queda en tu equipo, qué no hace Colmena, terceros con enlace a sus políticas, cómo borrar tus datos, cambios y contacto.
- `docs/terminos.md` y `docs/terms_en.md`, con la separación de Gemini CLI: la licencia Apache 2.0 rige el código, y los servicios que usas tienen sus propios términos. Agrego lo que hace falta para un agente que edita y ejecuta: que tú revisas y respondes por lo que haces con él, el uso que no se permite, el aviso de que se entrega sin garantía (el mismo de la licencia), el nombre y el logo, y que Colmena no está afiliada a ningún proveedor.
- `site/privacidad.html` y `site/terminos.html`, con el mismo estilo de la página, enlazadas desde el pie y el sitemap.
- Enlaces en los dos README.

Límite: estos textos describen lo que hace el programa. No son una opinión legal.
