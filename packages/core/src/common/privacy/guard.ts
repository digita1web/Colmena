/**
 * Privacy mode: what leaves the computer for the model carries no personal data. Before each request
 * the user's identity (user name, home folder, computer name, real name, Git name and email), the
 * terms the user listed and the private values the rules find (emails, phone numbers, cards, keys,
 * IP addresses…) are swapped for placeholders; the home folder becomes a generic one, so paths stay
 * paths. The reply, streamed text and tool calls alike, comes back with the real values before
 * anything is shown or run. Placeholders are keyed hashes: the same value gives the same one on
 * every request, so the provider's prompt cache keeps working.
 *
 * The design follows Lumo Code's privacy guard; the rules and the masking come from redact (MIT, see
 * mask.ts and NOTICE). docs/investigacion/modo-privado.md has the research.
 */
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { spawnSync } from "child_process";
import { createMasker, restore as restoreTokens, type Known, type Originals } from "./mask";

export type PrivacySettings = { enabled: boolean; terms: string[] };

/** The identity the guard hides without being told. */
export type Identity = { home: string; terms: string[] };

/** Names too common to mask without breaking ordinary text and code. */
const COMMON = new Set([
  "root",
  "user",
  "admin",
  "administrator",
  "ubuntu",
  "debian",
  "pi",
  "test",
  "dev",
  "home",
  "localhost",
  "runner",
  "node",
  "app",
]);

/** Git's own user.name and user.email, read without running anything of the project. */
function gitIdentity(): string[] {
  const read = (key: string) => {
    try {
      const result = spawnSync("git", ["config", "--global", "--get", key], {
        cwd: os.homedir(),
        encoding: "utf8",
        timeout: 3000,
        env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" },
      });
      return result.status === 0 ? result.stdout.trim() : "";
    } catch {
      return "";
    }
  };
  return [read("user.name"), read("user.email")];
}

/** The full name in the account's GECOS field (Linux), such as "Ana María Pérez". */
function accountName(username: string): string {
  if (process.platform !== "linux") return "";
  try {
    const line = fs
      .readFileSync("/etc/passwd", "utf8")
      .split("\n")
      .find((entry) => entry.startsWith(`${username}:`));
    return line?.split(":")[4]?.split(",")[0]?.trim() ?? "";
  } catch {
    return "";
  }
}

export function detectIdentity(): Identity {
  let username = "";
  try {
    username = os.userInfo().username;
  } catch {
    username = process.env.USER ?? process.env.USERNAME ?? "";
  }
  const terms = [username, os.hostname(), accountName(username), ...gitIdentity()]
    .map((term) => term.trim())
    .filter((term) => term.length >= 2 && !COMMON.has(term.toLowerCase()));
  return { home: os.homedir(), terms: [...new Set(terms)] };
}

/** A home folder that gives nothing away, shaped like one on this system. */
export function genericHome(platform: NodeJS.Platform = process.platform): string {
  if (platform === "win32") return "C:\\Users\\usuario";
  if (platform === "darwin") return "/Users/usuario";
  return "/home/usuario";
}

/** The guard's key: random, made once, readable only by the user. */
export function loadPrivacyKey(dir: string): string {
  const file = path.join(dir, "privacy-key");
  try {
    const existing = fs.readFileSync(file, "utf8").trim();
    if (/^[0-9a-f]{64}$/.test(existing)) return existing;
  } catch {
    // Made below.
  }
  const key = crypto.randomBytes(32).toString("hex");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, `${key}\n`, { encoding: "utf8", mode: 0o600 });
  return key;
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
const isObject = (value: unknown): value is Record<string, Json> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Most values to remember for putting back; past it the oldest go, as redact keeps its own bounded. */
const MAX_ORIGINALS = 20_000;

export type PrivacyGuard = {
  /** A copy of a Chat Completions request with every personal value masked. Throws rather than leak. */
  maskRequest(body: Record<string, unknown>): Record<string, unknown>;
  /** Puts the real values back into text from the model; `quoted` when it is raw JSON (tool arguments). */
  restore(text: string, quoted?: boolean): string;
  /** Puts the real values back into streamed text, holding a placeholder cut in two until it is whole. */
  createRestorer(quoted: boolean): { push(piece: string): string; flush(): string };
};

