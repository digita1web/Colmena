# Hoja de ruta de Colmena

Queremos que DeepSeek, usado con Colmena, entregue trabajo a la altura de los mejores modelos. Ninguna herramienta hace más inteligente a un modelo, pero sí puede lograr que se equivoque menos, revise lo que hizo y no deje cosas a medias. Antes de dar por bueno un paso lo medimos con el banco de pruebas de `bench/`.

La aprobamos el 23 de diciembre de 2026 y avanzamos en este orden.

## Hecho

- Revisión de calidad y seguridad, verificación con pedido de pruebas e informe de calidad (ver [calidad.md](calidad.md)).
- Variables de entorno `COLMENA_*`.
- Privacidad: Colmena no envía reportes de uso, la búsqueda web va a DeepSeek y el servicio del Deep Code original solo se usa con una clave Plus.
- Primera medición con el banco de pruebas (`bench/results/2026-12-23/ANALISIS.md`).
- Revisor independiente: subagentes de solo lectura para revisar, con `deepseek-v4-pro`, y para explorar el código. Colmena lanza la revisión sola cuando el cambio es grande.
- Reglas para que la documentación, los comentarios y los commits que escribe Colmena se lean como escritos por una persona.
- Subagentes de solo lectura de verdad: solo pueden correr comandos de lectura y Colmena deshace cualquier cambio que hagan.
- Detector de inyección de shell en JavaScript, TypeScript, Python, Go, PHP y Ruby.

- Medición del revisor: se queda en `deepseek-v4-pro` y solo revisa los cambios grandes (3 archivos u 80 líneas).
- Versión 0.8.0 publicada en GitHub (24 de diciembre de 2026), con la extensión y el instalador del comando adjuntos.
- Página web en https://digita1web.github.io/Colmena/.

## En curso

- Conectores, sobre el estándar MCP. Fase 1 hecha: conectores remotos por Streamable HTTP con la librería oficial `@modelcontextprotocol/client`, con clave en `headers` (ver `docs/mcp.md`). Fase 2 hecha: inicio de sesión con el navegador (OAuth) desde `/mcp`, con los tokens en el llavero (`secret-tool`) o en un archivo privado. Fase 3 hecha: `/conectores` con 15 conectores oficiales verificados y búsqueda en el registro oficial de MCP. Fase 4 hecha: cada conector pregunta antes de herramientas que pueden escribir (ajustable con `approval`), se cierra sesión y se quita desde `/mcp`, y `colmena --doctor` revisa los conectores.
- Modelo para cada tarea: planear, depurar y revisar corren en `deepseek-v4-pro` y el resto en el modelo principal. Si una comprobación falla tres veces seguidas, o sigue fallando después de que la puerta devolvió al agente, Colmena le pide la causa a un subagente de depuración. Medido el 25 de diciembre (`bench/results/2026-12-25-debug/ANALISIS.md`): la depuración no se activó porque flash resolvió solo las tareas de depuración, y flash no pidió un plan en ninguna tarea difícil, así que el plan tiene que pedirlo Colmena.
- Publicar en las tiendas. Faltan las cuentas del Marketplace de VS Code y de Open VSX y la primera clave de npm; los pasos están en `docs/publicar.md`. Cuando existan, basta con relanzar el flujo del release v0.8.0 en GitHub Actions.
- Registrar la página en Google Search Console y enviar el sitemap.

## Siguiente

1. Exigir un plan en las tareas grandes y verificarlo paso a paso.
2. Dar al modelo herramientas para buscar en el código, en vez de que lo haga todo con comandos de terminal, para que no se pierda en proyectos grandes.
3. Hacer más sólido el trabajo con imágenes. Pegarlas ya funciona; falta la vista previa y confirmar que el modelo de verdad las vio, en la terminal y en VS Code.
4. Subagentes que puedan editar y que trabajen en paralelo.
5. Agregar al banco tareas más difíciles, para medir cada uno de estos pasos.

## Después

- Medir la cobertura de las pruebas (opcional).
- Sumar semgrep como opción para cubrir más casos de seguridad.
- Llevar `/consumo`, `/contexto` y `/ajustes` al panel de VS Code y traducir el panel de trayectoria.
