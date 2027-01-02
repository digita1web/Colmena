/**
 * Puts the privacy guard between Colmena and the model client: every Chat Completions request is
 * masked on the way out, and every reply, whole or streamed, is restored on the way back. Wrapping
 * the client itself covers each caller (the agent, subagents, compaction, titles, edit repairs) and
 * any added later.
 */
import type OpenAI from "openai";
import type { PrivacyGuard } from "./guard";

const WRAPPED = Symbol.for("colmena.privacyWrapped");

/**
 * Headers the OpenAI library adds on its own to every request: the system, the processor and the
 * Node version. They name no one, but help tell one computer from another; null removes each.
 */
const HIDDEN_HEADERS = {
  "X-Stainless-OS": null,
  "X-Stainless-Arch": null,
  "X-Stainless-Runtime": null,
  "X-Stainless-Runtime-Version": null,
  "X-Stainless-Package-Version": null,
  "X-Stainless-Lang": null,
};

function withoutSystemHeaders(options: unknown): Obj {
  const base = isObject(options) ? options : {};
  const headers = isObject(base.headers) ? base.headers : {};
  return { ...base, headers: { ...headers, ...HIDDEN_HEADERS } };
}

type Obj = Record<string, unknown>;
const isObject = (value: unknown): value is Obj => typeof value === "object" && value !== null;

/** Raised instead of sending when the request could not be masked. */
export class PrivacyMaskError extends Error {
  constructor(cause: unknown) {
    super("Privacy mode could not mask the request, so nothing was sent.");
    this.name = "PrivacyMaskError";
    this.cause = cause;
  }
}

function restoreMessage(guard: PrivacyGuard, message: unknown): unknown {
  if (!isObject(message)) return message;
  const next: Obj = { ...message };
  if (typeof message.content === "string") next.content = guard.restore(message.content);
  if (typeof message.reasoning_content === "string") next.reasoning_content = guard.restore(message.reasoning_content);
  if (Array.isArray(message.tool_calls))
    next.tool_calls = message.tool_calls.map((call) =>
      isObject(call) && isObject(call.function) && typeof call.function.arguments === "string"
        ? { ...call, function: { ...call.function, arguments: guard.restore(call.function.arguments, true) } }
        : call
    );
  return next;
}

function restoreCompletion(guard: PrivacyGuard, response: unknown): unknown {
  if (!isObject(response) || !Array.isArray(response.choices)) return response;
  return {
    ...response,
    choices: response.choices.map((choice) =>
      isObject(choice) && "message" in choice ? { ...choice, message: restoreMessage(guard, choice.message) } : choice
    ),
  };
}

