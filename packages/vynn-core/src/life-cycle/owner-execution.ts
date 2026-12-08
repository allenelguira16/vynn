import type { Owner } from "./owner";

/**
 * The active execution scope for lifecycle ownership and owner-context lookup.
 *
 * These two values are intentionally separate: deferred async computations
 * sometimes need an Owner's context without becoming children of its lifecycle
 * scope. Keeping both values in one frame lets them share one async store.
 */
export interface OwnerExecutionFrame {
  owner: Owner | null;
  contextOwner: Owner | null;
}

/** Async execution storage for the current Owner execution frame. */
export interface OwnerExecutionStorage {
  getStore(): OwnerExecutionFrame | undefined;
  run<T>(frame: OwnerExecutionFrame, callback: () => T): T;
}

const OWNER_EXECUTION_STORAGE_KEY = Symbol.for("vynn.owner-execution-storage.v2");
const globalStorage = globalThis as unknown as Record<symbol, unknown>;

function getOwnerExecutionStorage(): OwnerExecutionStorage | undefined {
  return globalStorage[OWNER_EXECUTION_STORAGE_KEY] as OwnerExecutionStorage | undefined;
}

/** Installs the server-side asynchronous Owner execution storage adapter. */
export function installOwnerExecutionStorage(storage: OwnerExecutionStorage): void {
  const existing = getOwnerExecutionStorage();

  if (existing && existing !== storage) {
    throw new Error("[Vynn] Owner execution storage has already been installed.");
  }

  if (!existing) {
    Object.defineProperty(globalThis, OWNER_EXECUTION_STORAGE_KEY, {
      configurable: false,
      enumerable: false,
      value: storage,
      writable: false,
    });
  }
}

const EMPTY_OWNER_EXECUTION_FRAME: OwnerExecutionFrame = {
  owner: null,
  contextOwner: null,
};

// Server rendering installs AsyncLocalStorage to isolate overlapping requests.
// Browser execution uses this synchronous stack. Async continuations re-enter
// their captured Owner explicitly through Vynn's generator/runtime wrappers;
// ambient Owner propagation across a native await is intentionally unsupported.
let activeOwnerExecution: OwnerExecutionFrame = EMPTY_OWNER_EXECUTION_FRAME;

function getOwnerExecutionFrame(): OwnerExecutionFrame {
  const storage = getOwnerExecutionStorage();
  if (storage) return storage.getStore() ?? EMPTY_OWNER_EXECUTION_FRAME;

  return activeOwnerExecution;
}

function runWithOwnerExecutionFrame<T>(
  frame: OwnerExecutionFrame,
  callback: () => T,
): T {
  const storage = getOwnerExecutionStorage();
  if (storage) return storage.run(frame, callback);

  const previousFrame = activeOwnerExecution;
  activeOwnerExecution = frame;

  try {
    return callback();
  } finally {
    activeOwnerExecution = previousFrame;
  }
}

/** Returns the Owner active for lifecycle work in the current execution. */
export function getActiveOwner(): Owner | null {
  return getOwnerExecutionFrame().owner;
}

/** Returns the Owner active only for inherited context lookup. */
export function getActiveOwnerContext(): Owner | null {
  return getOwnerExecutionFrame().contextOwner;
}

/**
 * Activates an Owner for lifecycle work while preserving the context-only
 * Owner from the surrounding execution frame.
 *
 * AsyncLocalStorage isolates overlapping server-side executions. Browser
 * execution restores the frame synchronously; async continuations must re-enter
 * their captured Owner explicitly.
 */
export function runWithOwnerExecution<T>(owner: Owner | null, callback: () => T): T {
  const current = getOwnerExecutionFrame();
  if (current.owner === owner) return callback();

  return runWithOwnerExecutionFrame(
    { owner, contextOwner: current.contextOwner },
    callback,
  );
}

/**
 * Activates an Owner for context lookup without changing lifecycle ownership.
 * This is used by deferred computations that need inherited context but must
 * not attach newly created work to the captured component Owner.
 */
export function runWithOwnerContext<T>(owner: Owner | null, callback: () => T): T {
  const current = getOwnerExecutionFrame();
  if (current.contextOwner === owner) return callback();

  return runWithOwnerExecutionFrame(
    { owner: current.owner, contextOwner: owner },
    callback,
  );
}
