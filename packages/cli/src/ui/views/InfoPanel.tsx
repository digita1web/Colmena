import React from "react";
import { Box, Text, useInput } from "ink";
import { t } from "@vegamo/deepcode-core";
import type { PanelSection } from "../core/usage-format";

type Props = {
  title: string;
  subtitle?: string;
  sections: PanelSection[];
  footnote?: string;
  onCancel: () => void;
};

/**
 * Read-only boxed panel used by /consumo and /contexto. Esc, q or Ctrl+C closes it.
 * Enter is not a close key: the Enter that submitted the command must not close the panel.
 */
export function InfoPanel({ title, subtitle, sections, footnote, onCancel }: Props): React.ReactElement {
  useInput((input, key) => {
    if (key.escape || input === "q" || input === "Q" || (key.ctrl && (input === "c" || input === "C"))) {
      onCancel();
    }
  });

  const labelWidth = Math.max(
    0,
    ...sections.flatMap((section) => section.rows.map((row) => row.label.length)).filter((width) => width > 0)
  );

  return (
    <Box flexDirection="column" marginLeft={1} paddingX={1} gap={1} borderStyle="round" borderDimColor>
      <Box flexDirection="column">
        <Text color="#229ac3" bold>
          {title}
        </Text>
        {subtitle ? <Text dimColor>{subtitle}</Text> : null}
      </Box>
      {sections.map((section) => (
        <Box key={section.title} flexDirection="column">
          <Text bold>{section.title}</Text>
          {section.rows.map((row, index) => (
            <Text key={`${section.title}-${index}`} dimColor={row.dim}>
              {row.label ? `${row.label.padEnd(labelWidth)}  ${row.value}` : row.value}
            </Text>
          ))}
        </Box>
      ))}
      {footnote ? <Text dimColor>{footnote}</Text> : null}
      <Text dimColor>{t("infoPanel.close")}</Text>
    </Box>
  );
}
