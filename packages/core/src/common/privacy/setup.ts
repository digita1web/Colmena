/**
 * What the privacy settings need to guide someone who does not program: whether Tor is already
 * running here, what Colmena hides without being told, a preview of what the model would receive,
 * and the command that installs Tor on this system. Nothing here sends anything anywhere.
 */
import fs from "fs";
import net from "net";
import { createPrivacyGuard, detectIdentity } from "./guard";

/** Tor's own SOCKS port, and the Tor Browser's. */
export const TOR_PORTS = [9050, 9150] as const;

/** The first local port where something accepts connections, as Tor does once it runs. */
export async function detectTorPort(ports: readonly number[] = TOR_PORTS, timeoutMs = 700): Promise<number | null> {
  for (const port of ports) {
    const open = await new Promise<boolean>((resolve) => {
      const socket = net.connect({ host: "127.0.0.1", port });
      const done = (value: boolean) => {
        socket.destroy();
        resolve(value);
      };
      socket.setTimeout(timeoutMs, () => done(false));
      socket.once("connect", () => done(true));
      socket.once("error", () => done(false));
    });
    if (open) return port;
  }
  return null;
}

/** What privacy mode hides on its own: the identity it found on this computer. */
export function detectedIdentity(): { home: string; terms: string[] } {
  return detectIdentity();
}

/** The text as the model would receive it, with the key only for this preview. */
export function previewPrivacy(text: string, terms: string[] = []): string {
  const guard = createPrivacyGuard({ key: "preview".padEnd(64, "0"), identity: detectIdentity(), terms });
  const masked = guard.maskRequest({ messages: [{ role: "user", content: text }] });
  const message = (masked.messages as Array<{ content?: unknown }>)[0];
  return typeof message?.content === "string" ? message.content : "";
}

export type TorInstall =
  | { kind: "command"; command: string; system: string }
  | { kind: "download"; url: string; system: string };

/**
 * How to install Tor here: a command for the terminal (the user runs it, with their own password),
 * or the Tor Browser to download on Windows, whose SOCKS port Colmena then uses.
 */
export function torInstall(platform: NodeJS.Platform = process.platform, osRelease?: string): TorInstall {
  if (platform === "win32") {
    return { kind: "download", url: "https://www.torproject.org/download/", system: "Windows" };
  }
  if (platform === "darwin") {
    return { kind: "command", command: "brew install tor && brew services start tor", system: "macOS" };
  }
  let release = osRelease;
  if (release === undefined) {
    try {
      release = fs.readFileSync("/etc/os-release", "utf8");
    } catch {
      release = "";
    }
  }
  const ids = `${/^ID=(.*)$/m.exec(release)?.[1] ?? ""} ${/^ID_LIKE=(.*)$/m.exec(release)?.[1] ?? ""}`
    .replace(/"/g, "")
    .toLowerCase();
  if (/\b(fedora|rhel|centos)\b/.test(ids))
    return { kind: "command", command: "sudo dnf install -y tor && sudo systemctl enable --now tor", system: "Fedora" };
  if (/\barch\b/.test(ids))
    return {
      kind: "command",
      command: "sudo pacman -S --noconfirm tor && sudo systemctl enable --now tor",
      system: "Arch",
    };
  return { kind: "command", command: "sudo apt install -y tor", system: "Debian/Ubuntu" };
}
