import type { Owner } from "./owner";

/**
 * Synchronous execution context for the active Owner.
 *
 * This intentionally does not propagate through promises or await. Async
 * continuations must capture their Owner and re-enter it with bindOwner().
 */
let activeOwner: Owner | null = null;

/** Returns the Owner active in the current synchronous call stack. */
export function getActiveOwner(): Owner | null {
  return activeOwner;
}

/** Temporarily activates an Owner for one synchronous callback. */
export function runWithOwnerExecution<T>(owner: Owner | null, callback: () => T): T {
  const previousOwner = activeOwner;
  activeOwner = owner;

  try {
    return callback();
  } finally {
    activeOwner = previousOwner;
  }
}
