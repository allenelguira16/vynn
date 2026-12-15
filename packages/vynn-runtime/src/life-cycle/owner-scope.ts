import {
  createOwner,
  disposeOwner,
  getOwner,
  runWithOwner,
  type Owner,
} from "@vynn/reactivity/internal/owner";

/**
 * Disposes a temporary Owner when synchronous work finishes or when its
 * returned Promise settles. Owner activation itself remains synchronous.
 */
function disposeOwnerAfter<T>(owner: Owner, result: T): T {
  if (
    result !== null &&
    (typeof result === "object" || typeof result === "function") &&
    typeof (result as { then?: unknown }).then === "function"
  ) {
    return Promise.resolve(result).finally(() => disposeOwner(owner)) as T;
  }

  disposeOwner(owner);
  return result;
}

/** Runs a callback in a transparent child Owner and disposes it on completion. */
export function runWithOwnerScope<T>(callback: () => T): T {
  const owner = createOwner(getOwner(), { identity: false });
  return runWithOwner(owner, () => {
    try {
      return disposeOwnerAfter(owner, callback());
    } catch (error) {
      if (!owner.disposed) disposeOwner(owner);
      throw error;
    }
  });
}

/** Runs a callback in an isolated root Owner scope and disposes it on completion. */
export function runWithRootOwnerScope<T>(callback: () => T): T {
  const owner = createOwner(null, { identity: false });
  return runWithOwner(owner, () => {
    try {
      return disposeOwnerAfter(owner, callback());
    } catch (error) {
      if (!owner.disposed) disposeOwner(owner);
      throw error;
    }
  });
}

