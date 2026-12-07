import { getActiveOwnerContext } from "../life-cycle/owner-execution";
import { getOwner, type Owner } from "../life-cycle/owner";

export { runWithOwnerContext } from "../life-cycle/owner-execution";

/**
 * Reads a value from the nearest Owner that defines the key.
 *
 * Owner context follows the component hierarchy and is independent of
 * RuntimeContext frames, so it remains available when an Owner is re-entered
 * by a deferred render or callback.
 */
export function getOwnerContext<T>(key: string | symbol): T | undefined {
  const owner = getOwner() ?? getActiveOwnerContext();
  return owner?.context[key] as T | undefined;
}

/** Writes a value on the currently executing Owner. */
export function setOwnerContext<T>(key: string | symbol, value: T): void {
  const owner = getOwner();
  if (owner) owner.context[key] = value;
}

/** Writes a feature context on the root owner so sibling components share it. */
export function setRootOwnerContext<T>(key: string | symbol, value: T): void {
  let owner = getOwner();
  if (!owner) return;

  while (owner.parent) owner = owner.parent;
  owner.context[key] = value;
}

/** Updates the nearest existing value without shadowing it on a descendant. */
export function modifyOwnerContext<T>(
  key: string | symbol,
  updater: (current: T) => T,
): boolean {
  let owner: Owner | null = getOwner();

  while (owner) {
    const context = owner.context;
    if (Object.prototype.hasOwnProperty.call(context, key)) {
      context[key] = updater(context[key] as T);
      return true;
    }
    owner = owner.parent;
  }

  return false;
}
