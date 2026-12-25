/**
 * Client for remote MCP servers over Streamable HTTP, built on the official MCP TypeScript client.
 * It exposes the same methods as the stdio McpClient, so the manager treats both alike. Requests go
 * through Colmena's network dispatcher, which honors HTTPS_PROXY and NO_PROXY.
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { fetch as undiciFetch } from "undici";
import { createDispatcher } from "../common/network-dispatcher";
import type {
  McpNotificationHandler,
  McpPromptDefinition,
  McpResourceDefinition,
  McpToolDefinition,
} from "./mcp-client";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/**
 * The server address as a URL. HTTPS is required, except for a server on this computer, so a token
 * never travels unencrypted. Credentials inside the URL are refused: they belong in headers.
 */
export function parseRemoteMcpUrl(serverName: string, value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`MCP server "${serverName}": "${value}" is not a valid URL.`);
  }
  if (url.username || url.password)
    throw new Error(`MCP server "${serverName}": put credentials in "headers", not in the URL.`);
  if (url.protocol === "https:") return url;
  if (url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname)) return url;
  throw new Error(`MCP server "${serverName}": use an https:// URL (http:// is only allowed for localhost).`);
}

/**
 * Header values with `${NAME}` replaced from `env`, so a token can live in an environment variable
 * instead of the settings file. A missing variable is an error rather than an empty header.
 */
export function expandHeaders(
  serverName: string,
  headers: Record<string, string> | undefined,
  env: Record<string, string | undefined>
): Record<string, string> {
  const expanded: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    expanded[name] = value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_match, variable: string) => {
      const replacement = env[variable];
      if (replacement === undefined || replacement === "")
        throw new Error(`MCP server "${serverName}": header "${name}" uses \${${variable}}, which is not set.`);
      return replacement;
    });
  }
  return expanded;
}

type Page<K extends string, T> = { [key in K]?: T[] } & { nextCursor?: string };

export class McpRemoteClient {
  private client: Client | null = null;
  private connected = false;
  private intentionallyDisconnected = false;
  private dispatcher: ReturnType<typeof createDispatcher> | null = null;

  constructor(
    private readonly serverName: string,
    private readonly url: string,
    private readonly headers: Record<string, string> | undefined,
    private readonly env: Record<string, string | undefined> = process.env,
    private readonly onNotification?: McpNotificationHandler,
    private readonly onDisconnect?: (reason: string) => void
  ) {}

  async connect(timeoutMs: number): Promise<void> {
    const url = parseRemoteMcpUrl(this.serverName, this.url);
    const headers = expandHeaders(this.serverName, this.headers, this.env);
    this.intentionallyDisconnected = false;
    const dispatcher = createDispatcher();
    this.dispatcher = dispatcher;
    const transport = new StreamableHTTPClientTransport(url, {
      requestInit: { headers },
      // A redirect to another host could carry the headers elsewhere; only same-origin ones are followed.
      redirectPolicy: "same-origin",
      fetch: ((input: string | URL | Request, init?: RequestInit) =>
        undiciFetch(input instanceof Request ? input.url : input, {
          ...(init as object),
          dispatcher,
        } as Parameters<typeof undiciFetch>[1])) as unknown as typeof fetch,
    });
    const client = new Client({ name: "colmena", version: "1.0.0" });
    client.setNotificationHandler("notifications/tools/list_changed", () => {
      this.onNotification?.("notifications/tools/list_changed");
    });
    client.onclose = () => {
      const wasConnected = this.connected;
      this.connected = false;
      if (wasConnected && !this.intentionallyDisconnected)
        this.onDisconnect?.(`MCP server "${this.serverName}" closed the connection`);
    };
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        client.connect(transport),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error(`MCP server "${this.serverName}" did not answer within ${timeoutMs} ms.`)),
            timeoutMs
          );
        }),
      ]);
    } catch (error) {
      await client.close().catch(() => {});
      await dispatcher.destroy().catch(() => {});
      this.dispatcher = null;
      throw new Error(
        `Failed to connect to MCP server "${this.serverName}" (${url.origin}): ${error instanceof Error ? error.message : String(error)}`
      );
    } finally {
      clearTimeout(timer);
    }
    this.client = client;
    this.connected = true;
  }

  private requireClient(): Client {
    if (!this.client || !this.connected) throw new Error(`MCP server "${this.serverName}" is not connected`);
    return this.client;
  }

  /** Collects every page of a list request, with the same 100-page limit as the stdio client. */
  private async collect<K extends string, T>(
    kind: string,
    key: K,
    request: (cursor: string | undefined) => Promise<Page<K, T>>
  ): Promise<T[]> {
    const items: T[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 100; page++) {
      const result = await request(cursor);
      items.push(...((result[key] as T[] | undefined) ?? []));
      cursor = typeof result.nextCursor === "string" && result.nextCursor ? result.nextCursor : undefined;
      if (!cursor) return items;
    }
    throw new Error(`MCP server "${this.serverName}" returned too many ${kind} pages`);
  }

  async listTools(timeoutMs: number): Promise<McpToolDefinition[]> {
    const client = this.requireClient();
    return this.collect("tools/list", "tools", (cursor) =>
      client.listTools(cursor ? { cursor } : undefined, { timeout: timeoutMs })
    ) as Promise<McpToolDefinition[]>;
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    timeoutMs = 60_000,
    signal?: AbortSignal
  ): Promise<{ content: Array<{ type: string; text?: string }>; isError?: boolean }> {
    const result = await this.requireClient().callTool({ name, arguments: args }, { timeout: timeoutMs, signal });
    return result as { content: Array<{ type: string; text?: string }>; isError?: boolean };
  }

  async listPrompts(timeoutMs: number): Promise<McpPromptDefinition[]> {
    const client = this.requireClient();
    return this.collect("prompts/list", "prompts", (cursor) =>
      client.listPrompts(cursor ? { cursor } : undefined, { timeout: timeoutMs })
    ) as Promise<McpPromptDefinition[]>;
  }

  async getPrompt(name: string, args: Record<string, unknown>, timeoutMs = 30_000) {
    const result = await this.requireClient().getPrompt(
      { name, arguments: Object.fromEntries(Object.entries(args).map(([key, value]) => [key, String(value)])) },
      { timeout: timeoutMs }
    );
    return result as {
      description?: string;
      messages: Array<{ role: "user" | "assistant"; content: { type: string; text?: string } }>;
    };
  }

  async listResources(timeoutMs: number): Promise<McpResourceDefinition[]> {
    const client = this.requireClient();
    return this.collect("resources/list", "resources", (cursor) =>
      client.listResources(cursor ? { cursor } : undefined, { timeout: timeoutMs })
    ) as Promise<McpResourceDefinition[]>;
  }

  async readResource(uri: string, timeoutMs = 30_000) {
    const result = await this.requireClient().readResource({ uri }, { timeout: timeoutMs });
    return result as { contents: Array<{ uri: string; mimeType?: string; text?: string; blob?: string }> };
  }

  disconnect(): void {
    this.intentionallyDisconnected = true;
    this.connected = false;
    const client = this.client;
    const dispatcher = this.dispatcher;
    this.client = null;
    this.dispatcher = null;
    void client?.close().catch(() => {});
    void dispatcher?.destroy().catch(() => {});
  }

  isConnected(): boolean {
    return this.connected;
  }
}
