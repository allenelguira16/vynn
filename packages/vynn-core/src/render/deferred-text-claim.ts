import {
  claimHydrationText,
  isHydrationClaimActive,
  synchronizeHydrationText,
} from "../client/hydration-runtime";
import { getOwner, runWithOwner, type Owner } from "../life-cycle/owner";

type DeferredTextClaim = {
  value: string;
  owner: Owner | null;
  resolved?: Text;
};

const deferredTextClaims = new WeakMap<Text, DeferredTextClaim>();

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
  const pending = deferredTextClaims.get(node);
  if (!pending || !claim) return node;
  if (pending.resolved) return pending.resolved;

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

  // The placeholder's single record now also memoizes its resolved node.
  pending.resolved = result;
  return result;
}
