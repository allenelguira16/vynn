export type ResourceValue<T = unknown> = {
  found: boolean;
  value: T | undefined;
};

export type ResourceRuntimeAdapter =
  | {
      mode: "server";
      write(id: string, value: unknown): void;
    }
  | {
      mode: "client";
      read(id: string): ResourceValue;
      probe?<T>(callback: () => T): T;
    }
  | {
      mode: "none";
    };

type RuntimeState = {
  resourceIDs: WeakMap<object, string>;
  nextRootSlot: number;
};

type ResourceScope = {
  runtime: ResourceRuntimeAdapter;
  id: string;
  next: number;
};

const runtimeStates = new WeakMap<ResourceRuntimeAdapter, RuntimeState>();
let activeRuntime: ResourceRuntimeAdapter | undefined;
let activeScope: ResourceScope | undefined;

function stateFor(runtime: ResourceRuntimeAdapter): RuntimeState {
  let state = runtimeStates.get(runtime);
  if (!state) {
    state = {
      resourceIDs: new WeakMap(),
      nextRootSlot: 0,
    };
    runtimeStates.set(runtime, state);
  }
  return state;
}

function runInScope<T>(scope: ResourceScope, callback: () => T): T {
  const previousRuntime = activeRuntime;
  const previousScope = activeScope;
  activeRuntime = scope.runtime;
  activeScope = scope;
  try {
    return callback();
  } finally {
    activeScope = previousScope;
    activeRuntime = previousRuntime;
  }
}

/** Enter one request/render-local adapter. Adapters must not be shared across requests. */
export function withResourceRuntime<T>(
  runtime: ResourceRuntimeAdapter,
  callback: () => T,
): T {
  const previousRuntime = activeRuntime;
  const previousScope = activeScope;
  activeRuntime = runtime;
  activeScope = undefined;
  try {
    return callback();
  } finally {
    activeScope = previousScope;
    activeRuntime = previousRuntime;
  }
}

/** Enter a stable render-owner identity scope supplied by the renderer. */
export function withResourceScope<T>(
  id: string,
  callback: () => T,
): T {
  const runtime = activeRuntime;
  if (!runtime) return callback();
  return runInScope({ runtime, id, next: 0 }, callback);
}

/**
 * Capture one child-resource sequence. Re-entering the returned runner
 * preserves its slot counter across generator yields.
 */
export function createResourceScopeRunner(
  id: string | undefined,
  runtime = activeRuntime,
): <T>(callback: () => T) => T {
  if (!runtime || id === undefined) return callback => callback();
  const scope: ResourceScope = { runtime, id, next: 0 };
  return callback => runInScope(scope, callback);
}

/**
 * Allocate an identity in the active render scope. Object resources are
 * memoized per runtime so a module-level singleton never retains an ID from
 * another request.
 */
export function allocateResourceID(resource?: object): string | undefined {
  const runtime = activeRuntime;
  if (!runtime) return undefined;

  const state = stateFor(runtime);
  if (resource) {
    const existing = state.resourceIDs.get(resource);
    if (existing !== undefined) return existing;
  }

  const id = activeScope?.runtime === runtime
    ? `${activeScope.id}.${(activeScope.next++).toString(36)}`
    : `root.${(state.nextRootSlot++).toString(36)}`;

  if (resource) state.resourceIDs.set(resource, id);
  return id;
}

/** Read a hydration snapshot only when running under a client adapter. */
export function readResourceValue<T = unknown>(
  id: string | undefined,
): ResourceValue<T> {
  const runtime = activeRuntime;
  if (!runtime || runtime.mode !== "client" || id === undefined) {
    return { found: false, value: undefined };
  }

  return runtime.read(id) as ResourceValue<T>;
}

/** Record a resolved value only when running under a server adapter. */
export function writeResourceValue(
  id: string | undefined,
  value: unknown,
): void {
  const runtime = activeRuntime;
  if (!runtime || runtime.mode !== "server" || id === undefined) return;
  runtime.write(id, value);
}

/** Run an optional platform-provided dependency probe during hydration. */
export function probeResource<T>(callback: () => T): T {
  const runtime = activeRuntime;
  return runtime?.mode === "client" && runtime.probe
    ? runtime.probe(callback)
    : callback();
}

/** Inspect the currently active adapter; this is intended for internal integration only. */
export function getResourceRuntime(): ResourceRuntimeAdapter | undefined {
  return activeRuntime;
}
