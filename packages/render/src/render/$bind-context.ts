import { getOwner, runWithOwnerContext } from "@vynn/reactivity";

/**
 * Binds a deferred render accessor to the Provider lookup scope in which the
 * accessor was created. The caller's active lifecycle Owner remains untouched,
 * so parent slots and structural render generations keep cleanup ownership.
 */
export function $bindContext<T>(getter: () => T): () => T {
  const owner = getOwner();
  return () => runWithOwnerContext(owner, getter);
}
