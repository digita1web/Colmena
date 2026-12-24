# Cambios

## 0.8.0 (24 de diciembre de 2026)

Primera versión publicada de Colmena. Parte de Deep Code 0.7.2 y le suma, sobre todo, controles para que el agente no dé por terminado un trabajo sin comprobarlo.

### Calidad y seguridad

El agente ya no puede cerrar un turno en el que editó código hasta que las pruebas, el lint y los tipos del proyecto pasen después de su último cambio. Colmena detecta esas comprobaciones en `package.json`, pytest, ruff, cargo y go, mira los comandos que corre el agente y no ejecuta nada por su cuenta. Si el agente cambió código sin tocar ninguna prueba, le pide una.

Al final de cada turno, aislop revisa las líneas cambiadas, con los problemas de seguridad primero. Colmena busca además, por su cuenta, claves con formato real y comandos de terminal armados con texto variable en JavaScript, TypeScript, Python, Go, PHP y Ruby, y obliga a actualizar una dependencia vulnerable que haya agregado el agente.

Cuando un cambio es grande, un segundo agente con contexto limpio lo revisa con `deepseek-v4-pro`. Ese revisor solo puede ejecutar comandos de lectura, y Colmena deshace cualquier cambio que haga. Al terminar cada tarea queda un informe de calidad con lo que se comprobó y una tabla según ISO/IEC 25010:2023.

La documentación, los comentarios y los mensajes de commit que escribe el agente siguen reglas para que se lean como escritos por una persona.

### Costo y uso

`/consumo` y `/contexto` muestran tokens, caché, costo y qué ocupa el contexto. Las salidas largas se recortan, las viejas dejan de reenviarse y la conversación se compacta a un tamaño razonable. La interfaz está en español, con inglés disponible, `/ajustes` reúne la configuración en un menú y Colmena respeta `HTTPS_PROXY`.

### Privacidad

Colmena no envía reportes de uso. La búsqueda web usa la búsqueda oficial de DeepSeek o un script propio, y el servicio del Deep Code original solo se usa con una clave Plus configurada a propósito.

### Otros cambios

- La configuración vive en `~/.colmena` y `.colmena/`, y las variables de entorno usan el prefijo `COLMENA_` (`DEEPCODE_` sigue funcionando).
- La puerta de calidad funciona en Windows.
- El paquete de npm se llama `@digita1web/colmena`, y la extensión de VS Code, `digita1web.colmena`.
- Licencia Apache 2.0. Las versiones publicadas hasta el commit `f954efa` siguen bajo MIT.
