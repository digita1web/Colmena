import React, { useRef, useState } from "react";
import { Box, Text, useApp, useStdout, useWindowSize } from "ink";
import { DEFAULT_BASE_URL, submitApiKey, type ApiKeySetup, t } from "colmena-core";
import { SingleLineInput, applySingleLineEdit } from "../components";
import { EMPTY_BUFFER } from "../core/prompt-buffer";
import { useBracketedPaste, useTerminalInput } from "../hooks";

type Props = ApiKeySetup & {
  onDone: () => void;
};

export function ApiKeySetupPrompt({ baseURL, regularKeyOverride, onDone }: Props): React.ReactElement {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const { columns } = useWindowSize();
  useBracketedPaste(stdout, true);
  const [buffer, setBuffer] = useState(EMPTY_BUFFER);
  // A paste and Enter can arrive before React renders the edited buffer.
  const latest = useRef(EMPTY_BUFFER);
  const [error, setError] = useState("");

  useTerminalInput((input, key) => {
    if (key.ctrl && input === "c") {
      exit();
      return;
    }
    if (key.escape) {
      onDone();
      return;
    }
    if (key.return) {
      const result = submitApiKey({ baseURL, regularKeyOverride }, latest.current.text);
      if (result.step === "input") setError(result.error);
      else onDone();
      return;
    }
    const text = key.paste ? input.trim() : input;
    if (key.paste && /[\p{Cc}\u2028\u2029]/u.test(text)) {
      setError(t("cliUi.apiKeySingle"));
      return;
    }
    const next = applySingleLineEdit(latest.current, text, key);
    if (next) {
      latest.current = next;
      setBuffer(next);
      setError("");
    }
  });

  const width = Math.min(columns, 72);
  return (
    <Box flexDirection="column" borderStyle="round" borderColor="yellow" paddingX={1} marginY={1} width={width}>
      <Text color="yellow" bold>
        {t("apiKeySetup.title")}
      </Text>
      <SingleLineInput
        state={buffer}
        focused
        placeholder={t("cliUi.apiKeyPlaceholder")}
        width={Math.max(1, width - 4)}
      />
      {baseURL !== DEFAULT_BASE_URL && (
        <Text color="yellow">
          {t("apiKeySetup.customEndpoint", { url: URL.parse(baseURL)?.origin ?? t("apiKeySetup.invalidUrl") })}
        </Text>
      )}
      {error && <Text color="red">{error}</Text>}
      <Text dimColor>{t("cliUi.apiKeyHelp")}</Text>
    </Box>
  );
}
