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

## En curso

- Medir el revisor con el banco y ajustar desde cuándo un cambio cuenta como grande.

## Siguiente

1. Usar el modelo adecuado para cada tarea. La revisión ya corre en `deepseek-v4-pro`; falta hacer lo mismo al planear y al depurar errores difíciles, y dejar `deepseek-flash` para el trabajo de rutina. DeepSeek admite 2500 peticiones simultáneas con flash y 500 con pro.
2. Exigir un plan en las tareas grandes y verificarlo paso a paso.
3. Dar al modelo herramientas para buscar en el código, en vez de que lo haga todo con comandos de terminal, para que no se pierda en proyectos grandes.
4. Hacer más sólido el trabajo con imágenes. Pegarlas ya funciona; falta la vista previa y confirmar que el modelo de verdad las vio, en la terminal y en VS Code.
5. Subagentes que puedan editar y que trabajen en paralelo.
6. Agregar al banco tareas más difíciles, para medir cada uno de estos pasos.

## Después

- Medir la cobertura de las pruebas (opcional).
- Sumar semgrep como opción para cubrir más casos de seguridad.
- Llevar `/consumo`, `/contexto` y `/ajustes` al panel de VS Code y traducir el panel de trayectoria.
