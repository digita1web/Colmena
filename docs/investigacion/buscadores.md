# Que Colmena aparezca en los buscadores

Fecha: 29 de diciembre de 2026.

## Cómo está

Busqué "Colmena agente de programación DeepSeek" y "colmena coding agent". En la primera salen el Marketplace, el repositorio, sus versiones y el artículo de dev.to; la página web no aparece. En la segunda, Colmena comparte resultados con otros proyectos del mismo nombre: `Xzorez/colmena` (varios agentes de programación en una ventana), `4rth4S/colmena` (permisos para Claude Code, con el paquete `colmena` de Rust), `colmena-mcp` y la herramienta de despliegue de NixOS. "Colmena" sola no se puede ganar; lo que sí se puede es "Colmena IA", "Colmena DeepSeek" y "Colmena agente de programación", y que la web sea el resultado principal de esas búsquedas.

La ficha de npm enlazaba al repositorio en vez de a la web y tenía seis palabras clave.

## Qué hacen los proyectos que salen bien

- Google toma el nombre del sitio de los datos estructurados `WebSite` de la página principal, con `name` y `alternateName` ("Colmena IA"). Un `Organization` con `logo` (de al menos 112 px) le da el ícono.
- Cada ficha (npm, Marketplace, Open VSX, GitHub) enlaza a la misma web. Son enlaces de sitios con mucha autoridad.
- Un `llms.txt` en la raíz, según la propuesta de llmstxt.org, resume el proyecto para los asistentes de IA que buscan en la web. Ahí también se aclara que no es ninguno de los otros proyectos con el mismo nombre.
- Search Console y Bing Webmaster Tools con el sitemap. Bing además alimenta a DuckDuckGo y a la búsqueda de ChatGPT.
- Las listas conocidas, como `awesome-deepseek-integration`, dan enlaces y visitas.

## Qué hice

- Título de la web con "Colmena IA", `WebSite` y `Organization` en el JSON-LD, nombres alternativos en `SoftwareApplication` y `application-name`.
- `site/llms.txt`.
- La ficha de npm (que arma `scripts/pack-cli.mjs`) enlaza a la web y tiene más palabras clave. Se ve al publicar la 0.9.8.
- Más temas en el repositorio de GitHub.

Queda: Bing Webmaster Tools, un dominio propio si se decide, y la inscripción en `awesome-deepseek-integration`.
