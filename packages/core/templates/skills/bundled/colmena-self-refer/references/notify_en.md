# Task Status Notifications

When a session finishes, fails, waits for you to type something or waits for your permission, Colmena can run a script that tells you through the channel you choose: Slack, Telegram, Discord, a system notification or the terminal itself.

## How it works

Set the `notify` field in `settings.json` to the full path of an executable script. Each time a session reaches one of those states, Colmena runs the script and passes it the details as environment variables. If the session goes on, it notifies you again when it stops or finishes.

## Variables the script receives

| Variable | What it holds |
|----------|---------------|
| `DURATION` | Seconds from the start of this run until it stopped or finished; it goes back to zero when the session continues |
| `STATUS` | The state: `completed`, `failed`, `waiting_for_user` (waiting for you to type) or `ask_permission` (waiting for your permission) |
| `FAIL_REASON` | Why it failed (only when it failed) |
| `BODY` | The text of the agent's last reply |
| `TITLE` | The session title (the same as in the session list) |
| `SESSION_ID` | The session identifier |

## Configuration

Add the `notify` field to `~/.colmena/settings.json`:

```json
{
  "env": {
    "MODEL": "deepseek-flash",
    "BASE_URL": "https://api.deepseek.com",
    "API_KEY": "sk-..."
  },
  "notify": "/path/to/your-notify-script.sh"
}
```

You can also put variables for the script in `env`, such as a webhook address. The script gets them in its environment:

```json
{
  "env": {
    "SLACK_WEBHOOK_URL": "https://hooks.slack.com/services/*****/****/**********"
  },
  "notify": "/Users/you/.colmena/notify-slack.sh"
}
```

## Slack

### 1. Get the webhook address

1. Create a [Slack app](https://api.slack.com/apps).
2. On the app's page go to **Incoming Webhooks**, then **Add New Webhook to Workspace**. Slack gives you the address.

### 2. Write the script

Create `~/.colmena/notify-slack.sh`:

```bash
#!/usr/bin/env bash
SLACK_WEBHOOK_URL="${SLACK_WEBHOOK_URL:-}"
FOLDER=$(pwd)
BRANCH=$(git branch --show-current 2>/dev/null)
curl -X POST "$SLACK_WEBHOOK_URL" \
  -H "Content-type: application/json" \
  --data "{
      \"text\": \"Colmena: task ${STATUS}\n · folder: $FOLDER\n · branch: $BRANCH\n · duration: $DURATION s\"
  }"
```

Make it executable:

```bash
chmod +x ~/.colmena/notify-slack.sh
```

### 3. Configure `settings.json`

```json
{
  "env": {
    "SLACK_WEBHOOK_URL": "https://hooks.slack.com/services/*****/****/**********"
  },
  "notify": "/Users/you/.colmena/notify-slack.sh"
}
```

## Telegram

1. Talk to [@BotFather](https://t.me/BotFather) on Telegram, create a bot with `/newbot` and keep the token it gives you.
2. Send any message to your bot and open `https://api.telegram.org/bot<TOKEN>/getUpdates` in the browser. The number in `"chat":{"id":...}` is your `chat_id`.

Create `~/.colmena/notify-telegram.sh`:

```bash
#!/usr/bin/env bash
TEXT="Colmena: ${TITLE:-untitled} ended as ${STATUS:-completed} (${DURATION:-0} s)"
curl -s "https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage" \
  --data-urlencode "chat_id=${TELEGRAM_CHAT_ID}" \
  --data-urlencode "text=${TEXT}" > /dev/null
```

```json
{
  "env": {
    "TELEGRAM_TOKEN": "123456:ABC...",
    "TELEGRAM_CHAT_ID": "123456789"
  },
  "notify": "/Users/you/.colmena/notify-telegram.sh"
}
```

## Discord and other webhooks

`node` builds the JSON (it escapes only the special characters) and `curl` sends it. The webhook address goes in `env`:

```bash
#!/bin/bash
PAYLOAD=$(node -e "
process.stdout.write(JSON.stringify({
  content: 'Colmena: ' + (process.env.TITLE || 'untitled') + ' ' + process.env.STATUS + ' [' + process.env.DURATION + ' s]\n' + (process.env.BODY || '').slice(0, 1500)
}))
")
curl -s -X POST "$WEBHOOK_URL" -H "Content-Type: application/json" -d "$PAYLOAD"
```

```json
{
  "env": {
    "WEBHOOK_URL": "https://discord.com/api/webhooks/xxxxxxxx/yyyyyyyy"
  },
  "notify": "/Users/you/.colmena/notify-discord.sh"
}
```

A Discord webhook is created in the channel settings, under **Integrations** and then **Webhooks**. The same idea works for any service with webhooks; only the shape of the JSON changes.

## In the terminal (iTerm2 or Windows Terminal)

iTerm2 and Windows Terminal show a native notification with the OSC 9 sequence, with nothing to install.

Create `~/.colmena/notify.sh`:

```bash
#!/bin/bash
# OSC 9 notification for iTerm2 and Windows Terminal
printf '\x1b]9;Colmena: task %s (%s s)\x07' "${STATUS:-completed}" "${DURATION}"
```

```json
{
  "notify": "/Users/you/.colmena/notify.sh"
}
```

On Windows with Git Bash the same script works. You can also use a `.bat`:

```batch
@echo off
REM OSC 9 notification for Windows Terminal
echo \x1b]9;Colmena: task %STATUS% (%DURATION% s)\x07
```

## System notification on macOS

```bash
#!/bin/bash
osascript -e "display notification \"Task ${STATUS:-completed}, took ${DURATION} s\" with title \"Colmena\""
```

```json
{
  "notify": "/Users/you/.colmena/notify.sh"
}
```

## System notification on Linux

It needs `libnotify-bin`:

```bash
sudo apt install libnotify-bin   # Debian and Ubuntu
```

Create `~/.colmena/notify.sh`:

```bash
#!/bin/bash
notify-send "Colmena" "Task ${STATUS:-completed}, took ${DURATION} s"
```

```json
{
  "notify": "/home/you/.colmena/notify.sh"
}
```

## Pop-up on Windows

```batch
@echo off
msg %USERNAME% "Colmena: task %STATUS% (%DURATION% s)"
```

```json
{
  "notify": "C:\\Users\\you\\.colmena\\notify.bat"
}
```

## Your own scripts

The script can be in any language (Python, Node.js, Ruby), using the variables above and any you add in `env`.
