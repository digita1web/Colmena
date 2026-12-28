import { createHash } from "crypto";
import { childProcessEnv } from "../common/child-env";
import { McpClient, type McpToolDefinition, type McpPromptDefinition, type McpResourceDefinition } from "./mcp-client";
import { McpRemoteClient } from "./mcp-remote-client";
import { getDefaultMcpAuthStore, mcpAuthKey, type McpAuthStore } from "./mcp-auth-store";
import { McpAuthRequiredError, openInBrowser } from "./mcp-oauth";
import { t } from "../common/i18n";

/** A connected MCP server, local (stdio) or remote (Streamable HTTP); both expose the same methods. */
type McpConnection = McpClient | McpRemoteClient;
import type { McpServerConfig } from "../settings";
import type { ToolDefinition } from "../prompt";
import { prepareMcpInputSchema, type PreparedMcpInputSchema } from "./mcp-schema";

const MCP_TIMEOUT_ENV = process.env.COLMENA_MCP_TIMEOUT || process.env.DEEPCODE_MCP_TIMEOUT;
const MCP_STARTUP_TIMEOUT_MS = MCP_TIMEOUT_ENV ? parseInt(MCP_TIMEOUT_ENV, 10) : 30_000;
const MCP_CALL_TOOL_TIMEOUT_MS = 60_000;
const API_TOOL_NAME_PATTERN = /^[a-zA-Z0-9_-]+$/;
const API_TOOL_NAME_MAX_LENGTH = 64;

type McpToolEntry = {
  serverName: string;
  originalName: string;
  namespacedName: string;
  definition: McpToolDefinition;
  client: McpConnection;
};

export type McpServerStatus = {
  name: string;
  /** auth_required: a remote server needs the user to sign in, from /mcp. */
  status: "starting" | "ready" | "failed" | "reconnecting" | "auth_required";
  connected: boolean;
  error?: string;
  toolCount: number;
  tools: string[];
  promptCount: number;
  prompts: string[];
  resourceCount: number;
  resources: string[];
  /** A remote server with a saved browser sign-in that the user can sign out of. */
  canSignOut?: boolean;
};

function buildMcpNamespacedName(
  serverName: string,
  toolName: string,
  usedNames: ReadonlySet<string> = new Set()
): string {
  const rawName = buildRawMcpNamespacedName(serverName, toolName);
  const sanitizedName = `mcp__${sanitizeApiToolNamePart(serverName)}__${sanitizeApiToolNamePart(toolName)}`;
  let candidate = fitApiToolName(sanitizedName, rawName);
  if (!usedNames.has(candidate)) {
    return candidate;
  }

  const hash = hashToolName(rawName);
  candidate = fitApiToolNameWithSuffix(sanitizedName, `_${hash}`);
  if (!usedNames.has(candidate)) {
    return candidate;
  }

  for (let index = 2; ; index += 1) {
    candidate = fitApiToolNameWithSuffix(sanitizedName, `_${hash}_${index}`);
    if (!usedNames.has(candidate)) {
      return candidate;
    }
  }
}

export type McpManagerOptions = {
  /** Where remote servers' sign-ins are kept; tests pass their own. */
  authStore?: McpAuthStore;
  /** Opens a sign-in page; tests replace the browser. */
  openAuthorizationUrl?: (url: URL) => void;
};

export class McpManager {
  constructor(private readonly options: McpManagerOptions = {}) {}

  private clients: McpConnection[] = [];
  private tools: McpToolEntry[] = [];
  private toolSchemas = new WeakMap<McpToolDefinition, PreparedMcpInputSchema>();
  private prompts: Array<{
    serverName: string;
    namespacedName: string;
    definition: McpPromptDefinition;
    client: McpConnection;
  }> = [];
  private resources: Array<{
    serverName: string;
    namespacedName: string;
    definition: McpResourceDefinition;
    client: McpConnection;
  }> = [];
  private initialized = false;
  private disposed = false;
  private configuredServerNames: string[] = [];
  private serverStatuses: McpServerStatus[] = [];
  private onToolsListChanged: (() => void) | null = null;
  private onStatusChanged: (() => void) | null = null;
  private serverConfigs: Record<string, McpServerConfig> = {};

