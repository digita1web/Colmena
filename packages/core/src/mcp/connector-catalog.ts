/**
 * Connectors offered by /conectores: a short list of official MCP servers, each checked against the
 * official MCP Registry and its own server (December 2026), plus a search of the registry for
 * anything else. Registry results are not verified by Colmena and are labeled that way.
 */
import { fetch as undiciFetch } from "undici";
import { createDispatcher } from "../common/network-dispatcher";
import { getUserSettingsPath, readEditableSettings, type McpServerConfig } from "../settings";
import * as fs from "fs";
import * as path from "path";

export type ConnectorAuth =
  /** No account needed. */
  | { kind: "none" }
  /** Browser sign-in (OAuth with dynamic client registration), started from /mcp. */
  | { kind: "oauth" }
  /** A token the user creates; it goes in an environment variable, never in the settings file. */
  | { kind: "token"; env: string; createUrl: string };

export type Connector = {
  /** Key in mcpServers, also the tool prefix (mcp__<id>__...). */
  id: string;
  name: string;
  category: "code" | "cloud" | "data" | "work" | "docs" | "browser" | "payments";
  /** Name in the official MCP Registry, which backs the address below; absent for an official server the registry does not list. */
  registryName?: string;
  config: McpServerConfig;
  auth: ConnectorAuth;
  docsUrl: string;
};

const bearer = (env: string) => ({ Authorization: `Bearer \${${env}}` });

