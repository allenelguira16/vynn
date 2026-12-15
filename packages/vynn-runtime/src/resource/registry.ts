import { isRuntimeServer } from "../environment";
import { ASYNC_DATA_SSR_KEY } from "../constants";
import {
  getResourceReadOwnerScope,
  runWithResourceReadOwnerScope,
} from "../context/owner-context-scope";
import {
  getOwnerExecutionScopeValue,
  runWithOwnerExecutionScopeValue,
  setOwnerExecutionScopeValue,
} from "@vynn/reactivity/internal/owner-execution";
import {
  allocateOwnerIdentityID,
  appendOwnerIdentityID,
  getOwner,
  getOwnerIdentityID,
  getOwnerIdentityOwner,
  type Owner,
} from "@vynn/reactivity/internal/owner";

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

const RUNTIMES_KEY = "vynn.runtime.async-resource.runtimes";
const RUNTIMES_WITHOUT_HYDRATION_KEY =
  "vynn.runtime.async-resource.runtimes-without-hydration";
const ACTIVE_RESOURCE_SCOPE_KEY = "vynn.runtime.async-resource.active-scope";
const ASYNC_VALUE_DESERIALIZER_KEY =
  "vynn.runtime.async-resource.value-deserializer";
const ASYNC_HYDRATION_PROBE_KEY =
  "vynn.runtime.async-resource.hydration-probe";

function getOrCreateRuntimeMap(): WeakMap<Owner, AsyncRuntime> {
  let value = getOwnerExecutionScopeValue<WeakMap<Owner, AsyncRuntime>>(RUNTIMES_KEY);
  if (!value) {
    value = new WeakMap<Owner, AsyncRuntime>();
    setOwnerExecutionScopeValue(RUNTIMES_KEY, value);
  }
  return value;
}

function getOrCreateRuntimesWithoutHydrationValues(): WeakSet<Owner> {
  let value = getOwnerExecutionScopeValue<WeakSet<Owner>>(
    RUNTIMES_WITHOUT_HYDRATION_KEY,
  );
  if (!value) {
    value = new WeakSet<Owner>();
    setOwnerExecutionScopeValue(RUNTIMES_WITHOUT_HYDRATION_KEY, value);
  }
  return value;
}

const runtimes = getOrCreateRuntimeMap();
const runtimesWithoutHydrationValues = getOrCreateRuntimesWithoutHydrationValues();

function getActiveResourceScope(): ResourceScope | undefined {
  return getOwnerExecutionScopeValue<ResourceScope>(ACTIVE_RESOURCE_SCOPE_KEY);
}

function runWithActiveResourceScope<T>(
  scope: ResourceScope,
  callback: () => T,
): T {
  return runWithOwnerExecutionScopeValue(
    ACTIVE_RESOURCE_SCOPE_KEY,
    scope,
    callback,
  );
}

function hasHydrationValues(values: Record<string, unknown>): boolean {
  for (const key in values) {
    if (Object.prototype.hasOwnProperty.call(values, key)) return true;
  }
  return false;
}

/**
 * Resolve the Owner used only to associate nested async resource reads with
 * the active render root. Computation execution may still run with no
 * lifecycle Owner.
 */
function getScopedAsyncResourceReadOwner(): Owner | null | undefined {
  return getResourceReadOwnerScope();
}

export function getAsyncResourceReadOwner(): Owner | null {
  const owner = getScopedAsyncResourceReadOwner();
  return owner === undefined ? getOwner() : owner;
}

/**
 * Preserve the render root during nested resource reads without adding a
 * lifecycle Owner to the reactive graph. This scope is separate from Owner
 * context because computed getters may intentionally execute without an active
 * lifecycle Owner. It is synchronous: generator-based async resource execution
 * re-enters the captured scope at each resumed step; reads first performed
 * after an ordinary await do not inherit this ambient scope.
 */
export function withAsyncResourceReadOwner<T>(
  owner: Owner | null,
  callback: () => T,
): T {
  const inherited = getScopedAsyncResourceReadOwner();
  const readOwner = owner ?? (inherited === undefined ? getOwner() : inherited);

  // Computed execution already establishes this scope before invoking user
  // getters. Avoid re-entering the scope for nested reads with the same Owner.
  // An unbound null Owner also already resolves to the active null Owner.
  if (inherited === readOwner || (inherited === undefined && readOwner === null)) {
    return callback();
  }

  return runWithResourceReadOwnerScope(readOwner, callback);
}