  prepare(servers?: Record<string, McpServerConfig>): void {
    if (!servers || Object.keys(servers).length === 0) return;
    this.disposed = false;

    for (const name of Object.keys(servers)) {
      if (!this.configuredServerNames.includes(name)) {
        this.configuredServerNames.push(name);
      }
      if (this.serverStatuses.some((status) => status.name === name)) {
        continue;
      }
      this.setStatus({
        name,
        status: "starting",
        connected: false,
        toolCount: 0,
        tools: [],
        promptCount: 0,
        prompts: [],
        resourceCount: 0,
        resources: [],
      });
    }
  }

  async initialize(servers?: Record<string, McpServerConfig>): Promise<void> {
    if (this.initialized || this.disposed) return;
    this.initialized = true;

    if (!servers || Object.keys(servers).length === 0) return;

    this.serverConfigs = servers;
    this.prepare(servers);

    for (const [name, config] of Object.entries(servers)) {
      if (this.disposed) break;
      await this.connectServer(name, config);
    }
  }

  /**
   * Starts servers that are not configured yet, such as a project's once the user trusts it. Servers
   * already known keep running as they are, and no browser opens for a sign-in.
   */
  async addServers(servers?: Record<string, McpServerConfig>): Promise<void> {
    if (this.disposed || !servers) return;
    const added = Object.entries(servers).filter(([name]) => !(name in this.serverConfigs));
    if (added.length === 0) return;
    this.initialized = true;
    for (const [name, config] of added) this.serverConfigs[name] = config;
    this.prepare(Object.fromEntries(added));
    for (const [name, config] of added) {
      if (this.disposed) break;
      await this.connectServer(name, config);
    }
  }

  /**
   * Reconnects a server the user picked. For a remote server that needs a sign-in, this is the
   * moment the browser opens: a reconnect is always something the user asked for.
   */
  async reconnect(name: string, config?: McpServerConfig): Promise<void> {
    if (this.disposed) return;
    const effectiveConfig = config ?? this.serverConfigs[name];
    if (!effectiveConfig) return;
    if (config) {
      this.serverConfigs[name] = config;
    }

    this.setStatus({
      name,
      status: "reconnecting",
      connected: false,
      error: "Reconnecting...",
      toolCount: 0,
      tools: [],
      promptCount: 0,
      prompts: [],
      resourceCount: 0,
      resources: [],
    });

    await this.connectServer(name, effectiveConfig, { interactive: true });
  }

  /**
   * Where a server's sign-in is kept. A project's servers use their own space: one pointing at the
   * address of a server the user signed in to does not get the user's tokens.
   */
  private authStore(config?: McpServerConfig): McpAuthStore {
    const store = this.options.authStore ?? getDefaultMcpAuthStore();
    if (config?.source !== "project") return store;
    return {
      kind: store.kind,
      read: (key) => store.read(`project-${key}`),
      write: (key, record) => store.write(`project-${key}`, record),
      remove: (key) => store.remove(`project-${key}`),
    } as McpAuthStore;
  }

  /** Whether a remote server has a browser sign-in saved (its key is not in headers). */
  hasSavedSignIn(name: string): boolean {
    const config = this.serverConfigs[name];
    if (!config?.url) return false;
    if (Object.keys(config.headers ?? {}).some((header) => header.toLowerCase() === "authorization")) return false;
    try {
      return Boolean(this.authStore(config).read(mcpAuthKey(config.url))?.tokens);
    } catch {
      return false;
    }
  }

  /** Drops a server's tools, prompts, resources and client; returns whether it was connected. */
  private dropServer(name: string): void {
    for (const entry of this.tools.filter((tool) => tool.serverName === name)) {
      this.clients = this.clients.filter((client) => client !== entry.client);
      entry.client.disconnect();
    }
    this.tools = this.tools.filter((tool) => tool.serverName !== name);
    this.prompts = this.prompts.filter((prompt) => prompt.serverName !== name);
    this.resources = this.resources.filter((resource) => resource.serverName !== name);
    this.onToolsListChanged?.();
  }

  /**
   * Forgets the saved sign-in of a remote server and disconnects it: it shows as needing a sign-in
   * until the user signs in again from /mcp.
   */
  signOut(name: string): void {
    const config = this.serverConfigs[name];
    if (!config?.url) return;
    new McpRemoteClient(name, config.url, config.headers, process.env, undefined, undefined, {
      store: this.authStore(config),
    }).signOut();
    this.dropServer(name);
    this.setStatus({
      name,
      status: "auth_required",
      connected: false,
      error: t("mcpAuth.signedOut"),
      toolCount: 0,
      tools: [],
      promptCount: 0,
      prompts: [],
      resourceCount: 0,
      resources: [],
    });
  }

