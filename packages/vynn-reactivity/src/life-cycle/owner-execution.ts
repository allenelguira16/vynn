import type { Owner } from "./owner";

/**
 * Synchronous execution context for the active Owner.
 *
 * This intentionally does not propagate through promises or await. Async
 * continuations must capture their Owner and re-enter it with bindOwner().
 */
const COMPUTED_OWNERLESS = Symbol("vynn.computed-ownerless");
let activeOwner: Owner | null | typeof COMPUTED_OWNERLESS = null;

/**
 * Shared synchronous scope slots for framework integrations.
 *
 * This is deliberately separate from the reactive graph and is used only by
 * cold-path runtime/context operations. It lets sibling package entry points
 * share one ambient scope even when a bundler loads them through separate
 * optimized entry graphs.
 */
const OWNER_EXECUTION_SCOPE_REGISTRY = Symbol.for(
  "vynn.owner-execution.scope-values",
);
const globalOwnerExecutionRegistry = globalThis as unknown as Record<symbol, unknown>;
const existingOwnerExecutionScopeValues =
  globalOwnerExecutionRegistry[OWNER_EXECUTION_SCOPE_REGISTRY];

const ownerExecutionScopeValues =
  existingOwnerExecutionScopeValues instanceof Map
    ? existingOwnerExecutionScopeValues as Map<string | symbol, unknown>
    : new Map<string | symbol, unknown>();

globalOwnerExecutionRegistry[OWNER_EXECUTION_SCOPE_REGISTRY] =
  ownerExecutionScopeValues;

export function getOwnerExecutionScopeValue<T>(
  key: string | symbol,
): T | undefined {
  return ownerExecutionScopeValues.get(key) as T | undefined;
}

export function setOwnerExecutionScopeValue<T>(
  key: string | symbol,
  value: T | undefined,
): void {
  if (value === undefined) ownerExecutionScopeValues.delete(key);
  else ownerExecutionScopeValues.set(key, value);
}

export function runWithOwnerExecutionScopeValue<TValue, TResult>(
  key: string | symbol,
  value: TValue,
  callback: () => TResult,
): TResult {
  const hadPrevious = ownerExecutionScopeValues.has(key);
  const previous = ownerExecutionScopeValues.get(key);
  ownerExecutionScopeValues.set(key, value);

  try {
    return callback();
  } finally {
    if (hadPrevious) ownerExecutionScopeValues.set(key, previous);
    else ownerExecutionScopeValues.delete(key);
  }
}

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