export const CONNECTORS: readonly Connector[] = [
  {
    id: "github",
    name: "GitHub",
    category: "code",
    registryName: "io.github.github/github-mcp-server",
    config: { url: "https://api.githubcopilot.com/mcp/", headers: bearer("GITHUB_TOKEN") },
    // GitHub's authorization server does not offer dynamic client registration: a token is needed.
    auth: { kind: "token", env: "GITHUB_TOKEN", createUrl: "https://github.com/settings/personal-access-tokens/new" },
    docsUrl: "https://github.com/github/github-mcp-server",
  },
  {
    id: "gitlab",
    name: "GitLab",
    category: "code",
    registryName: "com.gitlab/mcp",
    config: { url: "https://gitlab.com/api/v4/mcp" },
    auth: { kind: "oauth" },
    docsUrl: "https://docs.gitlab.com/user/gitlab_duo/model_context_protocol/mcp_server/",
  },
  {
    id: "supabase",
    name: "Supabase",
    category: "data",
    registryName: "com.supabase/mcp",
    config: { url: "https://mcp.supabase.com/mcp" },
    auth: { kind: "oauth" },
    docsUrl: "https://supabase.com/docs/guides/getting-started/mcp",
  },
  {
    id: "cloudflare-docs",
    name: "Cloudflare Docs",
    category: "docs",
    registryName: "com.cloudflare.mcp/mcp",
    config: { url: "https://docs.mcp.cloudflare.com/mcp" },
    auth: { kind: "none" },
    docsUrl: "https://github.com/cloudflare/mcp-server-cloudflare",
  },
  {
    id: "cloudflare-workers",
    name: "Cloudflare Workers",
    category: "cloud",
    registryName: "com.cloudflare.mcp/mcp",
    config: { url: "https://bindings.mcp.cloudflare.com/mcp" },
    auth: { kind: "oauth" },
    docsUrl: "https://github.com/cloudflare/mcp-server-cloudflare",
  },
  {
    id: "cloudflare-observability",
    name: "Cloudflare Observability",
    category: "cloud",
    registryName: "com.cloudflare.mcp/mcp",
    config: { url: "https://observability.mcp.cloudflare.com/mcp" },
    auth: { kind: "oauth" },
    docsUrl: "https://github.com/cloudflare/mcp-server-cloudflare",
  },
  {
    id: "vercel",
    name: "Vercel",
    category: "cloud",
    registryName: "com.vercel/vercel-mcp",
    config: { url: "https://mcp.vercel.com" },
    auth: { kind: "oauth" },
    docsUrl: "https://vercel.com/docs/mcp/vercel-mcp",
  },
  {
    id: "sentry",
    name: "Sentry",
    category: "cloud",
    registryName: "io.github.getsentry/sentry-mcp",
    config: { url: "https://mcp.sentry.dev/mcp" },
    auth: { kind: "oauth" },
    docsUrl: "https://docs.sentry.io/product/sentry-mcp/",
  },
  {
    id: "linear",
    name: "Linear",
    category: "work",
    registryName: "app.linear/linear",
    config: { url: "https://mcp.linear.app/mcp" },
    auth: { kind: "oauth" },
    docsUrl: "https://linear.app/docs/mcp",
  },
  {
    id: "notion",
    name: "Notion",
    category: "work",
    registryName: "com.notion/mcp",
    config: { url: "https://mcp.notion.com/mcp" },
    auth: { kind: "oauth" },
    docsUrl: "https://developers.notion.com/docs/mcp",
  },
  {
    id: "stripe",
    name: "Stripe",
    category: "payments",
    registryName: "com.stripe/mcp",
    config: { url: "https://mcp.stripe.com", headers: bearer("STRIPE_SECRET_KEY") },
    // Stripe's authorization server does not offer dynamic client registration: a restricted key is needed.
    auth: { kind: "token", env: "STRIPE_SECRET_KEY", createUrl: "https://dashboard.stripe.com/apikeys" },
    docsUrl: "https://docs.stripe.com/mcp",
  },
  {
    id: "context7",
    name: "Context7",
    category: "docs",
    registryName: "io.github.upstash/context7",
    config: { url: "https://mcp.context7.com/mcp" },
    auth: { kind: "none" },
    docsUrl: "https://github.com/upstash/context7",
  },
  {
    id: "deepwiki",
    name: "DeepWiki",
    category: "docs",
    // Not in the MCP Registry; the address comes from the official Devin documentation. Its three
    // tools only read public wikis but do not declare it, so they would otherwise ask every time.
    config: { url: "https://mcp.deepwiki.com/mcp", approval: "never" },
    auth: { kind: "none" },
    docsUrl: "https://docs.devin.ai/work-with-devin/deepwiki-mcp",
  },
  {
    id: "huggingface",
    name: "Hugging Face",
    category: "data",
    registryName: "co.huggingface/hf-mcp-server",
    config: { url: "https://huggingface.co/mcp" },
    auth: { kind: "none" },
    docsUrl: "https://huggingface.co/settings/mcp",
  },
  {
    id: "playwright",
    name: "Playwright",
    category: "browser",
    registryName: "io.github.microsoft/playwright-mcp",
    config: { command: "npx", args: ["-y", "@playwright/mcp@latest"] },
    auth: { kind: "none" },
    docsUrl: "https://github.com/microsoft/playwright-mcp",
  },
];

/**
 * Adds a connector to the user's settings, never the project's: a connector belongs to a person's
 * accounts, and project settings may be committed. An existing entry with the same name is replaced.
 */
export function addConnectorToUserSettings(
  id: string,
  config: McpServerConfig,
  settingsPath: string = getUserSettingsPath()
): void {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error(`Invalid connector name: ${id}`);
  const settings = readEditableSettings(settingsPath);
  settings.mcpServers = { ...(settings.mcpServers ?? {}), [id]: config };
  fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
  const mode = fs.existsSync(settingsPath) ? fs.statSync(settingsPath).mode & 0o777 : 0o600;
  fs.writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`, { encoding: "utf8", mode });
}

/**
 * Removes a server from the user's settings. Returns false when it is not there (for example, when
 * it comes from the project's settings, which Colmena does not edit for this).
 */
export function removeConnectorFromUserSettings(id: string, settingsPath: string = getUserSettingsPath()): boolean {
  const settings = readEditableSettings(settingsPath);
  if (!settings.mcpServers || !(id in settings.mcpServers)) return false;
  const servers = { ...settings.mcpServers };
  delete servers[id];
  settings.mcpServers = servers;
  const mode = fs.statSync(settingsPath).mode & 0o777;
  fs.writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`, { encoding: "utf8", mode });
  return true;
}

