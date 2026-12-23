# Hoja de ruta de Colmena

Objetivo: que DeepSeek, usado con Colmena, entregue trabajo de la calidad que se espera de los mejores modelos. Ninguna herramienta hace a un modelo más inteligente; lo que sí se puede es que se equivoque menos, revise su trabajo y no deje cosas a medias. Cada paso se mide con el banco de pruebas (`bench/`) antes de darlo por bueno.

Aprobada el 2026-12-23. Se avanza en este orden.

## Hecho

- Puerta de calidad y seguridad, puerta de verificación con pedido de pruebas, informe de calidad. Ver [calidad.md](calidad.md).
- Variables de entorno `COLMENA_*`.
- Privacidad: sin reportes de uso; la búsqueda web va a DeepSeek; el servicio de DeepCode original solo con clave Plus.

## En curso

- **Medir las mejoras** con el banco: 8 tareas, con y sin mejoras, 3 veces cada una.

## Siguiente

1. **Revisor independiente.** Un segundo agente, con contexto limpio, revisa el cambio antes de entregarlo. Requiere que Colmena pueda lanzar subagentes; trae las skills de revisión de código y de agentes en paralelo de obra/superpowers.
2. **El modelo adecuado para cada tarea.** `deepseek-pro` para planear, depurar errores difíciles y revisar; `deepseek-flash` para el trabajo rutinario. Respetando los límites de DeepSeek (2500 peticiones simultáneas con flash, 500 con pro).
3. **Plan obligatorio en tareas grandes**, ejecutado y verificado paso a paso.
4. **Herramientas dedicadas para buscar en el código**, en lugar de solo comandos de terminal, para que el modelo no se pierda en proyectos grandes.
5. **Imágenes más sólidas.** Pegar imágenes ya funciona; falta asegurar la vista previa y que el modelo de verdad la vio, en la terminal y en VS Code.
6. **Tareas más difíciles en el banco** para medir cada uno de los pasos anteriores.

## Después

- Medir cobertura de pruebas (opcional).
- Detectar inyección de shell, que aislop no ve (por ejemplo con semgrep, opcional).
- `/consumo`, `/contexto` y `/ajustes` en el panel de VS Code; traducir el panel de trayectoria.
