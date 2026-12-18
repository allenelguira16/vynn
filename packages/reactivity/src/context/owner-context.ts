import {
  getOwner,
  getOwnerContextMap,
  type Owner,
} from "../life-cycle/owner";

import {
  getOwnerContextScope,
  runWithOwnerContextScope,
} from "../life-cycle/owner-context-scope";

function getActiveOwnerContext(): Owner | null {
  return getOwnerContextScope() ?? null;
}

/**
 * Runs with an Owner available for context lookup without activating it as
 * the current lifecycle Owner. Computed getters use this to read inherited
 * providers while keeping getOwner() null and preventing lifecycle creation.
 */
export function runWithOwnerContext<T>(owner: Owner | null, callback: () => T): T {
  return runWithOwnerContextScope(owner, callback);
}

/**
 * Finds a context in the active lifecycle Owner chain first, then falls back
 * to an explicitly captured Provider scope. The fallback is intentionally
 * separate from lifecycle ownership: dynamically rendered output can inherit
 * lexical Provider values without moving its render-generation Owner.
 */
function hasVisitedContextOwner(
  activeOwner: Owner | null,
  contextOwner: Owner | null,
): boolean {
  let owner = activeOwner;

  while (owner) {
    if (owner === contextOwner) return true;
    owner = owner.parent;
  }

  return false;
}

/** Finds the closest owner that defines either context key. */
export function getNearestOwnerContext<T>(
  keys: readonly [string | symbol, string | symbol],
): { key: string | symbol; value: T } | undefined {
  const contextOwner = getActiveOwnerContext();
  let owner = getOwner();

  while (owner) {
    const context = owner.context;

    for (const key of keys) {
      if (context?.has(key)) {
        return { key, value: context.get(key) as T };
      }
    }

    owner = owner.parent;
  }

  if (!hasVisitedContextOwner(getOwner(), contextOwner)) {
    owner = contextOwner;
    while (owner) {
      const context = owner.context;

      for (const key of keys) {
        if (context?.has(key)) {
          return { key, value: context.get(key) as T };
        }
      }

      owner = owner.parent;
    }
  }

  return undefined;
}

/** Reads a value from the nearest Owner that defines the key. */
export function getOwnerContext<T>(key: string | symbol): T | undefined {
  const contextOwner = getActiveOwnerContext();
  const activeOwner = getOwner();
  let owner = activeOwner;

  while (owner) {
    const context = owner.context;
    if (context?.has(key)) return context.get(key) as T;
    owner = owner.parent;
  }

  if (!hasVisitedContextOwner(activeOwner, contextOwner)) {
    owner = contextOwner;
    while (owner) {
      const context = owner.context;
      if (context?.has(key)) return context.get(key) as T;
      owner = owner.parent;
    }
  }

  return undefined;
}

/** Writes a value on the currently executing Owner. */
export function setOwnerContext<T>(key: string | symbol, value: T): void {
  const owner = getOwner();
  if (!owner) {
    throw new Error("[Vynn] Context values require an active Owner.");
  }
  getOwnerContextMap(owner).set(key, value);
}

/** Writes a feature context on the root owner so sibling components share it. */
export function setRootOwnerContext<T>(key: string | symbol, value: T): void {
  let owner = getOwner();
  if (!owner) return;

  while (owner.parent) owner = owner.parent;
  getOwnerContextMap(owner).set(key, value);
}

/** Updates the nearest existing value without shadowing it on a descendant. */
export function modifyOwnerContext<T>(
  key: string | symbol,
  updater: (current: T) => T,
): boolean {
  let owner = getOwner();

  while (owner) {
    const context = owner.context;
    if (context?.has(key)) {
      getOwnerContextMap(owner).set(key, updater(context.get(key) as T));
      return true;
    }
    owner = owner.parent;
  }

  return false;
}
