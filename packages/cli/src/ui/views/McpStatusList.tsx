import { t } from "colmena-core";
import React, { useState, useMemo, useCallback } from "react";
import { Box, Text, useInput, useWindowSize } from "ink";
import type { McpServerStatus } from "colmena-core";

type Props = {
  statuses: McpServerStatus[];
  onCancel: () => void;
  onReconnect: (name: string) => void;
  onSignOut?: (name: string) => void;
  onRemove?: (name: string) => void;
  /** Servers in the user's settings, which can be removed from here. */
  removable?: ReadonlySet<string>;
};

export function McpStatusList({
  statuses,
  onCancel,
  onReconnect,
  onSignOut,
  onRemove,
  removable,
}: Props): React.ReactElement {
  const { columns, rows } = useWindowSize();

  // View: server-list or server-detail
  const [viewMode, setViewMode] = useState<"server-list" | "server-detail">("server-list");
  // Index of the selected server
  const [selectedServerIndex, setSelectedServerIndex] = useState(0);

  // Back to the server list
  const goBack = useCallback(() => {
    setViewMode("server-list");
  }, []);

  // Open a server's details (ready, failed or reconnecting)
  const enterDetail = useCallback(() => {
    const server = statuses[selectedServerIndex];
    if (server && server.status !== "starting") {
      setViewMode("server-detail");
    }
  }, [statuses, selectedServerIndex]);

  // With no servers, Esc leaves
  useInput((input, key) => {
    if (statuses.length === 0 && (key.escape || (key.ctrl && (input === "c" || input === "C")))) {
      onCancel();
    }
  });

  if (statuses.length === 0) {
    return (
      <Box flexDirection="column" marginLeft={1} paddingX={1} gap={1} borderStyle="round" borderDimColor>
        <Box flexDirection="column">
          <Text color="#f5a30b" bold>
            {t("mcpList.title")}
          </Text>
          <Text dimColor>{t("mcpList.zeroServers")}</Text>
        </Box>
        <Box flexDirection="column">
          <Text dimColor>{t("cliUi.noMcpServers")}</Text>
          <Text dimColor>{t("cliUi.addMcpServers")}</Text>
        </Box>
        <Text dimColor>{t("cliUi.escToClose")}</Text>
      </Box>
    );
  }

  if (viewMode === "server-detail") {
    return (
      <ServerDetailView
        server={statuses[selectedServerIndex]}
        onBack={goBack}
        onCancel={onCancel}
        onReconnect={onReconnect}
        onSignOut={onSignOut}
        onRemove={onRemove}
        removable={removable?.has(statuses[selectedServerIndex]?.name ?? "") === true}
        rows={rows}
        columns={columns}
      />
    );
  }

  return (
    <ServerListView
      statuses={statuses}
      selectedIndex={selectedServerIndex}
      onSelect={setSelectedServerIndex}
      onEnter={enterDetail}
      onCancel={onCancel}
      rows={rows}
      columns={columns}
    />
  );
}

