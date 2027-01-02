import type { ResolvedSandbox } from "./sandbox";
import type OpenAI from "openai";
import type sharp from "sharp";
import type { ReasoningEffort } from "../settings";

export type CreateOpenAIClient = {
  (): OpenAIClientResult;
  prepare?: (signal?: AbortSignal) => Promise<void>;
};

export type OpenAIClientResult = {
  client: OpenAI | null;
  /** Privacy mode is on: the client masks what it sends, and nothing may go out around it. */
  privacy?: boolean;
  apiKey?: string;
  model: string;
  baseURL?: string;
  temperature?: number;
  thinkingEnabled: boolean;
  reasoningEffort?: ReasoningEffort;
  debugLogEnabled?: boolean;
  telemetryEnabled?: boolean;
  notify?: string;
  webSearchTool?: string;
  deepseekSearchApiEnabled?: boolean;
  env?: Record<string, string>;
};

export type ToolCall = {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
};

export type SharpLoader = () => Promise<typeof sharp>;

export type ToolExecutionContext = {
  signal?: AbortSignal;
  sessionId: string;
  projectRoot: string;
  toolCall: ToolCall;
  createOpenAIClient?: CreateOpenAIClient;
  loadSharp?: SharpLoader;
  onProcessStart?: (processId: string | number, command: string) => void;
  onProcessExit?: (processId: string | number) => void;
  onProcessStdout?: (processId: string | number, chunk: string) => void;
  onProcessTimeoutControl?: (processId: string | number, control: ProcessTimeoutControl | null) => void;
  onBackgroundProcessComplete?: (completion: BackgroundProcessCompletion) => void;
  onBeforeFileMutation?: (filePath: string) => void;
  onAfterFileMutation?: (filePath: string) => void;
  onLoadSkill?: (skillName: string) => Promise<ToolExecutionResult>;
  onRunSubagent?: (request: SubagentRequest) => Promise<ToolExecutionResult>;
  onStartBackgroundSubagent?: (request: SubagentRequest, done: () => void) => BackgroundSubagentStart;
  /** Sandbox for bash commands; absent means no sandbox (subagent runs and tests set their own). */
  sandbox?: ResolvedSandbox;
  bashTimeoutMs?: number;
  bashMinTimeoutMs?: number;
};

export type ToolExecutionHooks = {
  signal?: AbortSignal;
  onProcessStart?: (processId: string | number, command: string) => void;
  onProcessExit?: (processId: string | number) => void;
  onProcessStdout?: (processId: string | number, chunk: string) => void;
  onProcessTimeoutControl?: (processId: string | number, control: ProcessTimeoutControl | null) => void;
  onBackgroundProcessComplete?: (completion: BackgroundProcessCompletion) => void;
  onBeforeFileMutation?: (filePath: string) => void;
  onAfterFileMutation?: (filePath: string) => void;
  onLoadSkill?: (skillName: string) => Promise<ToolExecutionResult>;
  onRunSubagent?: (request: SubagentRequest) => Promise<ToolExecutionResult>;
  onStartBackgroundSubagent?: (request: SubagentRequest, done: () => void) => BackgroundSubagentStart;
  sandbox?: ResolvedSandbox;
  shouldStop?: () => boolean;
};

/** What the Agent tool asks for: a subagent with a clean context, read-only except in "work" mode. */
export type SubagentRequest = {
  description: string;
  prompt: string;
  mode: "review" | "explore" | "plan" | "debug" | "work";
  /** A custom agent by name (.colmena/agents): its own prompt and model, read-only like the others. */
  agent?: string;
  /** Runs while the agent keeps working; the answer arrives as a message. */
  background?: boolean;
  /**
   * The Agent tool call that started it. A "work" subagent that needs the user's permission pauses,
   * and the same call resumes it once the user answers (SessionManager.runSubagent).
   */
  toolCallId?: string;
};

/** Result of asking for a background subagent: its id, or why it cannot run in the background. */
export type BackgroundSubagentStart =
  /** `edits`: a "work" subagent in a worktree of its own, merged back when it finishes. */
  { ok: true; id: string; edits?: boolean } | { ok: false; reason: string };

export type BackgroundProcessCompletion = {
  taskId: string;
  processId: number;
  command: string;
  outputPath: string;
  ok: boolean;
  exitCode: number | null;
  signal: string | null;
  error?: string;
  cwd: string | null;
  shellPath: string;
  startedAtMs: number;
  completedAtMs: number;
  /** Paths the command created inside the project that the user must hear about (sandbox). */
  sandboxWarnings?: string[];
};

export type ProcessTimeoutInfo = {
  timeoutMs: number;
  startedAtMs: number;
  deadlineAtMs: number;
  timedOut: boolean;
};

export type ProcessTimeoutControl = {
  getInfo: () => ProcessTimeoutInfo;
  setTimeoutMs: (timeoutMs: number) => ProcessTimeoutInfo;
};

export type ToolExecutionResult = {
  ok: boolean;
  name: string;
  output?: string;
  error?: string;
  metadata?: Record<string, unknown>;
  awaitUserResponse?: boolean;
  followUpMessages?: ToolExecutionFollowUpMessage[];
};

export type ToolExecutionFollowUpMessage = {
  role: "system" | "user";
  content: string;
  contentParams?: unknown | null;
  visible?: boolean;
};

export type ToolHandler = (
  args: Record<string, unknown>,
  context: ToolExecutionContext
) => Promise<ToolExecutionResult>;

export type ToolCallExecution = {
  toolCallId: string;
  content: string;
  result: ToolExecutionResult;
};
