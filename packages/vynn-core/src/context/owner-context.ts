import { getOwner, getOwnerContextMap, type Owner } from "../life-cycle/owner";

export interface OwnerContextExecutionStorage {
  getStore(): Owner | null | undefined;
  run<T>(owner: Owner | null, callback: () => T): T;
}

const OWNER_CONTEXT_EXECUTION_STORAGE_KEY = Symbol.for("vynn.owner-context-execution-storage.v1");
const globalStorage = globalThis as unknown as Record<symbol, unknown>;

function getOwnerContextExecutionStorage(): OwnerContextExecutionStorage | undefined {
  return globalStorage[OWNER_CONTEXT_EXECUTION_STORAGE_KEY] as OwnerContextExecutionStorage | undefined;
}

type AsyncContextVariable<T> = {
  get(): T | undefined;
  run<R>(value: T, callback: () => R): R;
};

type AsyncContextRuntime = {
  Variable: new <T>() => AsyncContextVariable<T>;
};

const AsyncContextAPI = (globalThis as typeof globalThis & {
  AsyncContext?: AsyncContextRuntime;
}).AsyncContext;

const asyncOwnerContext = AsyncContextAPI
  ? new AsyncContextAPI.Variable<Owner | null>()
  : undefined;

let activeOwnerContext: Owner | null = null;

/** Installs the server-side asynchronous Owner-context storage adapter. */
export function installOwnerContextExecutionStorage(
  storage: OwnerContextExecutionStorage,
): void {
  const existing = getOwnerContextExecutionStorage();

  if (existing && existing !== storage) {
    throw new Error("[Vynn] Owner context execution storage has already been installed.");
  }

  if (!existing) {
    Object.defineProperty(globalThis, OWNER_CONTEXT_EXECUTION_STORAGE_KEY, {
      configurable: false,
      enumerable: false,
      value: storage,
      writable: false,
    });
  }
}

function getActiveOwnerContext(): Owner | null {
  const storage = getOwnerContextExecutionStorage();
  if (storage) return storage.getStore() ?? null;

  const contextOwner = asyncOwnerContext?.get();
  return contextOwner === undefined ? activeOwnerContext : contextOwner;
}

/** Runs with an Owner available for context lookup, but not lifecycle ownership. */
export function runWithOwnerContext<T>(owner: Owner | null, callback: () => T): T {
  const storage = getOwnerContextExecutionStorage();
  if (storage) return storage.run(owner, callback);

  if (asyncOwnerContext) return asyncOwnerContext.run(owner, callback);

  const previousOwner = activeOwnerContext;
  activeOwnerContext = owner;

  try {
    return callback();
  } finally {
    activeOwnerContext = previousOwner;
  }
}


/**
 * Reads a value from the nearest Owner that defines the key.
 *
 * Owner context follows the component hierarchy and is independent of
 * RuntimeContext frames, so it remains available when an Owner is re-entered
 * by a deferred render or callback.
 */
export function getOwnerContext<T>(key: string | symbol): T | undefined {
  let owner = getOwner() ?? getActiveOwnerContext();

  while (owner) {
    const context = owner.context;
    if (context?.has(key)) return context.get(key) as T;
    owner = owner.parent;
  }

  return undefined;
}

/** Writes a value on the currently executing Owner. */
export function setOwnerContext<T>(key: string | symbol, value: T): void {
  const owner = getOwner();
  if (owner) getOwnerContextMap(owner).set(key, value);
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
  let owner: Owner | null = getOwner();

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