// ==================== Server list ====================
function ServerListView({
  statuses,
  selectedIndex,
  onSelect,
  onEnter,
  onCancel,
  rows,
  columns,
}: {
  statuses: McpServerStatus[];
  selectedIndex: number;
  onSelect: (index: number) => void;
  onEnter: () => void;
  onCancel: () => void;
  rows: number;
  columns: number;
}): React.ReactElement {
  const [scrollOffset, setScrollOffset] = useState(0);
  const serverCount = statuses.length;

  const maxVisible = useMemo(() => {
    const reservedLines = 8; // header + footer + borders
    const availableLines = Math.max(0, Math.min(rows, 30) - reservedLines);
    // Each server takes 1 line (title) + 1 line (error or counts) + 1 line (gap)
    return Math.max(1, Math.floor(availableLines / 3));
  }, [rows]);

  // Label column width: the longest server name, plus the prefix and icon
  const labelColumnWidth = useMemo(() => {
    if (serverCount === 0) return 0;
    const longestName = Math.max(...statuses.map((s) => s.name.length));
    const contentWidth = longestName + 5; // +2 for prefix "> " or "  ", +3 for icon "✓ "
    const maxAllowed = Math.max(15, Math.floor((columns - 6) * 0.4)); // 40% of the container, at least 15 columns
    return Math.min(contentWidth, maxAllowed);
  }, [statuses, serverCount, columns]);

  const safeIndex = useMemo(() => {
    if (serverCount === 0) return 0;
    return Math.max(0, Math.min(selectedIndex, serverCount - 1));
  }, [selectedIndex, serverCount]);

  // Scroll so the selected item stays visible
  React.useEffect(() => {
    if (safeIndex < scrollOffset) {
      setScrollOffset(safeIndex);
    } else if (safeIndex >= scrollOffset + maxVisible) {
      setScrollOffset(safeIndex - maxVisible + 1);
    }
  }, [safeIndex, scrollOffset, maxVisible]);

  const visibleServers = useMemo(() => {
    return statuses.slice(scrollOffset, scrollOffset + maxVisible);
  }, [statuses, scrollOffset, maxVisible]);

  useInput((input, key) => {
    if (key.escape || (key.ctrl && (input === "c" || input === "C"))) {
      onCancel();
      return;
    }
    if (serverCount === 0) {
      return;
    }
    if (key.upArrow) {
      onSelect(Math.max(0, selectedIndex - 1));
      return;
    }
    if (key.downArrow) {
      onSelect(Math.min(serverCount - 1, selectedIndex + 1));
      return;
    }
    if (key.pageUp) {
      onSelect(Math.max(0, selectedIndex - maxVisible));
      return;
    }
    if (key.pageDown) {
      onSelect(Math.min(serverCount - 1, selectedIndex + maxVisible));
      return;
    }
    if (key.home) {
      onSelect(0);
      return;
    }
    if (key.end) {
      onSelect(serverCount - 1);
    }
    // Enter opens the details
    if (key.return) {
      onEnter();
      return;
    }
  });

  const readyCount = statuses.filter((s) => s.status === "ready").length;
  const startingCount = statuses.filter((s) => s.status === "starting").length;
  const reconnectingCount = statuses.filter((s) => s.status === "reconnecting").length;
  const failedCount = statuses.filter((s) => s.status === "failed").length;
  const signInCount = statuses.filter((s) => s.status === "auth_required").length;

  return (
    <Box
      flexDirection="column"
      width={Math.max(20, columns - 6)}
      height={Math.max(5, Math.min(rows - 1, 30))}
      overflow="hidden"
      paddingX={1}
      marginTop={1}
    >
      <Box flexDirection="column" borderStyle="round" borderDimColor flexGrow={1} overflow="hidden">
        {/* Header row */}
        <Box paddingX={1} gap={1}>
          <Text bold color="#f5a30b">
            {t("mcpList.title")}
          </Text>
          <Box gap={1}>
            <Text dimColor>(</Text>
            <Text color="green">{t("mcpList.countReady", { count: readyCount })}</Text>
            <Text color="yellow">{t("mcpList.countStarting", { count: startingCount })}</Text>
            {reconnectingCount > 0 && (
              <Text color="#ff9900">{t("mcpList.countReconnecting", { count: reconnectingCount })}</Text>
            )}
            {signInCount > 0 && <Text color="#ff9900">{t("mcpList.countSignIn", { count: signInCount })}</Text>}
            <Text color="red">{t("mcpList.countFailed", { count: failedCount })}</Text>
            <Text dimColor>)</Text>
          </Box>
        </Box>
        {/* Items list */}
        <Box
          borderTop={true}
          borderBottom={true}
          borderLeft={false}
          borderRight={false}
          borderStyle="round"
          borderDimColor
          flexDirection="column"
          flexGrow={1}
          paddingX={1}
          overflow="hidden"
        >
          {visibleServers.map((status, i) => {
            const actualIndex = scrollOffset + i;
            const isSelected = actualIndex === safeIndex;

            return (
              <ServerRow
                key={`server-${status.name}`}
                status={status}
                selected={isSelected}
                labelColumnWidth={labelColumnWidth}
              />
            );
          })}
          {scrollOffset > 0 || scrollOffset + maxVisible < serverCount ? (
            <Box marginTop={1}>
              {scrollOffset > 0 ? <Text dimColor>… {scrollOffset} servers above. </Text> : null}
              {scrollOffset + maxVisible < serverCount ? (
                <Text dimColor>… {serverCount - scrollOffset - maxVisible} servers below.</Text>
              ) : null}
            </Box>
          ) : null}
        </Box>
        {/* Footer */}
        <Box paddingX={1}>
          <Text dimColor>{t("mcpList.listHelp")}</Text>
        </Box>
      </Box>
    </Box>
  );
}