function getRootOwner(owner: Owner | null): Owner | undefined {
  if (!owner) return undefined;

  let root = owner;
  while (root.parent) root = root.parent;
  return root;
}

function readHydrationPayload(): Record<string, unknown> {
  if (isRuntimeServer() || typeof window === "undefined") return Object.create(null);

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
  setOwnerExecutionScopeValue(ASYNC_VALUE_DESERIALIZER_KEY, decoder);
}

/** Install the fake-async probe only in SSR and hydration entry points. */
export function setAsyncHydrationProbe(
  probe: <T>(callback: () => T) => T,
): void {
  setOwnerExecutionScopeValue(ASYNC_HYDRATION_PROBE_KEY, probe);
}

export function withAsyncHydrationProbe<T>(callback: () => T): T {
  const probe = getOwnerExecutionScopeValue<
    (<T>(callback: () => T) => T) | undefined
  >(ASYNC_HYDRATION_PROBE_KEY);
  return probe ? probe(callback) : callback();
}

/**
 * Allocate a deterministic resource identity slot without creating an Owner.
 * Nested resources use the parent resource's local child-index sequence.
 */
export function allocateAsyncResourceID(owner = getOwner()): string | undefined {
  const runtime = ensureRuntime(owner);
  if (!owner || !runtime) return undefined;

  if (getActiveResourceScope()?.runtime === runtime) {
    return appendOwnerIdentityID(getActiveResourceScope()!.id, getActiveResourceScope()!.next++);
  }

  return allocateOwnerIdentityID(owner);
}

/**
 * Peek at a resource identity only when the current render root has hydration
 * values to probe. Most CSR renders have no payload, so cache that fact once
 * per root instead of walking the Owner tree for every synchronous computed.
 */
export function peekAsyncHydrationResourceID(owner = getOwner()): string | undefined {
  if (isRuntimeServer() || typeof window === "undefined" || !owner) {
    return undefined;
  }

  const root = getRootOwner(owner);
  if (!root || runtimesWithoutHydrationValues.has(root)) return undefined;

  const runtime = ensureRuntime(owner);
  if (!runtime || !hasHydrationValues(runtime.hydrationValues)) {
    runtimesWithoutHydrationValues.add(root);
    return undefined;
  }

  const identityOwner = getOwnerIdentityOwner(owner) ?? owner;
  const identityID = getOwnerIdentityID(identityOwner);
  return identityID === undefined
    ? undefined
    : appendOwnerIdentityID(identityID, identityOwner.nodeCount ?? 0);
}

/** Peek at the next resource identity without reserving its slot. */
export function peekAsyncResourceID(owner = getOwner()): string | undefined {
  const runtime = ensureRuntime(owner);
  if (!owner || !runtime) return undefined;

  if (getActiveResourceScope()?.runtime === runtime) {
    return appendOwnerIdentityID(getActiveResourceScope()!.id, getActiveResourceScope()!.next);
  }

  const identityOwner = getOwnerIdentityOwner(owner) ?? owner;
  const identityID = getOwnerIdentityID(identityOwner);
  return identityID === undefined
    ? undefined
    : appendOwnerIdentityID(identityID, identityOwner.nodeCount ?? 0);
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

  return runWithActiveResourceScope(
    { runtime, id: resourceID, next: 0 },
    callback,
  );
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
    return runWithActiveResourceScope(scope, callback);
  };
}

export function hasAsyncResourceValue(resourceID: string | undefined, owner = getOwner()): boolean {
  if (isRuntimeServer() || resourceID === undefined) return false;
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
  if (isRuntimeServer() || resourceID === undefined) {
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

  const deserialize = getOwnerExecutionScopeValue<
    ((value: unknown) => unknown) | undefined
  >(ASYNC_VALUE_DESERIALIZER_KEY);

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
  if (!isRuntimeServer() || resourceID === undefined) return;
  const runtime = ensureRuntime(owner);
  if (runtime) runtime.values[resourceID] = value;
}

export function getAsyncResourceValues(owner = getOwner()): Record<string, unknown> | undefined {
  return ensureRuntime(owner)?.values;
}