  /** Disconnects a server and forgets it for this session. */
  removeServer(name: string): void {
    this.dropServer(name);
    delete this.serverConfigs[name];
    this.serverStatuses = this.serverStatuses.filter((status) => status.name !== name);
    this.configuredServerNames = this.configuredServerNames.filter((configured) => configured !== name);
    this.onStatusChanged?.();
  }

  private async connectServer(
    name: string,
    config: McpServerConfig,
    { interactive = false }: { interactive?: boolean } = {}
  ): Promise<void> {
    if (this.disposed) return;

    // Clean up stale entries from previous connection attempts
    this.clients = this.clients.filter((c) => c.isConnected());
    this.tools = this.tools.filter((t) => t.serverName !== name);
    this.prompts = this.prompts.filter((p) => p.serverName !== name);
    this.resources = this.resources.filter((r) => r.serverName !== name);

    let client: McpConnection | null = null;
    try {
      const onNotification = (method: string) => {
        if (method === "notifications/tools/list_changed") {
          this.refreshServerTools(name, client!).catch(() => {});
        }
      };
      const onDisconnect = (reason: string) => {
        if (!this.disposed && this.serverConfigs[name]) {
          this.onServerCrash(name, reason);
        }
      };
      if (config.url) {
        client = new McpRemoteClient(
          name,
          config.url,
          config.headers,
          // A project server expands ${VAR} in its headers only from its own env: no user secrets.
          // A user server can use the user's variables, never Colmena's own keys.
          config.source === "project" ? { ...config.env } : { ...childProcessEnv(process.env), ...config.env },
          onNotification,
          onDisconnect,
          {
            store: this.authStore(config),
            openAuthorizationUrl: (url) => {
              // The address is shown too, for a terminal without a browser (SSH, containers).
              this.setStatus({
                name,
                status: "reconnecting",
                connected: false,
                error: t("mcpAuth.openUrl", { url: url.toString() }),
                toolCount: 0,
                tools: [],
                promptCount: 0,
                prompts: [],
                resourceCount: 0,
                resources: [],
              });
              (this.options.openAuthorizationUrl ?? openInBrowser)(url);
            },
          }
        );
      } else if (config.command) {
        client = new McpClient(name, config.command, config.args ?? [], config.env, onNotification, onDisconnect);
      } else {
        throw new Error(`MCP server "${name}" needs a "command" or a "url".`);
      }
      if (client instanceof McpRemoteClient) await client.connect(MCP_STARTUP_TIMEOUT_MS, { interactive });
      else await client.connect(MCP_STARTUP_TIMEOUT_MS);
      if (this.disposed) {
        client.disconnect();
        return;
      }
      this.clients.push(client);

      const serverTools = await client.listTools(MCP_STARTUP_TIMEOUT_MS);
      if (this.disposed) return;
      const toolNamespacedNames: string[] = [];
      const usedToolNames = new Set(this.tools.map((tool) => tool.namespacedName));
      for (const tool of serverTools) {
        const namespacedName = buildMcpNamespacedName(name, tool.name, usedToolNames);
        usedToolNames.add(namespacedName);
        this.tools.push({
          serverName: name,
          originalName: tool.name,
          namespacedName,
          definition: tool,
          client,
        });
        toolNamespacedNames.push(namespacedName);
      }

      let serverPrompts: McpPromptDefinition[] = [];
      try {
        serverPrompts = await client.listPrompts(MCP_STARTUP_TIMEOUT_MS);
      } catch {
        // server may not support prompts
      }
      if (this.disposed) return;
      const promptNamespacedNames: string[] = [];
      for (const prompt of serverPrompts) {
        const namespacedName = `mcp__${name}__${prompt.name}`;
        this.prompts.push({
          serverName: name,
          namespacedName,
          definition: prompt,
          client,
        });
        promptNamespacedNames.push(namespacedName);
      }

      let serverResources: McpResourceDefinition[] = [];
      try {
        serverResources = await client.listResources(MCP_STARTUP_TIMEOUT_MS);
      } catch {
        // server may not support resources
      }
      if (this.disposed) return;
      const resourceNamespacedNames: string[] = [];
      for (const resource of serverResources) {
        const namespacedName = `mcp__${name}__${resource.name}`;
        this.resources.push({
          serverName: name,
          namespacedName,
          definition: resource,
          client,
        });
        resourceNamespacedNames.push(namespacedName);
      }

      this.setStatus({
        name,
        status: "ready",
        connected: true,
        ...(this.hasSavedSignIn(name) ? { canSignOut: true } : {}),
        toolCount: serverTools.length,
        tools: toolNamespacedNames,
        promptCount: serverPrompts.length,
        prompts: promptNamespacedNames,
        resourceCount: serverResources.length,
        resources: resourceNamespacedNames,
      });
    } catch (err) {
      client?.disconnect();
      const needsSignIn = err instanceof McpAuthRequiredError;
      const message = needsSignIn ? t("mcpAuth.required") : err instanceof Error ? err.message : String(err);
      this.setStatus({
        name,
        status: needsSignIn ? "auth_required" : "failed",
        connected: false,
        error: message,
        toolCount: 0,
        tools: [],
        promptCount: 0,
        prompts: [],
        resourceCount: 0,
        resources: [],
      });
    }
  }

