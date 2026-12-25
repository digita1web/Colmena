import React, { useMemo, useState } from "react";
import { Box, Text, useInput, useWindowSize } from "ink";
import { CONNECTORS, t, type Connector, type MessageKey, type RegistryConnector } from "colmena-core";

type Props = {
  /** Names already in mcpServers, marked as added. */
  configured: ReadonlySet<string>;
  /** Adds a catalog connector or a registry result; resolves with the message to show. */
  onAdd: (choice: { connector: Connector } | { registry: RegistryConnector }) => Promise<string>;
  onSearch: (query: string) => Promise<RegistryConnector[]>;
  onCancel: () => void;
};

type Row = { type: "header"; label: string } | { type: "connector"; connector: Connector } | { type: "search" };

const CATEGORY_ORDER: Connector["category"][] = ["code", "data", "cloud", "work", "payments", "docs", "browser"];

const authLabel = (connector: Connector) =>
  connector.auth.kind === "oauth"
    ? t("connectors.authOauth")
    : connector.auth.kind === "token"
      ? t("connectors.authToken")
      : t("connectors.authNone");

/** /conectores: a curated list of official MCP connectors, plus a search of the official registry. */
export function ConnectorsView({ configured, onAdd, onSearch, onCancel }: Props): React.ReactElement {
  const { rows: screenRows, columns } = useWindowSize();
  const rows = useMemo<Row[]>(() => {
    const list: Row[] = [];
    for (const category of CATEGORY_ORDER) {
      const items = CONNECTORS.filter((connector) => connector.category === category);
      if (items.length === 0) continue;
      list.push({ type: "header", label: t(`connectors.category.${category}`) });
      for (const connector of items) list.push({ type: "connector", connector });
    }
    list.push({ type: "search" });
    return list;
  }, []);
  const selectable = rows.map((row, index) => (row.type === "header" ? -1 : index)).filter((index) => index >= 0);
  const [cursor, setCursor] = useState(0);
  const [mode, setMode] = useState<"list" | "query" | "results" | "message">("list");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<RegistryConnector[]>([]);
  const [resultCursor, setResultCursor] = useState(0);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const show = (text: string) => {
    setMessage(text);
    setMode("message");
  };
  const add = (choice: { connector: Connector } | { registry: RegistryConnector }) => {
    setBusy(true);
    onAdd(choice)
      .then(show, (error: unknown) => show(error instanceof Error ? error.message : String(error)))
      .finally(() => setBusy(false));
  };

  useInput((input, key) => {
    if (busy) return;
    if (key.ctrl && (input === "c" || input === "C")) return onCancel();
    if (mode === "message") {
      if (key.escape || key.return || input === " ") setMode("list");
      return;
    }
    if (mode === "query") {
      if (key.escape) return setMode("list");
      if (key.return) {
        if (!query.trim()) return;
        setBusy(true);
        onSearch(query)
          .then((found) => {
            setResults(found);
            setResultCursor(0);
            if (found.length === 0) show(t("connectors.noResults", { query }));
            else setMode("results");
          })
          .catch((error: unknown) =>
            show(t("connectors.searchFailed", { error: error instanceof Error ? error.message : String(error) }))
          )
          .finally(() => setBusy(false));
        return;
      }
      if (key.backspace || key.delete) return setQuery((value) => value.slice(0, -1));
      if (input && !key.ctrl && !key.meta) setQuery((value) => (value + input).slice(0, 80));
      return;
    }
    if (mode === "results") {
      if (key.escape) return setMode("query");
      if (key.upArrow) return setResultCursor((value) => Math.max(0, value - 1));
      if (key.downArrow) return setResultCursor((value) => Math.min(results.length - 1, value + 1));
      if (key.return && results[resultCursor]) add({ registry: results[resultCursor] });
      return;
    }
    if (key.escape) return onCancel();
    if (key.upArrow) return setCursor((value) => Math.max(0, value - 1));
    if (key.downArrow) return setCursor((value) => Math.min(selectable.length - 1, value + 1));
    if (key.return || input === " ") {
      const row = rows[selectable[cursor] ?? -1];
      if (row?.type === "connector") add({ connector: row.connector });
      else if (row?.type === "search") {
        setQuery("");
        setMode("query");
      }
    }
  });

  const width = Math.max(20, columns - 6);
  const visible = Math.max(5, Math.min(screenRows - 8, 24));
  const selectedRow = selectable[cursor] ?? 0;
  const start = Math.max(0, Math.min(selectedRow - Math.floor(visible / 2), rows.length - visible));

  return (
    <Box flexDirection="column" width={width} paddingX={1} marginTop={1}>
      <Box flexDirection="column" borderStyle="round" borderDimColor paddingX={1}>
        <Text bold color="#229ac3">
          {t("connectors.title")}
        </Text>
        {mode === "message" ? (
          <Box flexDirection="column" marginTop={1}>
            <Text wrap="wrap">{message}</Text>
            <Text dimColor>{t("connectors.messageHelp")}</Text>
          </Box>
        ) : mode === "query" ? (
          <Box flexDirection="column" marginTop={1}>
            <Text>{t("connectors.searchPrompt")}</Text>
            <Text>
              <Text color="#229ac3">{"› "}</Text>
              {query}
              <Text inverse> </Text>
            </Text>
            <Text dimColor>{busy ? t("connectors.searching") : t("connectors.searchHelp")}</Text>
          </Box>
        ) : mode === "results" ? (
          <Box flexDirection="column" marginTop={1}>
            <Text color="yellow">{t("connectors.unverifiedNote")}</Text>
            {results.slice(0, visible).map((result, index) => (
              <Box key={result.registryName} flexDirection="column">
                <Text color={index === resultCursor ? "#229ac3" : undefined} wrap="truncate-end">
                  {index === resultCursor ? "> " : "  "}
                  <Text bold>{result.title}</Text>
                  <Text dimColor> {result.registryName}</Text>
                </Text>
                {index === resultCursor ? (
                  <Text dimColor wrap="truncate-end">
                    {"    "}
                    {result.description || result.url}
                  </Text>
                ) : null}
              </Box>
            ))}
            <Text dimColor>{busy ? t("connectors.adding") : t("connectors.resultsHelp")}</Text>
          </Box>
        ) : (
          <Box flexDirection="column" marginTop={1}>
            {rows.slice(start, start + visible).map((row, offset) => {
              const index = start + offset;
              const selected = index === selectedRow;
              if (row.type === "header")
                return (
                  <Text key={`h-${row.label}`} dimColor bold>
                    {row.label}
                  </Text>
                );
              if (row.type === "search")
                return (
                  <Text key="search" color={selected ? "#229ac3" : undefined}>
                    {selected ? "> " : "  "}
                    {t("connectors.searchItem")}
                  </Text>
                );
              const added = configured.has(row.connector.id);
              return (
                <Text key={row.connector.id} color={selected ? "#229ac3" : undefined} wrap="truncate-end">
                  {selected ? "> " : "  "}
                  <Text color={added ? "green" : undefined}>{added ? "✓ " : "  "}</Text>
                  <Text bold>{row.connector.name}</Text>
                  <Text dimColor>
                    {"  "}
                    {t(`connectors.description.${row.connector.id.replace(/-/g, "_")}` as MessageKey)} ·{" "}
                    {authLabel(row.connector)}
                  </Text>
                </Text>
              );
            })}
            <Text dimColor>{busy ? t("connectors.adding") : t("connectors.listHelp")}</Text>
          </Box>
        )}
      </Box>
    </Box>
  );
}
