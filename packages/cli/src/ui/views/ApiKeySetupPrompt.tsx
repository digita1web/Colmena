import React, { useEffect, useRef, useState } from "react";
import { Box, Text, useApp, useStdout, useWindowSize } from "ink";
import { DEFAULT_BASE_URL, submitApiKey, type ApiKeySetup, verifyAndSavePlusKey, t } from "colmena-core";
import { DropdownMenu, SingleLineInput, applySingleLineEdit } from "../components";
import { EMPTY_BUFFER } from "../core/prompt-buffer";
import { useBracketedPaste, useTerminalInput } from "../hooks";

type Props = ApiKeySetup & {
  onDone: () => void;
  verifyPlus?: typeof verifyAndSavePlusKey;
};

export function ApiKeySetupPrompt({
  baseURL,
  subscriptionPlan,
  regularKeyOverride,
  onDone,
  verifyPlus = verifyAndSavePlusKey,
}: Props): React.ReactElement {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const { columns } = useWindowSize();
  useBracketedPaste(stdout, true);
  const [buffer, setBuffer] = useState(EMPTY_BUFFER);
  // A paste and Enter can arrive before React renders the edited buffer.
  const latest = useRef(EMPTY_BUFFER);
  const [step, setStep] = useState<"input" | "confirm" | "verifying">("input");
  const [confirmation, setConfirmation] = useState({ cn: false, question: "" });
  const [choice, setChoice] = useState(0);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  function backToInput(message = "") {
    pending.current?.abort();
    pending.current = null;
    setError(message);
    setStep("input");
    setChoice(0);
  }

  async function confirmPlus() {
    const controller = new AbortController();
    pending.current = controller;
    setStep("verifying");
    try {
      const message = await verifyPlus(latest.current.text.trim(), controller.signal);
      if (controller.signal.aborted) return;
      if (message) backToInput(message);
      else onDone();
    } catch {
      if (!controller.signal.aborted) backToInput(t("cliUi.apiKeyVerifyFailed"));
    }
  }

  useTerminalInput((input, key) => {
    if (key.ctrl && input === "c") {
      pending.current?.abort();
      exit();
      return;
    }
    if (key.escape) {
      if (step === "input") onDone();
      else backToInput();
      return;
    }
    if (pending.current) return;
    if (step === "confirm") {
      if (key.upArrow || key.downArrow || key.tab) setChoice((index) => 1 - index);
      if (key.return) {
        if (choice === 0) void confirmPlus();
        else {
          latest.current = EMPTY_BUFFER;
          setBuffer(EMPTY_BUFFER);
          backToInput();
        }
      }
      return;
    }
    if (key.return) {
      const result = submitApiKey({ baseURL, subscriptionPlan, regularKeyOverride }, latest.current.text);
      if (result.step === "input") setError(result.error);
      else if (result.step === "confirm") {
        setConfirmation(result);
        setStep("confirm");
      } else onDone();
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
  const { question } = confirmation;
  if (step === "confirm") {
    return (
      <DropdownMenu
        width={width}
        title={question}
        items={[
          { key: "yes", label: t("apiKeySetup.yes") },
          { key: "no", label: t("apiKeySetup.reenter") },
        ]}
        activeIndex={choice}
        helpText={t("apiKeySetup.confirmHelp")}
      />
    );
  }
  if (step === "verifying") {
    return <Text>{t("apiKeySetup.verifyingCli")}</Text>;
  }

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