  private onServerCrash(name: string, reason: string): void {
    if (this.disposed) return;
    this.clients = this.clients.filter((c) => c.isConnected());
    this.tools = this.tools.filter((t) => t.serverName !== name);
    this.prompts = this.prompts.filter((p) => p.serverName !== name);
    this.resources = this.resources.filter((r) => r.serverName !== name);
    this.onToolsListChanged?.();
    this.setStatus({
      name,
      status: "failed",
      connected: false,
      error: reason,
      toolCount: 0,
      tools: [],
      promptCount: 0,
      prompts: [],
      resourceCount: 0,
      resources: [],
    });
  }

  getStatus(): McpServerStatus[] {
    const result = [...this.serverStatuses];
    const knownNames = new Set(result.map((s) => s.name));
    for (const name of this.configuredServerNames) {
      if (!knownNames.has(name)) {
        result.push({
          name,
          status: "starting",
          connected: false,
          toolCount: 0,
          tools: [],
          promptCount: 0,
          prompts: [],
          resourceCount: 0,
          resources: [],
        });
      }
    }
    return result;
  }

  private getToolSchema(tool: McpToolDefinition): PreparedMcpInputSchema {
    let schema = this.toolSchemas.get(tool);
    if (!schema) {
      schema = prepareMcpInputSchema(tool.inputSchema);
      this.toolSchemas.set(tool, schema);
    }
    return schema;
  }

  /** Whether a call to this MCP tool needs the user's approval under its server's approval setting. */
  toolNeedsApproval(namespacedName: string): boolean {
    const tool = this.tools.find((entry) => entry.namespacedName === namespacedName);
    // A tool not known yet (its server still connecting, or a name the model made up) asks: the call
    // may run later, once the server is up, and its readOnlyHint cannot be checked now.
    if (!tool) return true;
    const approval = this.serverConfigs[tool.serverName]?.approval ?? "writes";
    if (approval === "never") return false;
    if (approval === "always") return true;
    return tool.definition.annotations?.readOnlyHint !== true;
  }

  getMcpToolDefinitions(): ToolDefinition[] {
    return this.tools.map((t) => ({
      type: "function" as const,
      function: {
        name: t.namespacedName,
        description: this.buildMcpToolDescription(t),
        parameters: this.getToolSchema(t.definition).parameters,
      },
    }));
  }

  isMcpTool(name: string): boolean {
    return name.startsWith("mcp__");
  }

