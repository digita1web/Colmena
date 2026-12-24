# Colmena para VS Code

Agente de programación con IA en tu editor, pensado para los modelos de DeepSeek. El chat vive en la barra lateral, en el ícono de la abeja, y comparte configuración y sesiones con el comando `colmena` de la terminal.

El agente escribe con el estilo de tu proyecto y no da por terminado un cambio hasta que pasan las pruebas, el lint y los tipos del propio proyecto. Al final de cada turno, [aislop](https://github.com/scanaislop/aislop) revisa las líneas que cambió y le devuelve los problemas, con los de seguridad primero, y Colmena no deja pasar claves escritas en el código ni dependencias vulnerables que haya agregado. Si cambió código sin tocar ninguna prueba, le pide una. Cuando el cambio es grande, un segundo agente que no vio la conversación lo revisa con `deepseek-v4-pro`, y al terminar queda un informe de calidad con lo que se comprobó.

También recorta las salidas largas, deja de reenviar las salidas viejas y compacta la conversación para gastar menos tokens. No envía reportes de uso, y la interfaz está en español, con inglés disponible.

## Configuración

Crea `~/.colmena/settings.json` con tu clave de DeepSeek:

```json
{
  "env": {
    "MODEL": "deepseek-flash",
    "BASE_URL": "https://api.deepseek.com",
    "API_KEY": "sk-..."
  }
}
```

La extensión y la terminal (`colmena`) comparten esta configuración. Para usar la interfaz en inglés añade `"language": "en"`.

## Más información

Instalación, comandos y ajustes: [github.com/digita1web/Colmena](https://github.com/digita1web/Colmena).

## Licencia

Apache 2.0. Los avisos de terceros están en el archivo NOTICE.
