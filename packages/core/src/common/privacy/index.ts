/** Privacy mode's entry point: wraps a client factory so each client it gives masks and restores. */
import { getUserConfigDir } from "../paths";
import type { CreateOpenAIClient } from "../tool-types";
import { wrapClientWithPrivacy } from "./client";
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
export function withPrivacy(
  factory: CreateOpenAIClient,
  getPrivacy: () => { enabled: boolean; terms: string[] } | undefined
): CreateOpenAIClient {
  const wrapped = (() => {
    const result = factory();
    const privacy = getPrivacy();
    if (!privacy?.enabled) return result;
    if (!result.client) return { ...result, privacy: true };
    return { ...result, privacy: true, client: wrapClientWithPrivacy(result.client, guardFor(privacy.terms)) };
  }) as CreateOpenAIClient;
  return Object.assign(wrapped, factory.prepare ? { prepare: factory.prepare } : {});
}
