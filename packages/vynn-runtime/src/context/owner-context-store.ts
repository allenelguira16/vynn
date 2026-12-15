import {
  addOwnerCleanup,
  type Owner,
} from "@vynn/reactivity/internal/owner";
import {
  getOwnerExecutionScopeValue,
  setOwnerExecutionScopeValue,
} from "@vynn/reactivity/internal/owner-execution";

const OWNER_CONTEXTS_KEY = "vynn.runtime.owner-contexts";
let ownerContexts = getOwnerExecutionScopeValue<
  WeakMap<Owner, Map<string | symbol, unknown>>
>(OWNER_CONTEXTS_KEY);

if (!ownerContexts) {
  ownerContexts = new WeakMap<Owner, Map<string | symbol, unknown>>();
  setOwnerExecutionScopeValue(OWNER_CONTEXTS_KEY, ownerContexts);
}

/**
 * Creates context storage only when an Owner first receives a value.
 * The cleanup removes the WeakMap entry on disposal without storing framework
 * context on the reactive Owner object itself.
 */
export function getOwnerContextMap(owner: Owner): Map<string | symbol, unknown> {
  let context = ownerContexts!.get(owner);
  if (context) return context;

  context = new Map<string | symbol, unknown>();
  ownerContexts!.set(owner, context);
  addOwnerCleanup(owner, () => ownerContexts!.delete(owner), false);
  return context;
}

/** Reads existing context without allocating a map for Owners that have none. */
export function peekOwnerContextMap(
  owner: Owner,
): Map<string | symbol, unknown> | undefined {
  return ownerContexts!.get(owner);
}