function ServerRow({
  status,
  selected,
  labelColumnWidth,
}: {
  status: McpServerStatus;
  selected: boolean;
  labelColumnWidth: number;
}): React.ReactElement {
  const icon =
    status.status === "ready"
      ? "✓"
      : status.status === "failed"
        ? "✗"
        : status.status === "reconnecting"
          ? "↻"
          : status.status === "auth_required"
            ? "!"
            : "●";
  const color =
    status.status === "ready"
      ? "green"
      : status.status === "failed"
        ? "red"
        : status.status === "reconnecting" || status.status === "auth_required"
          ? "#ff9900"
          : "yellow";

  // Loading animation: cycles (empty) → . → .. → ... → (empty) → ...
  const [dots, setDots] = React.useState(0);
  React.useEffect(() => {
    if (status.status !== "starting" && status.status !== "reconnecting") return;
    const interval = setInterval(() => {
      setDots((d) => (d + 1) % 4);
    }, 500);
    return () => clearInterval(interval);
  }, [status.status]);

  const detail =
    status.status === "ready"
      ? t("mcpList.ready", { tools: status.toolCount, prompts: status.promptCount, resources: status.resourceCount })
      : status.status === "failed"
        ? t("mcpList.failed")
        : status.status === "auth_required"
          ? t("mcpList.needsSignIn")
          : status.status === "reconnecting"
            ? t("mcpList.reconnecting") + (dots > 0 ? ".".repeat(dots) : "   ")
            : t("mcpList.starting") + (dots > 0 ? ".".repeat(dots) : "   ");

  return (
    <Box flexDirection="column" marginBottom={1}>
      {/* Server row */}
      <Box gap={2}>
        <Box width={labelColumnWidth} flexShrink={0}>
          <Text color={selected ? "#f5a30b" : undefined}>
            {selected ? "> " : "  "}
            <Text color={color}>{icon} </Text>
            <Text bold>{status.name}</Text>
          </Text>
        </Box>
        <Box flexGrow={1}>
          <Text dimColor>{detail}</Text>
        </Box>
      </Box>

      {/* Error message for failed or reconnecting servers */}
      {status.status !== "ready" && status.status !== "starting" && status.error ? (
        <ErrorRow error={status.error} />
      ) : null}
    </Box>
  );
}

