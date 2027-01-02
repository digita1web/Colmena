/** Privacy mode's entry point: wraps a client factory so each client it gives masks and restores. */
import { getUserConfigDir } from "../paths";
import type { CreateOpenAIClient } from "../tool-types";
import { setPrivacyProxy } from "../network-dispatcher";
import { wrapClientWithPrivacy, blockedClient } from "./client";
import { createPrivacyGuard, detectIdentity, loadPrivacyKey, type Identity, type PrivacyGuard } from "./guard";

export { PrivacyMaskError } from "./client";
export { createPrivacyGuard, detectIdentity, genericHome, type PrivacyGuard } from "./guard";

let identity: Identity | null = null;
let cached: { id: string; guard: PrivacyGuard } | null = null;

function guardFor(terms: string[]): PrivacyGuard {
  identity ??= detectIdentity();
  const id = JSON.stringify(terms);
  if (cached?.id === id) return cached.guard;
  const guard = createPrivacyGuard({ key: loadPrivacyKey(getUserConfigDir()), identity, terms });
  cached = { id, guard };
  return guard;
}

/**
 * The same factory; while privacy mode is on, its clients mask each request and restore each reply.
 * Off, it returns the client untouched, so nothing changes for anyone who has not turned it on.
 */
type Privacy = { enabled: boolean; terms: string[]; proxy?: string };

/**
 * Puts privacy mode's proxy in place, or takes it away. Returns why it cannot be used, so the caller
 * sends nothing rather than going out directly.
 */
export function applyPrivacyNetwork(privacy: Privacy | undefined): string | null {
  try {
    setPrivacyProxy(privacy?.enabled ? privacy.proxy : null);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

export function withPrivacy(factory: CreateOpenAIClient, getPrivacy: () => Privacy | undefined): CreateOpenAIClient {
  const wrapped = (() => {
    const result = factory();
    const privacy = getPrivacy();
    const networkError = applyPrivacyNetwork(privacy);
    if (!privacy?.enabled) return result;
    if (!result.client) return { ...result, privacy: true };
    // A proxy that cannot be used must not mean going out directly with the user's address.
    if (networkError) return { ...result, privacy: true, client: blockedClient(result.client, networkError) };
    return { ...result, privacy: true, client: wrapClientWithPrivacy(result.client, guardFor(privacy.terms)) };
  }) as CreateOpenAIClient;
  return Object.assign(wrapped, factory.prepare ? { prepare: factory.prepare } : {});
}
