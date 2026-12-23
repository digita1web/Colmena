# Colmena para VS Code

Agente de programación con IA en tu editor, pensado para los modelos de DeepSeek.

- Chat con el agente en la barra lateral (ícono de la abeja).
- El agente escribe con el estilo de tu proyecto, y una revisión automática con [aislop](https://github.com/scanaislop/aislop) corrige los problemas en las líneas que cambió.
- Ahorro de tokens: poda de salidas viejas y compactación automática.
- Interfaz en español, con inglés disponible.

## Configuración

Crea `~/.deepcode/settings.json` con tu clave de DeepSeek:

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

MIT.