export type RegistryConnector = {
  registryName: string;
  title: string;
  description: string;
  url: string;
  repository?: string;
};

const REGISTRY = "https://registry.modelcontextprotocol.io/v0.1/servers";

/**
 * Searches the official MCP Registry for remote servers (Streamable HTTP). Each server appears once,
 * with its latest version. The registry is public and unmoderated: these results are not verified.
 */
export async function searchMcpRegistry(
  query: string,
  options: { limit?: number; fetchImpl?: typeof undiciFetch } = {}
): Promise<RegistryConnector[]> {
  const term = query.trim();
  if (!term) return [];
  const url = new URL(REGISTRY);
  url.searchParams.set("search", term);
  url.searchParams.set("limit", "100");
  const dispatcher = createDispatcher();
  try {
    const response = await (options.fetchImpl ?? undiciFetch)(url, {
      dispatcher,
      signal: AbortSignal.timeout(15_000),
    } as Parameters<typeof undiciFetch>[1]);
    if (!response.ok) throw new Error(`The MCP Registry answered HTTP ${response.status}.`);
    const data = (await response.json()) as {
      servers?: Array<{ server?: Record<string, unknown> } & Record<string, unknown>>;
    };
    const results = new Map<string, RegistryConnector>();
    for (const item of data.servers ?? []) {
      const server = (item.server ?? item) as {
        name?: unknown;
        title?: unknown;
        description?: unknown;
        remotes?: Array<{ type?: unknown; url?: unknown }>;
        repository?: { url?: unknown };
      };
      const meta = (item as { _meta?: Record<string, { isLatest?: boolean }> })._meta;
      const isLatest = meta?.["io.modelcontextprotocol.registry/official"]?.isLatest;
      if (typeof server.name !== "string" || isLatest === false) continue;
      const remote = (server.remotes ?? []).find(
        (entry) =>
          entry.type === "streamable-http" &&
          typeof entry.url === "string" &&
          /^https:\/\//.test(entry.url) &&
          !entry.url.includes("{")
      );
      if (!remote || results.has(server.name)) continue;
      results.set(server.name, {
        registryName: server.name,
        title: typeof server.title === "string" && server.title ? server.title : server.name,
        description: typeof server.description === "string" ? server.description.slice(0, 200) : "",
        url: remote.url as string,
        repository: typeof server.repository?.url === "string" ? server.repository.url : undefined,
      });
    }
    return [...results.values()].slice(0, options.limit ?? 20);
  } finally {
    await dispatcher.destroy().catch(() => {});
  }
}

/** A settings key for a registry result: its name, reduced to the characters a key allows. */
export function connectorIdFromRegistryName(registryName: string): string {
  const last = registryName.split("/").pop() ?? registryName;
  const id = last
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return id || "mcp";
}

/**
 * When a server in the user's settings asks before its tools run (see McpServerConfig.approval).
 * Returns false when the server is not in the user's settings.
 */
export function setUserMcpServerApproval(
  id: string,
  approval: "writes" | "always" | "never",
  settingsPath: string = getUserSettingsPath()
): boolean {
  if (!["writes", "always", "never"].includes(approval)) throw new Error(`Invalid approval: ${approval}`);
  const settings = readEditableSettings(settingsPath);
  const server = settings.mcpServers?.[id];
  if (!server) return false;
  const next = { ...server };
  // "writes" is the default: left out of the file.
  if (approval === "writes") delete next.approval;
  else next.approval = approval;
  settings.mcpServers = { ...settings.mcpServers, [id]: next };
  const mode = fs.statSync(settingsPath).mode & 0o777;
  fs.writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`, { encoding: "utf8", mode });
  return true;
}