// ==================== Server details ====================
function ServerDetailView({
  server,
  onBack,
  onCancel,
  onReconnect,
  onSignOut,
  onRemove,
  removable,
  rows,
  columns,
}: {
  server: McpServerStatus;
  onBack: () => void;
  onCancel: () => void;
  onReconnect: (name: string) => void;
  onSignOut?: (name: string) => void;
  onRemove?: (name: string) => void;
  removable: boolean;
  rows: number;
  columns: number;
}): React.ReactElement {
  const [activeIndex, setActiveIndex] = React.useState(0);
  const hasReconnect = server.status === "failed" || server.status === "auth_required";
  const canScroll = server.status === "ready";
  // Actions come first in the list, before the tools; each runs on Enter.
  const actions = useMemo(() => {
    const list: Array<{ name: string; run: () => void }> = [];
    if (hasReconnect)
      list.push({
        name: server.status === "auth_required" ? t("mcpList.signIn") : t("mcpList.reconnect"),
        run: () => onReconnect(server.name),
      });
    if (server.canSignOut && onSignOut) list.push({ name: t("mcpList.signOut"), run: () => onSignOut(server.name) });
    if (removable && onRemove) list.push({ name: t("mcpList.remove"), run: () => onRemove(server.name) });
    return list;
  }, [server, hasReconnect, removable, onReconnect, onSignOut, onRemove]);
  const hasActions = actions.length > 0;

  // Every item (tools, prompts, resources) plus the Reconnect option
  const allItems = useMemo(() => {
    const items: { type: string; name: string }[] = actions.map((action) => ({ type: "action", name: action.name }));
    server.tools.forEach((tool) => items.push({ type: "tool", name: tool }));
    server.prompts.forEach((prompt) => items.push({ type: "prompt", name: prompt }));
    server.resources.forEach((resource) => items.push({ type: "resource", name: resource }));
    return items;
  }, [server, actions]);

  const totalItems = allItems.length;

  const maxVisible = useMemo(() => {
    const reservedLines = 12; // header + title + stats + error + footer + borders
    const availableLines = Math.max(0, Math.min(rows, 30) - reservedLines);
    return Math.max(1, availableLines);
  }, [rows]);

  const visibleStartRef = React.useRef(0);

  const visibleStart = useMemo(() => {
    if (totalItems === 0) return 0;
    const currentStart = visibleStartRef.current;
    let newStart = currentStart;
    if (activeIndex < currentStart) {
      newStart = activeIndex;
    } else if (activeIndex >= currentStart + maxVisible) {
      newStart = activeIndex - maxVisible + 1;
    }
    newStart = Math.max(0, Math.min(newStart, Math.max(0, totalItems - maxVisible)));
    visibleStartRef.current = newStart;
    return newStart;
  }, [activeIndex, maxVisible, totalItems]);

  const visibleItems = allItems.slice(visibleStart, visibleStart + maxVisible);

  useInput((input, key) => {
    if (key.ctrl && (input === "c" || input === "C")) {
      onCancel();
      return;
    }
    if (key.escape) {
      onBack();
      return;
    }
    if (key.return || input === " ") {
      if (activeIndex < actions.length) {
        actions[activeIndex]!.run();
        onBack();
        return;
      }
      onBack();
      return;
    }
    if (!canScroll && !hasActions) return;
    if (key.upArrow) {
      setActiveIndex((prev) => Math.max(0, prev - 1));
      return;
    }
    if (key.downArrow) {
      setActiveIndex((prev) => Math.min(totalItems - 1, prev + 1));
      return;
    }
    if (key.pageUp && canScroll) {
      setActiveIndex((prev) => Math.max(0, prev - maxVisible));
      return;
    }
    if (key.pageDown && canScroll) {
      setActiveIndex((prev) => Math.min(totalItems - 1, prev + maxVisible));
      return;
    }
    if (key.home && canScroll) {
      setActiveIndex(0);
      return;
    }
    if (key.end && canScroll) {
      setActiveIndex(totalItems - 1);
    }
  });

  const statusIcon =
    server.status === "ready"
      ? "✓"
      : server.status === "failed"
        ? "✗"
        : server.status === "reconnecting"
          ? "↻"
          : server.status === "auth_required"
            ? "!"
            : "●";
  const statusColor =
    server.status === "ready"
      ? "green"
      : server.status === "failed"
        ? "red"
        : server.status === "reconnecting" || server.status === "auth_required"
          ? "#ff9900"
          : "yellow";

  return (
    <Box
      flexDirection="column"
      width={Math.max(20, columns - 6)}
      height={Math.max(5, Math.min(rows - 1, 30))}
      overflow="hidden"
      paddingX={1}
      marginTop={1}
    >
      <Box flexDirection="column" borderStyle="round" borderDimColor flexGrow={1} overflow="hidden">
        {/* Header row */}
        <Box paddingX={1} gap={1}>
          <Text color={statusColor}>{statusIcon} </Text>
          <Text bold color="#f5a30b" wrap="truncate-end">
            {server.name}
          </Text>
          <Text dimColor>— {server.status === "ready" ? t("mcpList.details") : t("mcpList.status")}</Text>
        </Box>
        {/* Server info */}
        <Box paddingX={1} marginLeft={3}>
          <Text wrap="truncate-end">
            {server.status === "ready"
              ? t("mcpList.counts", {
                  tools: server.toolCount,
                  prompts: server.promptCount,
                  resources: server.resourceCount,
                })
              : t("mcpList.statusLine", {
                  status:
                    server.status === "failed"
                      ? t("mcpList.failed")
                      : server.status === "auth_required"
                        ? t("mcpList.needsSignIn")
                        : server.status === "reconnecting"
                          ? t("mcpList.reconnecting")
                          : t("mcpList.starting"),
                })}
          </Text>
        </Box>
        {/* Error for failed/reconnecting */}
        {server.error && server.status !== "ready" && server.status !== "starting" ? (
          <Box paddingX={1} marginLeft={3}>
            <ErrorRow error={server.error} />
          </Box>
        ) : null}
        {/* Items list */}
        <Box
          borderTop={true}
          borderBottom={true}
          borderLeft={false}
          borderRight={false}
          borderStyle="round"
          borderDimColor
          flexDirection="column"
          flexGrow={1}
          paddingX={1}
          overflow="hidden"
        >
          {visibleStart > 0 ? (
            <Box>
              <Text dimColor>▲</Text>
            </Box>
          ) : (
            <Text> </Text>
          )}
          <Box paddingX={1} flexDirection="column">
            {visibleItems.length === 0 ? (
              <Box paddingY={1}>
                <Text dimColor>{t("cliUi.noItemsAvailable")}</Text>
              </Box>
            ) : (
              visibleItems.map((item, idx) => {
                const actualIndex = visibleStart + idx;
                const isSelected = actualIndex === activeIndex;
                return <ItemRow key={`${item.type}-${item.name}-${actualIndex}`} item={item} selected={isSelected} />;
              })
            )}
          </Box>
          {visibleStart > 0 || visibleStart + maxVisible < totalItems ? (
            <Box marginTop={1} gap={1}>
              {totalItems - visibleStart - maxVisible > 0 ? <Text dimColor>▼</Text> : <Text> </Text>}
              {visibleStart > 0 ? <Text dimColor>… {visibleStart} items above. </Text> : null}
              {totalItems - visibleStart - maxVisible > 0 ? (
                <Text dimColor>… {totalItems - visibleStart - maxVisible} items below.</Text>
              ) : null}
            </Box>
          ) : null}
        </Box>
        {/* Footer */}
        <Box paddingX={1}>
          <Text dimColor>
            {hasReconnect ? t("cliUi.mcpReconnectHelp") : canScroll ? t("mcpList.scrollHelp") : t("mcpList.backHelp")}
          </Text>
        </Box>
      </Box>
    </Box>
  );
}

