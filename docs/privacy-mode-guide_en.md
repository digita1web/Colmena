# Privacy mode guide

Available since 0.9.9.

This guide is for anyone, whether or not they program. With privacy mode, your personal data stays on your computer when Colmena writes to the AI model, and if you want, your IP address too. Everything is done with clicks.

## What privacy mode does

Each time you ask Colmena for something, it sends the model your request, the files it reads and what commands show. With privacy mode on, before any of that leaves your computer, Colmena swaps your data for placeholders. For example, "my email is ana@company.co" reaches the model as "my email is <EMAIL_ADDRESS_3fa9c1d2e0>". When the model answers, Colmena puts the real data back, so you see everything as usual and files end up with the right values.

Your user name, home folder, computer name, your name and your email are hidden on their own, and so are any emails, phone numbers, cards, IP addresses and keys that show up. You can add more, such as the name of your company or your clients.

## Turning it on in VS Code

- Open the Colmena panel and click the gear at the top.
- Go to the **Privacy** section.
- Tick **Privacy mode**. From then on you see 🛡️ next to the model's name.
- **Hidden on its own** shows what Colmena found about you.
- In **Terms to hide too**, write the names you want to protect, one per line.
- In **What the model sees**, write a sentence with your data and see how the model would receive it.

## Turning it on in the terminal

- Type `/privacidad` and press Enter.
- With the arrows choose **Privacy mode** and press Enter. You see 🛡️ in the bar at the bottom.

## Hiding your IP address with Tor

Privacy mode hides your data, but the model's provider still sees the IP address requests come from. Tor is a free program that makes your requests go out through another address, one that changes and that no one can link to you.

In VS Code:

- In the **Privacy** section, under **Hide my IP address**, choose **Tor**.
- If Tor is already running on your computer, you see "Tor is running" and a **Use Tor** button. Click it and you are done.
- If it is not, click **Install Tor**. On Linux and macOS a terminal opens with the command already typed: press Enter and type your password. On Windows the Tor Browser download page opens: install it, open it and leave it open.
- Come back to Colmena and click **Check again**, then **Use Tor**.
- Click **Test** under **Test my connection**. It should say "You go out through ..., a Tor exit". From then on you see 🛡️🧅 next to the model.

In the terminal, type `/privacidad` and choose **Hide my IP address with Tor**. If Tor is not installed, Colmena tells you the exact command for your system. Then choose **Test my connection**.

## How much Tor weighs

Tor takes about 30 MB of disk and uses 30 to 80 MB of memory, very little for any current computer. To cap it on Linux, type `sudo systemctl edit tor@default` in a terminal, paste these lines, save with Ctrl+X, Y and Enter, and restart it with `sudo systemctl restart tor@default`:

```ini
[Service]
MemoryMax=150M
CPUQuota=20%
```

If you do not use it often, `sudo systemctl disable --now tor` stops it and keeps it from starting on its own, and `sudo systemctl start tor` turns it back on.

## Using another proxy or a VPN

If you have a proxy of your own, under **Hide my IP address** choose **My own proxy** and paste its address, for example `socks5://127.0.0.1:1080`. A VPN works with nothing to set in Colmena, since it protects your whole computer.

## Checking that it works

- In VS Code, **Test my connection** in the Privacy section.
- In the terminal, `/privacidad` and **Test my connection**, or `colmena --doctor`.

## What privacy mode cannot hide

- Your account: the API key is in your name, so the provider knows which account makes the requests, though not where from.
- Your project's code: the agent needs to read it to work. Your personal data and keys are hidden, not the program's logic.
- What was sent before you turned it on.
- With Tor, requests take a little longer.

If you want nothing to leave your computer, use a model that runs on your own computer.

## If something does not work

- If the test says the proxy did not answer, check that Tor is running: on Linux, `systemctl status tor@default` should say `active (running)`. While the proxy does not work, Colmena sends nothing: a request never goes out directly by mistake.
- If you do not see the Privacy section, update the Colmena extension to 0.9.9 or newer.

More technical detail in [privacy](privacy_en.md#privacy-mode).