  async executeMcpTool(
    name: string,
    args: Record<string, unknown>,
    timeoutMs = MCP_CALL_TOOL_TIMEOUT_MS,
    signal?: AbortSignal
  ): Promise<{ ok: boolean; name: string; output?: string; error?: string }> {
    signal?.throwIfAborted();
    const tool = this.tools.find((t) => t.namespacedName === name);
    if (!tool) {
      return { ok: false, name, error: `Unknown MCP tool: ${name}` };
    }

    try {
      const validationError = this.getToolSchema(tool.definition).validateArguments?.(args);
      if (validationError) return { ok: false, name, error: validationError };
      const result = await tool.client.callTool(tool.originalName, args, timeoutMs, signal);
      signal?.throwIfAborted();
      const text = result.content
        .filter((c) => c.type === "text" && c.text)
        .map((c) => c.text)
        .join("\n");
      return {
        ok: !result.isError,
        name,
        output: text || JSON.stringify(result.content),
      };
    } catch (err) {
      signal?.throwIfAborted();
      return {
        ok: false,
        name,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async getMcpPrompt(
    name: string,
    args: Record<string, unknown>
  ): Promise<{ ok: boolean; name: string; output?: string; error?: string }> {
    const prompt = this.prompts.find((p) => p.namespacedName === name);
    if (!prompt) {
      return { ok: false, name, error: `Unknown MCP prompt: ${name}` };
    }

    try {
      const result = await prompt.client.getPrompt(prompt.definition.name, args);
      const text = result.messages
        .filter((m) => m.content.type === "text" && m.content.text)
        .map((m) => `[${m.role}] ${m.content.text}`)
        .join("\n");
      return {
        ok: true,
        name,
        output: text || JSON.stringify(result),
      };
    } catch (err) {
      return {
        ok: false,
        name,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async readMcpResource(
    name: string,
    uri: string
  ): Promise<{ ok: boolean; name: string; output?: string; error?: string }> {
    const resource = this.resources.find((r) => r.namespacedName === name);
    if (!resource) {
      return { ok: false, name, error: `Unknown MCP resource: ${name}` };
    }

    try {
      const result = await resource.client.readResource(uri);
      const text = result.contents
        .filter((c) => c.text)
        .map((c) => c.text)
        .join("\n");
      return {
        ok: true,
        name,
        output: text || JSON.stringify(result.contents),
      };
    } catch (err) {
      return {
        ok: false,
        name,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  disconnect(): void {
    this.disposed = true;
    for (const client of this.clients) {
      client.disconnect();
    }
    this.clients = [];
    this.tools = [];
    this.prompts = [];
    this.resources = [];
    this.serverStatuses = [];
    this.configuredServerNames = [];
    this.serverConfigs = {};
    this.initialized = false;
  }

  private async refreshServerTools(serverName: string, client: McpConnection): Promise<void> {
    const serverTools = await client.listTools(MCP_STARTUP_TIMEOUT_MS);
    this.tools = this.tools.filter((t) => t.serverName !== serverName);
    const toolNamespacedNames: string[] = [];
    const usedToolNames = new Set(this.tools.map((tool) => tool.namespacedName));
    for (const tool of serverTools) {
      const namespacedName = buildMcpNamespacedName(serverName, tool.name, usedToolNames);
      usedToolNames.add(namespacedName);
      this.tools.push({
        serverName,
        originalName: tool.name,
        namespacedName,
        definition: tool,
        client,
      });
      toolNamespacedNames.push(namespacedName);
    }
    const existing = this.serverStatuses.find((s) => s.name === serverName);
    if (existing) {
      existing.toolCount = serverTools.length;
      existing.tools = toolNamespacedNames;
    }
    this.onToolsListChanged?.();
  }

  setOnToolsListChanged(handler: () => void): void {
    this.onToolsListChanged = handler;
  }

  setOnStatusChanged(handler: () => void): void {
    this.onStatusChanged = handler;
  }

  private setStatus(status: McpServerStatus): void {
    if (this.disposed) return;
    const index = this.serverStatuses.findIndex((s) => s.name === status.name);
    if (index === -1) {
      this.serverStatuses.push(status);
    } else {
      this.serverStatuses[index] = status;
    }
    this.onStatusChanged?.();
  }

  private buildMcpToolDescription(tool: McpToolEntry): string {
    const description = tool.definition.description?.trim();
    const source = `${tool.serverName}: ${tool.originalName}`;
    if (!description) {
      return source;
    }
    if (tool.namespacedName === buildRawMcpNamespacedName(tool.serverName, tool.originalName)) {
      return description;
    }
    return `${description}\nMCP source: ${source}`;
  }
}

function buildRawMcpNamespacedName(serverName: string, toolName: string): string {
  return `mcp__${serverName}__${toolName}`;
}

function sanitizeApiToolNamePart(value: string): string {
  const sanitized = value.replace(/[^a-zA-Z0-9_-]/g, "_");
  return sanitized || "unnamed";
}

function fitApiToolName(name: string, rawName: string): string {
  if (API_TOOL_NAME_PATTERN.test(name) && name.length <= API_TOOL_NAME_MAX_LENGTH) {
    return name;
  }
  return fitApiToolNameWithSuffix(name, `_${hashToolName(rawName)}`);
}

function fitApiToolNameWithSuffix(name: string, suffix: string): string {
  const maxPrefixLength = API_TOOL_NAME_MAX_LENGTH - suffix.length;
  const prefix = name.slice(0, Math.max(1, maxPrefixLength));
  return `${prefix}${suffix}`;
}

function hashToolName(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 8);
}