function ItemRow({ item, selected }: { item: { type: string; name: string }; selected: boolean }): React.ReactElement {
  const isAction = item.type === "action";
  const icon = isAction ? "↻" : item.type === "tool" ? "🔧" : item.type === "prompt" ? "📝" : "📦";
  const color = isAction && selected ? "#ff9900" : selected ? "#f5a30b" : undefined;

  return (
    <Box height={1} flexDirection="row">
      <Text color={selected ? "#f5a30b" : undefined}>{selected ? "> " : "  "}</Text>
      <Text dimColor>{icon} </Text>
      <Text color={color} dimColor={!selected} bold={isAction} wrap="truncate-end">
        {isAction ? `[${item.name}]` : item.name}
      </Text>
    </Box>
  );
}

function ErrorRow({ error }: { error: string }): React.ReactElement {
  // Split the error message into lines, each shown on its own
  const lines = error.split("\n").filter((line) => line.trim().length > 0);

  return (
    <Box
      flexDirection="column"
      marginLeft={4}
      marginTop={0}
      marginBottom={0}
      borderStyle="round"
      borderColor="red"
      borderDimColor
    >
      {lines.map((line, index) => (
        <Box key={index}>
          <Text color="red" dimColor>
            {line}
          </Text>
        </Box>
      ))}
    </Box>
  );
}
