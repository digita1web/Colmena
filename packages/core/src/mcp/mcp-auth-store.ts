/**
 * Where the sign-in data of remote MCP servers lives: tokens, the registered client and the PKCE
 * verifier of a sign-in in progress. On Linux with libsecret's `secret-tool` it goes to the system
 * keyring; otherwise to a file under ~/.colmena/mcp-auth that only the user can read (0600 inside a
 * 0700 folder), the same approach as gh and mcp-remote. Secrets are never passed as command-line
 * arguments, where other processes could see them.
 */
import { spawnSync } from "child_process";
import { createHash } from "crypto";
import * as fs from "fs";
import * as path from "path";
import { getUserConfigDir } from "../common/paths";

export type McpAuthRecord = Record<string, unknown>;

export interface McpAuthStore {
  /** Where the data lives, for messages and the doctor report. */
  readonly kind: "keyring" | "file";
  read(key: string): McpAuthRecord | undefined;
  write(key: string, record: McpAuthRecord): void;
  remove(key: string): void;
}

/** A stable key for one remote server: its address, without the query or fragment. */
export function mcpAuthKey(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.search = "";
  url.hash = "";
  return createHash("sha256").update(url.href).digest("hex").slice(0, 32);
}

export class FileMcpAuthStore implements McpAuthStore {
  readonly kind = "file" as const;
  constructor(private readonly dir: string) {}

  private file(key: string): string {
    if (!/^[a-f0-9]{8,64}$/.test(key)) throw new Error("Invalid MCP auth key");
    return path.join(this.dir, `${key}.json`);
  }

  read(key: string): McpAuthRecord | undefined {
    try {
      const value: unknown = JSON.parse(fs.readFileSync(this.file(key), "utf8"));
      return value && typeof value === "object" && !Array.isArray(value) ? (value as McpAuthRecord) : undefined;
    } catch {
      return undefined;
    }
  }

  write(key: string, record: McpAuthRecord): void {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(this.dir, 0o700);
    const target = this.file(key);
    const temporary = `${target}.${process.pid}.tmp`;
    // Written with 0600 from the start and renamed, so the file is never readable by others.
    fs.writeFileSync(temporary, JSON.stringify(record), { mode: 0o600 });
    fs.chmodSync(temporary, 0o600);
    fs.renameSync(temporary, target);
  }

  remove(key: string): void {
    fs.rmSync(this.file(key), { force: true });
  }
}

/** libsecret through `secret-tool`; the secret goes through stdin, never through argv. */
export class SecretToolMcpAuthStore implements McpAuthStore {
  readonly kind = "keyring" as const;
  private attributes(key: string): string[] {
    return ["service", "colmena-mcp", "account", key];
  }

  read(key: string): McpAuthRecord | undefined {
    const result = spawnSync("secret-tool", ["lookup", ...this.attributes(key)], { encoding: "utf8", timeout: 10_000 });
    if (result.status !== 0 || !result.stdout) return undefined;
    try {
      const value: unknown = JSON.parse(result.stdout);
      return value && typeof value === "object" && !Array.isArray(value) ? (value as McpAuthRecord) : undefined;
    } catch {
      return undefined;
    }
  }

  write(key: string, record: McpAuthRecord): void {
    const result = spawnSync("secret-tool", ["store", "--label", `Colmena MCP ${key}`, ...this.attributes(key)], {
      input: JSON.stringify(record),
      encoding: "utf8",
      timeout: 10_000,
    });
    if (result.status !== 0) throw new Error("Could not save the MCP sign-in to the system keyring.");
  }

  remove(key: string): void {
    spawnSync("secret-tool", ["clear", ...this.attributes(key)], { timeout: 10_000 });
  }
}

function hasSecretTool(): boolean {
  if (process.platform !== "linux") return false;
  const probe = spawnSync("secret-tool", ["--version"], { timeout: 5_000 });
  return !probe.error && probe.status === 0;
}

let defaultStore: McpAuthStore | undefined;

/** The keyring when `secret-tool` works on Linux, otherwise the private file store. */
export function getDefaultMcpAuthStore(): McpAuthStore {
  defaultStore ??= hasSecretTool()
    ? new SecretToolMcpAuthStore()
    : new FileMcpAuthStore(path.join(getUserConfigDir(), "mcp-auth"));
  return defaultStore;
}
