import React, { useMemo, useState } from "react";
import { Box, Text } from "ink";
import { t, type MessageKey, type SkillInfo } from "colmena-core";
import type { ResolvedDeepcodingSettings } from "colmena-core";
import { buildSlashCommands, BUILTIN_SLASH_COMMANDS, formatSlashCommandDescription } from "../core/slash-commands";
import { ThemedGradient } from "./ThemedGradient";
import { AsciiLogo } from "../ascii-art";
import { useAppContext } from "../contexts";
import { formatHomeRelativePath } from "../core/display-path";
import { getClipboardPasteShortcutLabel } from "../../utils/clipboard-paste-shortcut";

export { formatHomeRelativePath } from "../core/display-path";

type WelcomeScreenProps = {
  projectRoot: string;
  settings: ResolvedDeepcodingSettings;
  skills: SkillInfo[];
  width: number;
};

const TITLE_PANEL_WIDTH = 70;
const PANEL_CONTENT_HEIGHT = 8;

const shortcutTips = () => [
  { label: "Enter", description: t("welcome.send") },
  { label: "Shift+Enter", description: t("welcome.newline") },
  { label: getClipboardPasteShortcutLabel(), description: t("welcome.paste") },
  { label: "Ctrl+R", description: t("welcome.history") },
  { label: "Esc", description: t("welcome.interrupt") },
  { label: "/", description: t("welcome.menu") },
  { label: t("welcome.quitLabel"), description: t("welcome.quit") },
];

export function WelcomeScreen({ projectRoot, settings, skills, width }: WelcomeScreenProps): React.ReactElement {
  const { version } = useAppContext();
  const tips = useMemo(() => buildWelcomeTips(skills), [skills]);
  const [tipIndex] = useState(() => randomTipIndex(tips.length));
  const compact = width < TITLE_PANEL_WIDTH + 42;
  const cwd = formatHomeRelativePath(projectRoot);
  const tip = tips[Math.min(tipIndex, Math.max(0, tips.length - 1))] ?? tips[0];
  const panelWidth = compact ? undefined : Math.min(width, 72);

  return (
    // Static output does not inherit the terminal width; constrain it before clipping the logo.
    <Box flexDirection="column" width={width} marginY={1}>
      <Box flexDirection="column" width={panelWidth}>
        <Box flexDirection="column" paddingX={1}>
          <Box flexDirection="column" justifyContent="center" paddingX={1} overflowX="hidden">
            <Box justifyContent="center" width={TITLE_PANEL_WIDTH} flexShrink={0}>
              <ThemedGradient>{AsciiLogo}</ThemedGradient>
            </Box>
          </Box>

          <Box
            borderStyle={"round"}
            borderColor={"#229ac3e6"}
            flexDirection="column"
            flexGrow={1}
            height={compact ? undefined : PANEL_CONTENT_HEIGHT}
            marginTop={compact ? 1 : 0}
            paddingX={1}
          >
            <Box flexGrow={1} marginBottom={compact ? 1 : 0}>
              <Text bold color={"#229ac3e6"}>
                {">"}_ Colmena{" "}
              </Text>
              <Text color="gray"> (v{version || t("welcome.unknownVersion")})</Text>
            </Box>
            {!compact ? <Text> </Text> : null}
            <SettingRow label={t("welcome.model")} value={settings.model} />
            <SettingRow
              label={t("welcome.thinkingEnabled")}
              value={settings.thinkingEnabled ? t("welcome.on") : t("welcome.off")}
            />
            <SettingRow
              label={t("welcome.reasoningEffort")}
              value={settings.thinkingEnabled ? t(`welcome.effort_${settings.reasoningEffort}` as MessageKey) : "-"}
            />
            <SettingRow label={t("welcome.cwd")} value={cwd} />
          </Box>
        </Box>
      </Box>

      <Box flexDirection="column" width={panelWidth} paddingX={1}>
        {tip ? (
          <Box marginTop={1}>
            <Text dimColor>{t("welcome.tip", { label: tip.label, description: tip.description })}</Text>
          </Box>
        ) : null}
      </Box>
    </Box>
  );
}

function SettingRow({ label, value }: { label: string; value: string }): React.ReactElement {
  return (
    <Box flexDirection="row">
      <Box width={20}>
        <Text>{label}</Text>
      </Box>
      <Box flexGrow={1} justifyContent="flex-end">
        <Text>{value}</Text>
      </Box>
    </Box>
  );
}

export function buildWelcomeTips(skills: SkillInfo[]): Array<{ label: string; description: string }> {
  const slashTips = buildSlashCommands(skills)
    .filter((item) => item.kind !== "skill" || item.skill?.isLoaded)
    .map((item) => ({
      label: item.label,
      description: formatSlashCommandDescription(item.description),
    }));

  return [
    ...slashTips,
    ...shortcutTips().filter((tip) => !BUILTIN_SLASH_COMMANDS.some((command) => command.label === tip.label)),
  ];
}

function randomTipIndex(length: number): number {
  return length > 0 ? Math.floor(Math.random() * length) : 0;
}
