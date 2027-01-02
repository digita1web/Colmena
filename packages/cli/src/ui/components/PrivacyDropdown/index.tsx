import React, { useEffect, useState } from "react";
import { useInput } from "ink";
import { detectTorPort, probeExitAddress, resolveCurrentSettings, torInstall, writeUserSetting, t } from "colmena-core";
import DropdownMenu from "../DropdownMenu";

/** The guide for privacy mode, written for someone who does not program. */
export const PRIVACY_GUIDE_URL = "https://github.com/digita1web/Colmena/blob/main/docs/guia-modo-privado.md";

type Props = {
  open: boolean;
  projectRoot: string;
  width: number;
  onClose: () => void;
  onStatusMessage?: (message: string | null) => void;
};

type Item = "toggle" | "tor" | "test" | "stopProxy" | "guide";

/**
 * /privacidad: privacy mode guided from the terminal, as the gear's Privacy section does in VS Code.
 * Turn it on or off, hide the address with Tor (found when it runs, with the install command when
 * it does not), test the connection, and open the guide. Each change goes to the user's settings.
 */
export default function PrivacyDropdown({ open, projectRoot, width, onClose, onStatusMessage }: Props) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [tor, setTor] = useState<{ port: number | null; checked: boolean }>({ port: null, checked: false });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(0);
    let live = true;
    void detectTorPort().then((port) => live && setTor({ port, checked: true }));
    return () => {
      live = false;
    };
  }, [open]);

  let privacy: { enabled: boolean; proxy?: string } = { enabled: false };
  try {
    privacy = resolveCurrentSettings(projectRoot).privacy ?? privacy;
  } catch {
    // Unreadable settings: shown as off; saving reports the error.
  }
  void version;
  const torProxy = tor.port ? `socks5://127.0.0.1:${tor.port}` : null;
  const usingTor = Boolean(torProxy && privacy.proxy === torProxy);

  const items: Array<{ key: Item; label: string; description: string }> = [
    {
      key: "toggle",
      label: t("privacyMenu.toggle"),
      description: privacy.enabled ? t("privacyMenu.on") : t("privacyMenu.off"),
    },
    {
      key: "tor",
      label: t("privacyMenu.tor"),
      description: usingTor
        ? t("privacyMenu.torInUse")
        : tor.port
          ? t("privacyMenu.torFound", { port: tor.port })
          : tor.checked
            ? t("privacyMenu.torMissing")
            : t("privacyMenu.torLooking"),
    },
    ...(privacy.proxy
      ? [
          { key: "test" as const, label: t("privacyMenu.test"), description: privacy.proxy },
          { key: "stopProxy" as const, label: t("privacyMenu.stopProxy"), description: t("privacyMenu.stopProxyHelp") },
        ]
      : []),
    { key: "guide", label: t("privacyMenu.guide"), description: PRIVACY_GUIDE_URL },
  ];

  function report(message: string): void {
    onStatusMessage?.(message);
  }

  function run(key: Item): void {
    try {
      if (key === "toggle") {
        writeUserSetting("privacy", privacy.enabled ? null : true);
        const now = resolveCurrentSettings(projectRoot).privacy?.enabled === true;
        report(t(now ? (privacy.enabled ? "cliUi.privacyKeptOn" : "cliUi.privacyOn") : "cliUi.privacyOff"));
        setVersion((value) => value + 1);
        return;
      }
      if (key === "tor") {
        if (!torProxy) {
          const install = torInstall();
          report(
            install.kind === "command"
              ? t("privacyMenu.installCommand", { command: install.command })
              : t("privacyMenu.installDownload", { url: install.url })
          );
          onClose();
          return;
        }
        writeUserSetting("privacyProxy", torProxy);
        writeUserSetting("privacy", true);
        report(t("privacyMenu.torSet"));
        setVersion((value) => value + 1);
        return;
      }
      if (key === "stopProxy") {
        writeUserSetting("privacyProxy", null);
        report(t("privacyMenu.proxyRemoved"));
        setVersion((value) => value + 1);
        return;
      }
      if (key === "test" && privacy.proxy) {
        report(t("privacyMenu.testing"));
        onClose();
        void probeExitAddress(privacy.proxy).then((result) =>
          report(
            result.outcome === "ok"
              ? t(result.tor ? "doctor.privacyExitTor" : "doctor.privacyExitOther", { ip: result.ip })
              : t("doctor.privacyExitFailed", { reason: result.detail })
          )
        );
        return;
      }
      if (key === "guide") {
        report(t("privacyMenu.guideAt", { url: PRIVACY_GUIDE_URL }));
        onClose();
      }
    } catch (error) {
      report(error instanceof Error ? error.message : String(error));
    }
  }

  useInput(
    (input, key) => {
      if (key.upArrow) setActiveIndex((index) => (index - 1 + items.length) % items.length);
      else if (key.downArrow) setActiveIndex((index) => (index + 1) % items.length);
      else if ((input === " " && !key.ctrl && !key.meta) || (key.return && !key.shift && !key.meta)) {
        const item = items[Math.min(activeIndex, items.length - 1)];
        if (item) run(item.key);
      } else if (key.escape || key.tab) onClose();
    },
    { isActive: open }
  );

  if (!open) return null;
  return (
    <DropdownMenu
      width={width}
      title={t("privacyMenu.title")}
      helpText={t("privacyMenu.help")}
      items={items.map(({ key, label, description }) => ({ key, label, description }))}
      activeIndex={Math.min(activeIndex, items.length - 1)}
      activeColor="#f5a30b"
      maxVisible={7}
    />
  );
}
