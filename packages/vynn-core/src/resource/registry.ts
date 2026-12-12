import { ASYNC_DATA_SSR_KEY } from "../const";
import {
  allocateOwnerIdentityID,
  appendOwnerIdentityID,
  getOwner,
  getOwnerIdentityID,
  type Owner,
} from "../life-cycle/owner";

export type ResourceValue<T = unknown> = {
  found: boolean;
  value: T | undefined;
};

type AsyncRuntime = {
  values: Record<string, unknown>;
  hydrationValues: Record<string, unknown>;
  resourceIDs: WeakMap<object, string>;
};

type ResourceScope = {
  runtime: AsyncRuntime;
  id: string;
  next: number;
};

const runtimes = new WeakMap<Owner, AsyncRuntime>();
const runtimesWithoutHydrationValues = new WeakSet<Owner>();
let activeScope: ResourceScope | undefined;

function hasHydrationValues(values: Record<string, unknown>): boolean {
  for (const key in values) {
    if (Object.prototype.hasOwnProperty.call(values, key)) return true;
  }
  return false;
}
let deserialize: ((value: unknown) => unknown) | undefined;
let hydrationProbe: (<T>(callback: () => T) => T) | undefined;

type AsyncContextVariable<T> = {
  get(): T | undefined;
  run<R>(value: T | undefined, callback: () => R): R;
};

type AsyncContextRuntime = {
  Variable: new <T>() => AsyncContextVariable<T>;
};

const AsyncContextAPI = (globalThis as typeof globalThis & {
  AsyncContext?: AsyncContextRuntime;
}).AsyncContext;

const asyncResourceReadOwner = AsyncContextAPI
  ? new AsyncContextAPI.Variable<Owner | null>()
  : undefined;

let activeResourceReadOwner: Owner | null | undefined;

/**
 * Resolve the Owner used only to associate nested async resource reads with
 * the active render root. Computation execution may still run with no
 * lifecycle Owner.
 */
function getScopedAsyncResourceReadOwner(): Owner | null | undefined {
  return asyncResourceReadOwner
    ? asyncResourceReadOwner.get()
    : activeResourceReadOwner;
}

export function getAsyncResourceReadOwner(): Owner | null {
  const owner = getScopedAsyncResourceReadOwner();
  return owner === undefined ? getOwner() : owner;
}

/**
 * Preserve the render root during nested async resource reads without adding a
 * lifecycle Owner to the reactive graph. This scope is separate from Owner
 * context because computed getters may intentionally execute without an active
 * lifecycle Owner. AsyncContext keeps concurrent async renders isolated where
 * the runtime supports it; the local stack covers synchronous runtimes.
 */
export function withAsyncResourceReadOwner<T>(
  owner: Owner | null,
  callback: () => T,
): T {
  const inherited = getScopedAsyncResourceReadOwner();
  const readOwner = owner ?? (inherited === undefined ? getOwner() : inherited);

  // Computed execution already establishes this scope before invoking user
  // getters. Avoid re-entering AsyncContext for nested reads with the same Owner.
  if (inherited === readOwner) return callback();

  if (asyncResourceReadOwner) {
    return asyncResourceReadOwner.run(readOwner, callback);
  }

  const previous = activeResourceReadOwner;
  activeResourceReadOwner = readOwner;

  try {
    return callback();
  } finally {
    activeResourceReadOwner = previous;
  }
}

function getRootOwner(owner: Owner | null): Owner | undefined {
  if (!owner) return undefined;

  let root = owner;
  while (root.parent) root = root.parent;
  return root;
}

function readHydrationPayload(): Record<string, unknown> {
  if (import.meta.env.SSR || typeof window === "undefined") return Object.create(null);

  const payload = (window as unknown as Record<string, unknown>)[ASYNC_DATA_SSR_KEY];
  return payload !== null && typeof payload === "object"
    ? payload as Record<string, unknown>
    : Object.create(null);
}

function ensureRuntime(owner = getOwner()): AsyncRuntime | undefined {
  const root = getRootOwner(owner);
  if (!root) return undefined;

  let runtime = runtimes.get(root);
  if (!runtime) {
    runtime = {
      values: Object.create(null),
      hydrationValues: Object.create(null),
      resourceIDs: new WeakMap(),
    };
    runtimes.set(root, runtime);
    runtimesWithoutHydrationValues.add(root);
  }

  return runtime;
}

/** Start one request-local resource registry for the current render root. */
export function initializeAsyncRuntime(): void {
  const root = getRootOwner(getOwner());
  if (!root) return;

  const hydrationValues = readHydrationPayload();
  runtimes.set(root, {
    values: Object.create(null),
    hydrationValues,
    resourceIDs: new WeakMap(),
  });

  if (hasHydrationValues(hydrationValues)) {
    runtimesWithoutHydrationValues.delete(root);
  } else {
    runtimesWithoutHydrationValues.add(root);
  }
}

/** Install the async hydration decoder in client hydration entry points. */
export function setAsyncValueDeserializer(
  decoder: (value: unknown) => unknown,
): void {
  deserialize = decoder;
}

/** Install the fake-async probe only in SSR and hydration entry points. */
export function setAsyncHydrationProbe(
  probe: <T>(callback: () => T) => T,
): void {
  hydrationProbe = probe;
}

export function withAsyncHydrationProbe<T>(callback: () => T): T {
  return hydrationProbe ? hydrationProbe(callback) : callback();
}

