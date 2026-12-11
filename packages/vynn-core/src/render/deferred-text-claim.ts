import {
  claimHydrationText,
  isHydrationClaimActive,
  synchronizeHydrationText,
} from "../client/hydration-runtime";
import { getOwner, runWithOwner, type Owner } from "../life-cycle/owner";

type DeferredTextClaim = {
  value: string;
  owner: Owner | null;
};

const deferredTextClaims = new WeakMap<Text, DeferredTextClaim>();
const resolvedDeferredTextClaims = new WeakMap<Text, Text>();

/** Create a static text node whose hydration claim is resolved in render order. */
export function createDeferredTextClaim(value: string): Text {
  const node = document.createTextNode(value);
  deferredTextClaims.set(node, { value, owner: getOwner() });
  return node;
}

/**
 * Resolve a deferred static-text claim when the containing scope is traversed.
 * The captured Owner restores the private hydration queue while sibling slots
 * and component renderers are being resolved.
 */
export function resolveDeferredTextClaim(node: Text, claim = true): Text {
  const resolved = resolvedDeferredTextClaims.get(node);
  if (resolved) return resolved;

  const pending = deferredTextClaims.get(node);
  if (!pending || !claim) return node;

  deferredTextClaims.delete(node);

  const resolve = (): Text => {
    const hydrating = isHydrationClaimActive();
    const claimed = claimHydrationText();

    if (claimed && (!hydrating || synchronizeHydrationText(claimed, pending.value))) {
      return claimed;
    }

    return node;
  };

  const result =
    pending.owner && !pending.owner.disposed
      ? runWithOwner(pending.owner, resolve)
      : resolve();

  // Keep the resolved node stable across subsequent reactive tree passes.
  resolvedDeferredTextClaims.set(node, result);
  return result;
}
