# Avisos de estado de las tareas

Cuando una sesión termina, falla, espera que escribas algo o espera tu permiso, Colmena puede correr un script que te avise por el canal que elijas: Slack, Telegram, Discord, una notificación del sistema o la propia terminal.

## Cómo funciona

Pon en el campo `notify` de `settings.json` la ruta completa de un script ejecutable. Cada vez que una sesión llega a uno de esos estados, Colmena corre el script y le pasa los datos en variables de entorno. Si la sesión sigue, vuelve a avisar cuando se detenga o termine otra vez.

## Variables que recibe el script

| Variable | Qué contiene |
|----------|--------------|
| `DURATION` | Segundos desde que empezó esta ejecución hasta que se detuvo o terminó; vuelve a cero cuando sigue |
| `STATUS` | El estado: `completed`, `failed`, `waiting_for_user` (espera que escribas) o `ask_permission` (espera tu permiso) |
| `FAIL_REASON` | El motivo del fallo (solo cuando falló) |
| `BODY` | El texto de la última respuesta del agente |
| `TITLE` | El título de la sesión (el mismo de la lista de sesiones) |
| `SESSION_ID` | El identificador de la sesión |

## Configuración

Agrega el campo `notify` a `~/.colmena/settings.json`:

```json
{
  "env": {
    "MODEL": "deepseek-flash",
    "BASE_URL": "https://api.deepseek.com",
    "API_KEY": "sk-..."
  },
  "notify": "/ruta/a/tu-script-de-avisos.sh"
}
```

En `env` también puedes poner variables para el script, como la dirección de un webhook. El script las recibe en su entorno:

```json
{
  "env": {
    "SLACK_WEBHOOK_URL": "https://hooks.slack.com/services/*****/****/**********"
  },
  "notify": "/Users/tu-usuario/.colmena/avisar-slack.sh"
}
```

## Slack

### 1. Consigue la dirección del webhook

1. Crea una [aplicación de Slack](https://api.slack.com/apps).
2. En la página de la aplicación entra a **Incoming Webhooks** y luego a **Add New Webhook to Workspace**. Slack te da la dirección.

### 2. Crea el script

Crea `~/.colmena/avisar-slack.sh`:

```bash
#!/usr/bin/env bash
SLACK_WEBHOOK_URL="${SLACK_WEBHOOK_URL:-}"
CARPETA=$(pwd)
RAMA=$(git branch --show-current 2>/dev/null)
curl -X POST "$SLACK_WEBHOOK_URL" \
  -H "Content-type: application/json" \
  --data "{
      \"text\": \"Colmena: tarea ${STATUS}\n · carpeta: $CARPETA\n · rama: $RAMA\n · duración: $DURATION s\"
  }"
```

Hazlo ejecutable:

```bash
chmod +x ~/.colmena/avisar-slack.sh
```

### 3. Configura `settings.json`

```json
{
  "env": {
    "SLACK_WEBHOOK_URL": "https://hooks.slack.com/services/*****/****/**********"
  },
  "notify": "/Users/tu-usuario/.colmena/avisar-slack.sh"
}
```

## Telegram

1. Habla con [@BotFather](https://t.me/BotFather) en Telegram, crea un bot con `/newbot` y guarda el token que te da.
2. Escríbele cualquier mensaje a tu bot y abre `https://api.telegram.org/bot<TOKEN>/getUpdates` en el navegador. El número que aparece en `"chat":{"id":...}` es tu `chat_id`.

Crea `~/.colmena/avisar-telegram.sh`:

```bash
#!/usr/bin/env bash
TEXTO="Colmena: ${TITLE:-sin título} terminó como ${STATUS:-completed} (${DURATION:-0} s)"
curl -s "https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage" \
  --data-urlencode "chat_id=${TELEGRAM_CHAT_ID}" \
  --data-urlencode "text=${TEXTO}" > /dev/null
```

```json
{
  "env": {
    "TELEGRAM_TOKEN": "123456:ABC...",
    "TELEGRAM_CHAT_ID": "123456789"
  },
  "notify": "/Users/tu-usuario/.colmena/avisar-telegram.sh"
}
```

## Discord y otros webhooks

Con `node` se arma el JSON (escapa solo los caracteres especiales) y con `curl` se manda. La dirección del webhook va en `env`:

```bash
#!/bin/bash
PAYLOAD=$(node -e "
process.stdout.write(JSON.stringify({
  content: 'Colmena: ' + (process.env.TITLE || 'sin título') + ' ' + process.env.STATUS + ' [' + process.env.DURATION + ' s]\n' + (process.env.BODY || '').slice(0, 1500)
}))
")
curl -s -X POST "$WEBHOOK_URL" -H "Content-Type: application/json" -d "$PAYLOAD"
```

```json
{
  "env": {
    "WEBHOOK_URL": "https://discord.com/api/webhooks/xxxxxxxx/yyyyyyyy"
  },
  "notify": "/Users/tu-usuario/.colmena/avisar-discord.sh"
}
```

El webhook de Discord se crea en la configuración del canal, en **Integraciones** y luego **Webhooks**. La misma idea sirve para cualquier servicio con webhooks; solo cambia la forma del JSON.

## En la terminal (iTerm2 o Windows Terminal)

iTerm2 y Windows Terminal muestran una notificación nativa con la secuencia OSC 9, sin instalar nada.

Crea `~/.colmena/avisar.sh`:

```bash
#!/bin/bash
# Notificación OSC 9 de iTerm2 y Windows Terminal
printf '\x1b]9;Colmena: tarea %s (%s s)\x07' "${STATUS:-completed}" "${DURATION}"
```

```json
{
  "notify": "/Users/tu-usuario/.colmena/avisar.sh"
}
```

En Windows con Git Bash sirve el mismo script. También puedes usar un `.bat`:

```batch
@echo off
REM Notificación OSC 9 de Windows Terminal
echo \x1b]9;Colmena: tarea %STATUS% (%DURATION% s)\x07
```

## Notificación del sistema en macOS

```bash
#!/bin/bash
osascript -e "display notification \"Tarea ${STATUS:-completed}, tardó ${DURATION} s\" with title \"Colmena\""
```

```json
{
  "notify": "/Users/tu-usuario/.colmena/avisar.sh"
}
```

## Notificación del sistema en Linux

Necesita `libnotify-bin`:

```bash
sudo apt install libnotify-bin   # Debian y Ubuntu
```

Crea `~/.colmena/avisar.sh`:

```bash
#!/bin/bash
notify-send "Colmena" "Tarea ${STATUS:-completed}, tardó ${DURATION} s"
```

```json
{
  "notify": "/home/tu-usuario/.colmena/avisar.sh"
}
```

## Ventana emergente en Windows

```batch
@echo off
msg %USERNAME% "Colmena: tarea %STATUS% (%DURATION% s)"
```

```json
{
  "notify": "C:\\Users\\tu-usuario\\.colmena\\avisar.bat"
}
```

## Tus propios scripts

El script puede estar en cualquier lenguaje (Python, Node.js, Ruby), usando las variables de arriba y las que agregues en `env`.
