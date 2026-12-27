import React, { useMemo, useRef, useState } from "react";
import { Box, Text } from "ink";
import { useTerminalInput } from "../hooks";
import { DiffPreview } from "../components/MessageView";
import {
  printableKeepingLines,
  t,
  type AskPermissionRequest,
  type AskPermissionScope,
  type PermissionScope,
} from "colmena-core";
import {
  buildScopePrompts,
  resolvePermissionPrompt,
  type PermissionAnswers,
  type PermissionChoice,
  type PermissionPromptResult,
} from "../core/permission-prompt";

export type { PermissionPromptResult } from "../core/permission-prompt";

type Props = {
  requests: AskPermissionRequest[];
  planMode?: boolean;
  onSubmit: (result: PermissionPromptResult) => void;
  onCancel: () => void;
};

type PromptOption = {
  kind: PermissionChoice;
  label: string;
  scopeDescription?: string;
  scopeColor?: string;
};

export function PermissionPrompt(props: Props): React.ReactElement {
  const batchKey = JSON.stringify(props.requests.map(({ toolCallId, scopes }) => [toolCallId, scopes]));
  return <PermissionPromptForm key={batchKey} {...props} />;
}

function PermissionPromptForm({ requests, planMode = false, onSubmit, onCancel }: Props): React.ReactElement | null {
  const prompts = useMemo(() => buildScopePrompts(requests), [requests]);
  const [answers, setAnswers] = useState<PermissionAnswers>({});
  const [cursor, setCursor] = useState(0);
  const closed = useRef(false);
  const { index } = resolvePermissionPrompt(prompts, answers);
  const prompt = prompts[index];
  const options = prompt ? buildOptions(prompt.scope, planMode) : [];
  const activeIndex = Math.min(cursor, options.length - 1);

  function commit(choice: PermissionChoice): void {
    const nextAnswers = { ...answers, [index]: choice };
    const next = resolvePermissionPrompt(prompts, nextAnswers);
    setAnswers(nextAnswers);
    setCursor(0);
    if (next.index === -1) {
      closed.current = true;
      onSubmit(next.result);
    }
  }

  useTerminalInput((input, key) => {
    if (!prompt || closed.current) {
      return;
    }
    if (key.escape || (key.ctrl && (input === "c" || input === "C"))) {
      closed.current = true;
      onCancel();
      return;
    }
    if (key.upArrow) {
      setCursor(Math.max(0, activeIndex - 1));
      return;
    }
    if (key.downArrow) {
      setCursor(Math.min(options.length - 1, activeIndex + 1));
      return;
    }
    const selection = key.return ? activeIndex : /^[1-9]$/.test(input) ? Number(input) - 1 : -1;
    const option = options[selection];
    if (option) commit(option.kind);
  });

  if (!prompt) {
    return null;
  }

  return (
    <Box flexDirection="column" borderStyle="round" borderColor="yellow" paddingX={1} marginY={1}>
      <Box marginBottom={1}>
        <Text color="yellow" bold>
          {t("permission.title")}
        </Text>
        <Text dimColor>
          {" "}
          {index + 1}/{prompts.length}
        </Text>
      </Box>
      {/* What the model wrote, shown without control characters that could disguise it. */}
      <Text bold>{printableKeepingLines(prompt.request.name)}</Text>
      <Text>{printableKeepingLines(prompt.request.command)}</Text>
      {prompt.request.description ? (
        <Text color="#f5a30b">{printableKeepingLines(prompt.request.description)}</Text>
      ) : null}
      {prompt.request.diff ? (
        <Box marginTop={1}>
          <DiffPreview
            filePath={prompt.request.diff.filePath}
            added={prompt.request.diff.details.added}
            removed={prompt.request.diff.details.removed}
            lines={prompt.request.diff.details.lines.map((line) => ({
              ...line,
              marker: line.kind === "added" ? "+" : line.kind === "removed" ? "-" : " ",
            }))}
          />
        </Box>
      ) : null}
      <Box marginTop={1}>
        <Text>{t("permission.proceed")}</Text>
      </Box>
      <Box flexDirection="column" marginTop={1}>
        {options.map((option, optionIndex) => (
          <Text key={option.kind} color={optionIndex === activeIndex ? "#f5a30b" : undefined}>
            {optionIndex === activeIndex ? "> " : "  "}
            {optionIndex + 1}. {renderOptionLabel(option)}
          </Text>
        ))}
      </Box>
      <Box marginTop={1}>
        <Text dimColor>{t("permission.help")}</Text>
      </Box>
    </Box>
  );
}

function renderOptionLabel(option: PromptOption): React.ReactNode {
  if (option.scopeDescription && option.scopeColor) {
    return (
      <>
        {option.label}
        <Text color={option.scopeColor}>{option.scopeDescription}</Text>
      </>
    );
  }
  return option.label;
}

function buildOptions(scope: AskPermissionScope, planMode: boolean): PromptOption[] {
  const options: PromptOption[] = [{ kind: "allow", label: t("permission.yes") }];
  if (scope !== "unknown") {
    options.push({
      kind: "session",
      label: t("permission.session"),
      scopeDescription: describeScope(scope),
      scopeColor: getScopeRiskColor(scope),
    });
  }
  if (!planMode && scope !== "unknown") {
    options.push({
      kind: "always",
      label: t("permission.always"),
      scopeDescription: describeScope(scope),
      scopeColor: getScopeRiskColor(scope),
    });
  }
  options.push({ kind: "deny", label: t("permission.no") });
  return options;
}

export function getScopeRiskColor(scope: AskPermissionScope): string {
  switch (scope) {
    case "read-in-cwd":
    case "read-in-tmp":
    case "write-in-tmp":
    case "query-git-log":
      return "#22c55e";
    case "read-out-cwd":
    case "write-in-cwd":
    case "network":
    case "mcp":
      return "#f59e0b";
    case "write-out-cwd":
    case "delete-in-cwd":
    case "delete-out-cwd":
    case "mutate-git-log":
    case "unknown":
      return "#ef4444";
    default:
      return "#ef4444";
  }
}

function describeScope(scope: PermissionScope): string {
  switch (scope) {
    case "read-in-cwd":
      return t("permission.readInCwd");
    case "read-in-tmp":
      return t("permission.readInTmp");
    case "read-out-cwd":
      return t("permission.readOutCwd");
    case "write-in-cwd":
      return t("permission.writeInCwd");
    case "write-in-tmp":
      return t("permission.writeInTmp");
    case "write-out-cwd":
      return t("permission.writeOutCwd");
    case "delete-in-cwd":
      return t("permission.deleteInCwd");
    case "delete-out-cwd":
      return t("permission.deleteOutCwd");
    case "query-git-log":
      return t("permission.queryGitLog");
    case "mutate-git-log":
      return t("permission.mutateGitLog");
    case "network":
      return t("permission.network");
    case "mcp":
      return t("permission.mcp");
    default:
      return scope;
  }
}