/**
 * Allocate a deterministic resource identity slot without creating an Owner.
 * Nested resources use the parent resource's local child-index sequence.
 */
export function allocateAsyncResourceID(owner = getOwner()): string | undefined {
  const runtime = ensureRuntime(owner);
  if (!owner || !runtime) return undefined;

  if (activeScope?.runtime === runtime) {
    return appendOwnerIdentityID(activeScope.id, activeScope.next++);
  }

  return allocateOwnerIdentityID(owner);
}

/**
 * Peek at a resource identity only when the current render root has hydration
 * values to probe. Most CSR renders have no payload, so cache that fact once
 * per root instead of walking the Owner tree for every synchronous computed.
 */
export function peekAsyncHydrationResourceID(owner = getOwner()): string | undefined {
  if (import.meta.env.SSR || typeof window === "undefined" || !owner) {
    return undefined;
  }

  const root = getRootOwner(owner);
  if (!root || runtimesWithoutHydrationValues.has(root)) return undefined;

  const runtime = ensureRuntime(owner);
  if (!runtime || !hasHydrationValues(runtime.hydrationValues)) {
    runtimesWithoutHydrationValues.add(root);
    return undefined;
  }

  const identityOwner = owner.identityOwner ?? owner;
  const identityID = getOwnerIdentityID(identityOwner);
  return identityID === undefined
    ? undefined
    : appendOwnerIdentityID(identityID, identityOwner.nodeCount);
}

/** Peek at the next resource identity without reserving its slot. */
export function peekAsyncResourceID(owner = getOwner()): string | undefined {
  const runtime = ensureRuntime(owner);
  if (!owner || !runtime) return undefined;

  if (activeScope?.runtime === runtime) {
    return appendOwnerIdentityID(activeScope.id, activeScope.next);
  }

  const identityOwner = owner.identityOwner ?? owner;
  const identityID = getOwnerIdentityID(identityOwner);
  return identityID === undefined
    ? undefined
    : appendOwnerIdentityID(identityID, identityOwner.nodeCount);
}

/**
 * Get a stable resource identity for an owner-independent reactive value.
 *
 * The mapping belongs to the render-root runtime so a module-level singleton
 * can be consumed by separate SSR requests without retaining one request's
 * Owner or resource ID on the shared reactive object.
 */
export function allocateAsyncResourceIDFor(
  resource: object,
  owner = getOwner(),
): string | undefined {
  const runtime = ensureRuntime(owner);
  if (!owner || !runtime) return undefined;

  const existing = runtime.resourceIDs.get(resource);
  if (existing !== undefined) return existing;

  const resourceID = allocateAsyncResourceID(owner);
  if (resourceID !== undefined) runtime.resourceIDs.set(resource, resourceID);
  return resourceID;
}

/** Give resources created inside an initializer a stable nested index scope. */
export function withAsyncResourceScope<T>(
  resourceID: string | undefined,
  callback: () => T,
): T {
  const runtime = ensureRuntime();
  if (!runtime || resourceID === undefined) return callback();

  const previous = activeScope;
  activeScope = { runtime, id: resourceID, next: 0 };

  try {
    return callback();
  } finally {
    activeScope = previous;
  }
}

/**
 * Create one child-resource sequence for an async initializer run.
 * Re-enter this scope for each generator step to preserve nested resource IDs.
 */
export function createAsyncResourceScopeRunner(
  resourceID: string | undefined,
  owner = getOwner(),
): <T>(callback: () => T) => T {
  const runtime = ensureRuntime(owner);
  if (!runtime || resourceID === undefined) return callback => callback();

  const scope: ResourceScope = {
    runtime,
    id: resourceID,
    next: 0,
  };

  return callback => {
    const previous = activeScope;
    activeScope = scope;

    try {
      return callback();
    } finally {
      activeScope = previous;
    }
  };
}

export function hasAsyncResourceValue(resourceID: string | undefined, owner = getOwner()): boolean {
  if (import.meta.env.SSR || resourceID === undefined) return false;
  const runtime = ensureRuntime(owner);
  return !!runtime && Object.prototype.hasOwnProperty.call(
    runtime.hydrationValues,
    resourceID,
  );
}

/** Consume one hydrated resource value. Falsy values are valid payloads. */
export function readAsyncResourceValue<T = unknown>(
  resourceID: string | undefined,
  owner = getOwner(),
): ResourceValue<T> {
  if (import.meta.env.SSR || resourceID === undefined) {
    return { found: false, value: undefined };
  }

  const runtime = ensureRuntime(owner);
  if (!runtime || !Object.prototype.hasOwnProperty.call(runtime.hydrationValues, resourceID)) {
    return { found: false, value: undefined };
  }

  const encoded = runtime.hydrationValues[resourceID];
  delete runtime.hydrationValues[resourceID];

  if (!hasHydrationValues(runtime.hydrationValues)) {
    const root = getRootOwner(owner);
    if (root) runtimesWithoutHydrationValues.add(root);
  }

  return {
    found: true,
    value: (deserialize ? deserialize(encoded) : encoded) as T,
  };
}

export function writeAsyncResourceValue(
  resourceID: string | undefined,
  value: unknown,
  owner = getOwner(),
): void {
  if (!import.meta.env.SSR || resourceID === undefined) return;
  const runtime = ensureRuntime(owner);
  if (runtime) runtime.values[resourceID] = value;
}

export function getAsyncResourceValues(owner = getOwner()): Record<string, unknown> | undefined {
  return ensureRuntime(owner)?.values;
}
