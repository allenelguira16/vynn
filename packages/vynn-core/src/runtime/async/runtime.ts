import { ASYNC_DATA_SSR_KEY } from "../../const";
import { getOwner, type Owner } from "../../life-cycle/owner";
import { resetAsyncResourceIDs } from "./resource-scope";
import { setAsyncResourceRegistry } from "./registry-bridge";

export {
  allocateAsyncResourceID,
  allocateAsyncResourceIDFor,
  createAsyncResourceScopeRunner,
  peekAsyncResourceID,
  withAsyncResourceScope,
} from "./resource-scope";
export {
  getAsyncResourceReadOwner,
  withAsyncResourceReadOwner,
} from "./resource-owner";

export type ResourceValue<T = unknown> = {
  found: boolean;
  value: T | undefined;
};

type AsyncRuntime = {
  values: Record<string, unknown>;
  hydrationValues: Record<string, unknown>;
};

const runtimes = new WeakMap<Owner, AsyncRuntime>();
let deserialize: ((value: unknown) => unknown) | undefined;
let hydrationProbe: (<T>(callback: () => T) => T) | undefined;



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
    };
    runtimes.set(root, runtime);
  }

  return runtime;
}

/** Register the serialization functions used by the optional async resource bridge. */
export function registerAsyncResourceRegistry(): void {
  setAsyncResourceRegistry({
    hasAsyncResourceValue,
    readAsyncResourceValue,
    writeAsyncResourceValue,
    withAsyncHydrationProbe,
  });
}

/** Start one request-local resource registry for the current render root. */
export function initializeAsyncRuntime(): void {
  registerAsyncResourceRegistry();
  const root = getRootOwner(getOwner());
  if (!root) return;

  const hydrationValues = readHydrationPayload();
  resetAsyncResourceIDs(root);
  runtimes.set(root, {
    values: Object.create(null),
    hydrationValues,
  });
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

