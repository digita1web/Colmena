import React, { useState } from "react";
import { Box, Text, useApp, useWindowSize } from "ink";
import { describeHeldSetting, printable, t, type HeldProjectSetting } from "colmena-core";
import { DropdownMenu } from "../components";
import { useTerminalInput } from "../hooks";

/**
 * Asks whether to trust a project whose settings can run programs, before Colmena starts any of them.
 * "No" is the default: pressing Enter without reading keeps the project's programs off.
 */
export function ProjectTrustPrompt({
  settingsPath,
  held,
  onDecide,
}: {
  settingsPath: string;
  held: HeldProjectSetting[];
  onDecide: (trusted: boolean) => void;
}): React.ReactElement {
  const { exit } = useApp();
  const { columns } = useWindowSize();
  const [choice, setChoice] = useState(1);
  useTerminalInput((input, key) => {
    if (key.ctrl && input === "c") {
      exit();
      return;
    }
    if (key.escape) {
      onDecide(false);
      return;
    }
    if (key.upArrow || key.downArrow || key.tab) setChoice((index) => 1 - index);
    if (key.return) onDecide(choice === 0);
  });
  const width = Math.max(20, Math.min(columns, 96));
  return (
    <Box flexDirection="column" width={width}>
      <Box flexDirection="column" borderStyle="round" borderColor="yellow" paddingX={1} marginY={1}>
        <Text color="yellow" bold>
          {t("projectTrust.title")}
        </Text>
        <Text>{t("projectTrust.intro", { path: printable(settingsPath) })}</Text>
        {held.map((item, index) => (
          <Text key={index}>• {describeHeldSetting(item)}</Text>
        ))}
        <Text dimColor>{t("projectTrust.never")}</Text>
      </Box>
      <DropdownMenu
        width={width}
        title={t("projectTrust.question")}
        items={[
          { key: "yes", label: t("projectTrust.trust") },
          { key: "no", label: t("projectTrust.distrust") },
        ]}
        activeIndex={choice}
        helpText={t("projectTrust.help")}
      />
    </Box>
  );
}
