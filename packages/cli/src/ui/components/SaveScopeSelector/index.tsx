import React from "react";
import { Box, Text } from "ink";
import { t, type SettingsTarget } from "@vegamo/deepcode-core";

export default function SaveScopeSelector({ target }: { target: SettingsTarget }): React.ReactElement {
  return (
    <Box flexDirection="column" paddingX={1} marginY={1}>
      <Text color="gray">{t("saveScope.rememberFor")}</Text>
      <Box paddingLeft={2} columnGap={1} flexWrap="wrap">
        <Text color={target === "user" ? "#229ac3" : undefined}>
          {target === "user" ? `[${t("saveScope.allProjects")}]` : ` ${t("saveScope.allProjects")} `}
        </Text>
        <Text color={target === "project" ? "#229ac3" : undefined}>
          {target === "project" ? `[${t("saveScope.thisProject")}]` : ` ${t("saveScope.thisProject")} `}
        </Text>
      </Box>
    </Box>
  );
}
