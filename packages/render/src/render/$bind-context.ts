import {
  getExplicitOwnerContextScope,
  getOwner,
  getOwnerContextScope,
  runWithOwnerContext,
} from "@vynn/reactivity";

/**
 * Binds a deferred render accessor to the Provider lookup scope in which the
 * accessor was created. The caller's active lifecycle Owner remains untouched,
 * so parent slots and structural render generations keep cleanup ownership.
 */
export function $bindContext<T>(getter: () => T): () => T {
  const explicitContextOwner = getExplicitOwnerContextScope();
  const activeOwner = getOwner();
  const owner = explicitContextOwner !== undefined
    ? explicitContextOwner
    : activeOwner ?? getOwnerContextScope() ?? null;

  return () => runWithOwnerContext(owner, getter);
}
