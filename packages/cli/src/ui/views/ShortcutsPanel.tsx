import React from "react";
import { Box, Text } from "ink";
import { t } from "@vegamo/deepcode-core";
import { getClipboardPasteShortcutLabel } from "../../utils/clipboard-paste-shortcut";

const INDENT = 2;
const COLUMN_GAP = 3;

function layoutShortcuts(width: number, busy: boolean) {
  const shortcuts = [
    ["/", t("shortcuts.commands")],
    ["@", t("shortcuts.mention")],
    ["shift+enter", t("shortcuts.newLine")],
    ["ctrl+j", t("shortcuts.newLine")],
    [getClipboardPasteShortcutLabel().toLowerCase(), t("shortcuts.pasteImage")],
    ["ctrl+g", t("shortcuts.externalEditor")],
    ["ctrl+a", t("shortcuts.lineStart")],
    ["ctrl+e", t("shortcuts.lineEnd")],
    ["ctrl+w", t("shortcuts.deleteWord")],
    ["ctrl+u", t("shortcuts.clearPrompt")],
    ["ctrl+k", t("shortcuts.deleteToEnd")],
    ["ctrl+y", t("shortcuts.copyPrompt")],
    ["enter", busy ? t("shortcuts.queueMessage") : t("shortcuts.sendMessage")],
    ["shift+tab", t("shortcuts.togglePlan")],
    ["ctrl+r", t("shortcuts.searchHistory")],
    ["ctrl+d", t("shortcuts.exitTwice")],
  ];

  function columns(count: number) {
    const rows = Math.ceil(shortcuts.length / count);
    return Array.from({ length: count }, (_, i) => {
      const items = shortcuts.slice(i * rows, (i + 1) * rows);
      const keyWidth = Math.max(...items.map(([key]) => key.length)) + 2;
      const columnWidth = keyWidth + Math.max(...items.map(([, description]) => description.length));
      return { items, keyWidth, columnWidth };
    });
  }

  for (const count of [3, 2]) {
    const layout = columns(count);
    const total = layout.reduce((sum, column) => sum + column.columnWidth, COLUMN_GAP * (count - 1));
    if (total <= width) return layout;
  }
  return columns(1);
}

export const ShortcutsPanel = React.memo(function ShortcutsPanel({ width, busy }: { width: number; busy: boolean }) {
  const available = Math.max(1, width - INDENT);
  const columns = layoutShortcuts(available, busy);
  return (
    <Box flexDirection="column" width={width} paddingLeft={INDENT}>
      <Box marginBottom={1}>
        <Text bold wrap="truncate-end">
          {t("shortcuts.title")}
        </Text>
      </Box>
      <Box gap={COLUMN_GAP}>
        {columns.map(({ items, keyWidth, columnWidth }) => (
          <Box key={items[0][0]} flexDirection="column" width={Math.min(available, columnWidth)}>
            {items.map(([key, description]) => (
              <Text key={key} wrap="truncate-end">
                {key.padEnd(keyWidth)}
                <Text dimColor>{description}</Text>
              </Text>
            ))}
          </Box>
        ))}
      </Box>
    </Box>
  );
});
