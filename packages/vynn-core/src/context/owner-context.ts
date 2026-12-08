import { getActiveOwnerContext } from "../life-cycle/owner-execution";
import { getOwner, type Owner, type OwnerContextRecord } from "../life-cycle/owner";

export { runWithOwnerContext } from "../life-cycle/owner-execution";

/**
 * Reads a value from the nearest Owner that defines the key.
 *
 * Owner context follows the component hierarchy and is independent of
 * RuntimeContext frames, so it remains available when an Owner is re-entered
 * by a deferred render or callback.
 */
function getOrCreateOwnerContext(owner: Owner): OwnerContextRecord {
  return (owner.context ??= Object.create(null) as OwnerContextRecord);
}

/**
 * Reads the nearest value in the Owner ancestry. Context records are lazy so
 * Owners without provided context do not pay for an otherwise empty object.
 */
export function getOwnerContext<T>(key: string | symbol): T | undefined {
  let owner = getOwner() ?? getActiveOwnerContext();

  while (owner) {
    const context = owner.context;
    if (context && Object.prototype.hasOwnProperty.call(context, key)) {
      return context[key] as T;
    }
    owner = owner.parent;
  }

  return undefined;
}

/** Writes a value on the currently executing Owner. */
export function setOwnerContext<T>(key: string | symbol, value: T): void {
  const owner = getOwner();
  if (owner && !owner.disposed) getOrCreateOwnerContext(owner)[key] = value;
}

/** Writes a feature context on the root owner so sibling components share it. */
export function setRootOwnerContext<T>(key: string | symbol, value: T): void {
  let owner = getOwner();
  if (!owner || owner.disposed) return;

  while (owner.parent) owner = owner.parent;
  if (!owner.disposed) getOrCreateOwnerContext(owner)[key] = value;
}

/** Updates the nearest existing value without shadowing it on a descendant. */
export function modifyOwnerContext<T>(
  key: string | symbol,
  updater: (current: T) => T,
): boolean {
  let owner: Owner | null = getOwner();

  while (owner) {
    const context = owner.context;
    if (context && Object.prototype.hasOwnProperty.call(context, key)) {
      if (owner.disposed) return false;
      context[key] = updater(context[key] as T);
      return true;
    }
    owner = owner.parent;
  }

  return false;
}