export function createPrivacyGuard(options: {
  key: string;
  identity: Identity;
  terms?: string[];
  platform?: NodeJS.Platform;
}): PrivacyGuard {
  const home = options.identity.home;
  const fake = genericHome(options.platform);
  const swapHome = home && home !== fake && home.length > 1;
  const deny = [...new Set([...options.identity.terms, ...(options.terms ?? [])].filter((term) => term.trim()))];
  const known: Known = new Set();
  const originals: Originals = new Map();
  const remember = (found: Originals) => {
    for (const [token, value] of found) {
      originals.delete(token);
      originals.set(token, value);
    }
    while (originals.size > MAX_ORIGINALS) originals.delete(originals.keys().next().value!);
  };
  // In raw JSON a Windows path has its backslashes doubled.
  const jsonHome = JSON.stringify(home).slice(1, -1);
  const jsonFake = JSON.stringify(fake).slice(1, -1);
  const hideHome = (text: string) => (swapHome ? text.split(home).join(fake).split(jsonHome).join(jsonFake) : text);
  const showHome = (text: string, quoted: boolean) =>
    swapHome ? (quoted ? text.split(jsonFake).join(jsonHome) : text.split(fake).join(home)) : text;

  /** Every free text of the request: message contents, reasoning, and the values inside tool arguments. */
  const texts = (body: Record<string, unknown>, change: (text: string) => string): Record<string, unknown> => {
    const walk = (node: Json): Json => {
      if (typeof node === "string") return change(node);
      if (Array.isArray(node)) return node.map(walk);
      if (isObject(node)) return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, walk(value)]));
      return node;
    };
    const arguments_ = (raw: string) => {
      try {
        return JSON.stringify(walk(JSON.parse(raw) as Json));
      } catch {
        return change(raw);
      }
    };
    const messages = Array.isArray(body.messages) ? (body.messages as Json[]) : [];
    // Tool descriptions can name people too (a custom agent's description); names and schemas stay.
    const describe = (node: Json, key?: string): Json => {
      if (typeof node === "string") return key === "description" ? change(node) : node;
      if (Array.isArray(node)) return node.map((item) => describe(item));
      if (isObject(node)) return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, describe(v, k)]));
      return node;
    };
    return {
      ...body,
      ...(Array.isArray(body.tools) ? { tools: describe(body.tools as Json) } : {}),
      messages: messages.map((message) => {
        if (!isObject(message)) return message;
        const next: Record<string, Json> = { ...message };
        if (typeof message.content === "string") next.content = change(message.content);
        else if (Array.isArray(message.content))
          next.content = message.content.flatMap((part): Json[] => {
            if (!isObject(part)) return [part];
            if (part.type === "text" && typeof part.text === "string") return [{ ...part, text: change(part.text) }];
            // A picture cannot be masked: it stays on the computer.
            if (part.type === "image_url") return [{ type: "text", text: change("[image left out by privacy mode]") }];
            return [part];
          });
        if (typeof message.reasoning_content === "string") next.reasoning_content = change(message.reasoning_content);
        if (Array.isArray(message.tool_calls))
          next.tool_calls = message.tool_calls.map((call) =>
            isObject(call) && isObject(call.function) && typeof call.function.arguments === "string"
              ? { ...call, function: { ...call.function, arguments: arguments_(call.function.arguments) } }
              : call
          );
        return next;
      }),
    };
  };

  return {
    maskRequest(body) {
      const homeless = texts(body, hideHome);
      const masker = createMasker({ deny, allow: [] }, options.key, known);
      texts(homeless, (text) => {
        masker.collect(text);
        return text;
      });
      const { originals: found, mask } = masker.finish();
      remember(found);
      return texts(homeless, mask);
    },
    restore(text, quoted = false) {
      return showHome(restoreTokens(text, originals, quoted), quoted);
    },
    createRestorer(quoted) {
      let held = "";
      const fakeForm = quoted ? jsonFake : fake;
      return {
        push(piece) {
          const text = held + piece;
          // A placeholder, or the generic home folder, cut at the end of this piece waits for the next.
          const token = /<(?:[A-Z][A-Z_]{0,20}[0-9a-f]{0,10})?$/.exec(text)?.[0] ?? "";
          let pathHold = "";
          if (swapHome)
            for (let length = Math.min(fakeForm.length - 1, text.length); length > 0; length -= 1)
              if (fakeForm.startsWith(text.slice(text.length - length))) {
                pathHold = text.slice(text.length - length);
                break;
              }
          held = token.length >= pathHold.length ? token : pathHold;
          return showHome(restoreTokens(text.slice(0, text.length - held.length), originals, quoted), quoted);
        },
        flush() {
          const rest = held;
          held = "";
          return showHome(restoreTokens(rest, originals, quoted), quoted);
        },
      };
    },
  };
}