/** The chunks of a streamed reply, restored; a placeholder split across chunks waits for its end. */
function restoreStream(guard: PrivacyGuard, stream: AsyncIterable<unknown>): AsyncIterable<unknown> {
  const iterate = async function* () {
    const restorers = new Map<string, ReturnType<PrivacyGuard["createRestorer"]>>();
    const restorer = (id: string, quoted: boolean) => {
      let found = restorers.get(id);
      if (!found) {
        found = guard.createRestorer(quoted);
        restorers.set(id, found);
      }
      return found;
    };
    const flushChoice = (index: unknown) => {
      const delta: Obj = {};
      for (const [id, held] of restorers) {
        if (!id.startsWith(`${index} `)) continue;
        const rest = held.flush();
        if (!rest) continue;
        if (id.endsWith(" content")) delta.content = rest;
        else if (id.endsWith(" reasoning")) delta.reasoning_content = rest;
      }
      return delta;
    };
    let last: Obj | null = null;
    for await (const chunk of stream) {
      if (!isObject(chunk) || !Array.isArray(chunk.choices)) {
        yield chunk;
        continue;
      }
      last = chunk;
      yield {
        ...chunk,
        choices: chunk.choices.map((choice) => {
          if (!isObject(choice) || !isObject(choice.delta)) return choice;
          const index = choice.index ?? 0;
          const delta: Obj = { ...choice.delta };
          if (typeof delta.content === "string")
            delta.content = restorer(`${index} content`, false).push(delta.content);
          if (typeof delta.reasoning_content === "string")
            delta.reasoning_content = restorer(`${index} reasoning`, false).push(delta.reasoning_content);
          if (Array.isArray(delta.tool_calls))
            delta.tool_calls = delta.tool_calls.map((call) => {
              if (!isObject(call) || !isObject(call.function) || typeof call.function.arguments !== "string")
                return call;
              const args = restorer(`${index} call ${call.index ?? 0}`, true);
              return { ...call, function: { ...call.function, arguments: args.push(call.function.arguments) } };
            });
          if (choice.finish_reason != null) {
            const rest = flushChoice(index);
            if (typeof rest.content === "string") delta.content = `${delta.content ?? ""}${rest.content}`;
            if (typeof rest.reasoning_content === "string")
              delta.reasoning_content = `${delta.reasoning_content ?? ""}${rest.reasoning_content}`;
            // Tool arguments held at the end go out with their call.
            const calls = Array.isArray(delta.tool_calls) ? [...delta.tool_calls] : [];
            for (const [id, held] of restorers) {
              const match = new RegExp(`^${index} call (\\d+)$`).exec(id);
              if (!match) continue;
              const text = held.flush();
              if (text) calls.push({ index: Number(match[1]), function: { arguments: text } });
            }
            if (calls.length) delta.tool_calls = calls;
          }
          return { ...choice, delta };
        }),
      };
    }
    // A stream that ended without a finish reason: whatever is still held goes out on its own.
    const leftovers: Obj[] = [];
    const indexes = new Set([...restorers.keys()].map((id) => id.split(" ")[0]));
    for (const index of indexes) {
      const delta: Obj = flushChoice(index);
      const calls: Obj[] = [];
      for (const [id, held] of restorers) {
        const match = new RegExp(`^${index} call (\\d+)$`).exec(id);
        if (!match) continue;
        const text = held.flush();
        if (text) calls.push({ index: Number(match[1]), function: { arguments: text } });
      }
      if (calls.length) delta.tool_calls = calls;
      if (Object.keys(delta).length) leftovers.push({ index: Number(index), delta });
    }
    if (leftovers.length) yield { ...(last ?? {}), choices: leftovers, usage: undefined };
  };
  // Keeps the stream's other members (controller, toReadableStream) for callers that use them.
  return new Proxy(stream as object, {
    get(target, property, receiver) {
      if (property === Symbol.asyncIterator) return () => iterate();
      const value = Reflect.get(target, property, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as AsyncIterable<unknown>;
}

/** The same client, with each chat completion masked on the way out and restored on the way back. */
export function wrapClientWithPrivacy(client: OpenAI, guard: PrivacyGuard): OpenAI {
  if ((client as unknown as Obj)[WRAPPED as unknown as string]) return client;
  const completions = client.chat.completions;
  const create = async (body: Obj, options?: unknown) => {
    let masked: Obj;
    try {
      masked = guard.maskRequest(body);
    } catch (error) {
      throw new PrivacyMaskError(error);
    }
    const response = await (completions.create as unknown as (body: Obj, options?: unknown) => Promise<unknown>).call(
      completions,
      masked,
      withoutSystemHeaders(options)
    );
    if (
      isObject(response) &&
      typeof (response as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === "function"
    )
      return restoreStream(guard, response as unknown as AsyncIterable<unknown>);
    return restoreCompletion(guard, response);
  };
  const completionsProxy = new Proxy(completions, {
    get: (target, property, receiver) => (property === "create" ? create : Reflect.get(target, property, receiver)),
  });
  const chatProxy = new Proxy(client.chat, {
    get: (target, property, receiver) =>
      property === "completions" ? completionsProxy : Reflect.get(target, property, receiver),
  });
  return new Proxy(client, {
    get: (target, property, receiver) => {
      if (property === WRAPPED) return true;
      if (property === "chat") return chatProxy;
      return Reflect.get(target, property, receiver);
    },
  });
}

/** A client that refuses every request: privacy mode's proxy is set but cannot be used. */
export function blockedClient(client: OpenAI, reason: string): OpenAI {
  const refuse = async () => {
    throw new PrivacyMaskError(new Error(reason));
  };
  const completionsProxy = new Proxy(client.chat.completions, {
    get: (target, property, receiver) => (property === "create" ? refuse : Reflect.get(target, property, receiver)),
  });
  const chatProxy = new Proxy(client.chat, {
    get: (target, property, receiver) =>
      property === "completions" ? completionsProxy : Reflect.get(target, property, receiver),
  });
  return new Proxy(client, {
    get: (target, property, receiver) => (property === "chat" ? chatProxy : Reflect.get(target, property, receiver)),
  });
}
