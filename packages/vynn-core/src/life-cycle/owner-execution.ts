import type { Owner } from "./owner";

/**
 * Synchronous execution context for the active Owner.
 *
 * This intentionally does not propagate through promises or await. Async
 * continuations must capture their Owner and re-enter it with bindOwner().
 */
const COMPUTED_OWNERLESS = Symbol("vynn.computed-ownerless");
let activeOwner: Owner | null | typeof COMPUTED_OWNERLESS = null;

/** Returns the Owner active in the current synchronous call stack. */
export function getActiveOwner(): Owner | null {
  return activeOwner === COMPUTED_OWNERLESS ? null : activeOwner;
}

/**
 * Runs a computed getter with an ownerless public lifecycle scope without
 * replacing the underlying Owner. Explicit runWithOwner() calls temporarily
 * override the sentinel and restore it when their callback completes.
 */
export function runWithComputedOwnerExecution<T>(
  callback: () => T,
  thisArg?: unknown,
): T {
  const previousOwner = activeOwner;
  if (previousOwner === null || previousOwner === COMPUTED_OWNERLESS) {
    return thisArg === undefined ? callback() : callback.call(thisArg);
  }

  activeOwner = COMPUTED_OWNERLESS;
  try {
    return thisArg === undefined ? callback() : callback.call(thisArg);
  } finally {
    activeOwner = previousOwner;
  }
}

/** Temporarily activates an Owner for one synchronous callback. */
export function runWithOwnerExecution<T>(
  owner: Owner | null,
  callback: () => T,
  thisArg?: unknown,
): T {
  const previousOwner = activeOwner;
  activeOwner = owner;

  try {
    return thisArg === undefined ? callback() : callback.call(thisArg);
  } finally {
    activeOwner = previousOwner;
  }
}

/**
 * Temporarily activates an Owner and invokes a shared callback with two
 * arguments. This avoids a per-row closure and Function.call in list creation.
 */
export function runWithOwnerExecutionTwo<TFirst, TSecond, TResult>(
  owner: Owner | null,
  callback: (first: TFirst, second: TSecond) => TResult,
  first: TFirst,
  second: TSecond,
): TResult {
  const previousOwner = activeOwner;
  activeOwner = owner;

  try {
    return callback(first, second);
  } finally {
    activeOwner = previousOwner;
  }
}
