import { getOwner, getOwnerCleanups, runWithOwner } from "../life-cycle/owner";
import {
  allocateAsyncResourceID,
  createAsyncResourceScopeRunner,
} from "../runtime/async/resource-scope";
import {
  getAsyncResourceRegistry,
} from "../runtime/async/registry-bridge";
import {
  batch,
  createComputation,
  execute,
  isPromiseLike,
  hasDependency,
  runComputation,
  node,
  notify,
  track,
  type Source,
  assertNotInComputedGetter,
} from "./graph";
import { PendingReadError } from "./async/pending-error";
import { registerPending } from "./async/pending";
import { markRef } from "./ref";
import { assertSupportedCallback } from "./callback";
import { createStateValue, type State } from "./state-value";

export { createStateValue };
export type { State };

type StateInitializer<T> = (signal: AbortSignal) => T | PromiseLike<T>;

type StateCellHooks<T> = {
  onWrite?: () => void;
  beforeRead?: () => void;
  onRead?: (value: T) => void;
};

type StateCell<T> = {
  state: State<T>;
  fail: (error: unknown) => void;
  setPending: (promise: Promise<unknown>) => void;
  getPendingPromise: () => Promise<unknown> | undefined;
  resolve: (value: T) => void;
  setHooks: (hooks: StateCellHooks<T>) => void;
};

type AsyncStateRuntime = {
  version: number;
  controller?: AbortController;
  disposed: boolean;
  runner?: () => void;
};

function cell<T>(
  initial: T,
  initialized = true,
): StateCell<T> {
  const source: Source = node();
  let value = initial;
  let hasValue = initialized;
  let error: unknown;
  let hasError = false;
  let pendingPromise: Promise<unknown> | undefined;
  let onWrite = () => {};
  let beforeRead = () => {};
  let onRead = (_value: T) => {};

  const setValue = (next: T, manual: boolean) => {
    const changed = hasError || !hasValue || pendingPromise !== undefined || !Object.is(value, next);
    if (!changed) return;

    value = next;
    hasValue = true;
    error = undefined;
    hasError = false;
    pendingPromise = undefined;

    batch(() => {
      if (manual) onWrite();
      notify(source);
    });
  };

  const state = markRef<{ value: T }, T>(
    {
      get value() {
        beforeRead();
        track(source);
        if (hasError) throw error;
        if (pendingPromise) throw new PendingReadError(pendingPromise, source);
        onRead(value);
        return value;
      },
      set value(next: T) {
        setValue(next, true);
      },
    },
    true,
  ) as State<T>;

  return {
    state,
    setHooks(hooks) {
      if (hooks.onWrite) onWrite = hooks.onWrite;
      if (hooks.beforeRead) beforeRead = hooks.beforeRead;
      if (hooks.onRead) onRead = hooks.onRead;
    },
    setPending(promise) {
      if (pendingPromise === promise) return;
      pendingPromise = promise;
      notify(source);
    },
    getPendingPromise() {
      return pendingPromise;
    },
    resolve(next) {
      setValue(next, false);
    },
    fail(cause) {
      error = cause;
      hasError = true;
      pendingPromise = undefined;
      notify(source);
    },
  };
}

/**
 * Creates a plain state cell for an already-evaluated value.
 * Function and Promise values are stored as-is.
 */
export function $state<T>(initializer: (signal: AbortSignal) => T | PromiseLike<T>): State<T>;
export function $state<T>(initializer: () => PromiseLike<T>): State<T>;
export function $state<T>(initializer: () => T): State<T>;
export function $state<T>(initializer: () => T | PromiseLike<T>): State<T>;
export function $state<T>(initial?: T): State<T>;
export function $state<T>(input?: T | StateInitializer<T>): State<T> {
  assertNotInComputedGetter("$state");

  if (typeof input !== "function") {
    return createStateValue(input as T);
  }

  assertSupportedCallback(input, "$state");

  const owner = getOwner();
  if (owner?.disposed) {
    throw new Error("[vynn]: Cannot create state inside a disposed owner.");
  }

  const resourceID = allocateAsyncResourceID();
  const runResourceScope = createAsyncResourceScopeRunner(resourceID, owner);
  const cellValue = cell<T>(undefined as T, false);
  const state = cellValue.state;
  const status: { pending: boolean } = { pending: false };
  let updatePending = (_notifyObservers?: boolean) => {};
  let runtime: AsyncStateRuntime | undefined;
  let ownerCleanup: (() => void) | undefined;

  const releaseOwnerCleanup = () => {
    if (!owner || !ownerCleanup) return;
    const cleanups = owner.cleanups;
    if (cleanups) {
      const index = cleanups.indexOf(ownerCleanup);
      if (index !== -1) cleanups.splice(index, 1);
    }
    ownerCleanup = undefined;
  };

  const disposeResource = () => {
    if (!runtime || runtime.disposed) return;
    runtime.version++;
    runtime.controller?.abort();
    runtime.controller = undefined;
    status.pending = false;
    runtime.disposed = true;
    updatePending(false);
    computation.dispose();
    releaseOwnerCleanup();
  };

  const onWrite = () => {
    if (!runtime || runtime.disposed) return;

    runtime.version++;
    runtime.controller?.abort();
    runtime.controller = undefined;

    if (status.pending) {
      status.pending = false;
      updatePending();
    }

    if (computation.dependencies === undefined) {
      runtime.disposed = true;
      computation.dispose();
      releaseOwnerCleanup();
    }
  };

  cellValue.setHooks({ onWrite });

  updatePending = registerPending(
    state,
    () => status.pending,
    cellValue.getPendingPromise,
    true,
    () => {
      try {
        void state.value;
      } catch {
        // Pending and failed values remain observable through normal value reads.
      }
      updatePending();
    },
  );

  let runBeforeAsyncModule = () => {};
  const computation = createComputation(() => {
    if (runtime?.runner) runtime.runner();
    else runBeforeAsyncModule();
  }, 0);

  const executeInitializer = (
    signal: AbortSignal,
    probe = false,
  ): T | PromiseLike<T> => execute(computation, () => {
    const previousPriority = computation.priority;
    computation.priority = 1;

    try {
      return runWithOwner(owner, () => runResourceScope(() => {
        const registry = getAsyncResourceRegistry();
        const initialize = () => (input as StateInitializer<T>)(signal);
        return probe && registry
          ? registry.withAsyncHydrationProbe(initialize)
          : initialize();
      }));
    } finally {
      computation.priority = previousPriority;
    }
  });

  const registerOwnerCleanup = () => {
    if (!owner || ownerCleanup) return;

    ownerCleanup = () => disposeResource();
    getOwnerCleanups(owner).push(ownerCleanup);
  };

  const stopIfUnobserved = () => {
    if (!runtime || runtime.disposed || computation.dependencies !== undefined) return;
    runtime.version++;
    runtime.controller?.abort();
    runtime.controller = undefined;
    status.pending = false;
    runtime.disposed = true;
    updatePending(false);
    computation.dispose();
    releaseOwnerCleanup();
  };

  const setPending = (promise: Promise<unknown>) => {
    status.pending = true;
    cellValue.setPending(promise);
    updatePending();
  };

  const failBeforeAsyncModule = (
    cause: unknown,
    controller: AbortController | undefined,
    current: number,
  ) => {
    if (!runtime || runtime.disposed || current !== runtime.version) return;
    if (runtime.controller === controller) runtime.controller = undefined;

    if (cause instanceof PendingReadError && hasDependency(computation, cause.source)) {
      setPending(cause.promise);
      return;
    }

    controller?.abort();
    cellValue.fail(cause);
    status.pending = false;
    updatePending();
    stopIfUnobserved();
  };

  const settleBeforeAsyncModule = (
    result: T | PromiseLike<T>,
    controller: AbortController | undefined,
    current: number,
  ) => {
    let asyncResult: boolean;
    try {
      asyncResult = isPromiseLike<T>(result);
    } catch (cause) {
      failBeforeAsyncModule(cause, controller, current);
      return;
    }

    if (!asyncResult) {
      if (runtime && runtime.controller === controller) runtime.controller = undefined;
      cellValue.resolve(result as T);
      status.pending = false;
      updatePending();
      stopIfUnobserved();
      return;
    }

    const promise = Promise.resolve(result as PromiseLike<T>);
    setPending(promise);

    void promise.then(
      value => {
        if (!runtime || runtime.disposed || current !== runtime.version) return;
        if (runtime.controller === controller) runtime.controller = undefined;
        cellValue.resolve(value);
        status.pending = false;
        updatePending();
        stopIfUnobserved();
      },
      cause => failBeforeAsyncModule(cause, controller, current),
    );
  };

  const waitForBeforeAsyncModule = (promise: Promise<unknown>) => {
    if (!runtime || runtime.disposed) return;
    const current = ++runtime.version;
    runtime.controller?.abort();
    runtime.controller = undefined;
    setPending(promise);

    void Promise.resolve(promise).then(
      () => {
        if (runtime && !runtime.disposed && current === runtime.version) {
          runComputation(computation);
        }
      },
      cause => failBeforeAsyncModule(cause, undefined, current),
    );
  };

  runBeforeAsyncModule = () => {
    if (!runtime || runtime.disposed) return;

    const current = ++runtime.version;
    runtime.controller?.abort();
    const controller = input.length > 0 ? new AbortController() : undefined;
    runtime.controller = controller;

    let result: T | PromiseLike<T>;
    try {
      result = executeInitializer(controller?.signal as AbortSignal);
    } catch (cause) {
      if (cause instanceof PendingReadError) {
        if (runtime.controller === controller) runtime.controller = undefined;
        controller?.abort();

        if (hasDependency(computation, cause.source)) setPending(cause.promise);
        else waitForBeforeAsyncModule(cause.promise);
        return;
      }

      failBeforeAsyncModule(cause, controller, current);
      return;
    }

    settleBeforeAsyncModule(result, controller, current);
  };

  const attachAsyncRuntime = (hydrated = false) => {
    if (!runtime || runtime.disposed) return;

    registerOwnerCleanup();
    void import("./state-async").then(({ attachAsyncState }) => {
      attachAsyncState({
        input: input as StateInitializer<T>,
        owner,
        resourceID,
        computation,
        cell: cellValue,
        runtime: runtime as AsyncStateRuntime,
        status,
        updatePending,
        executeInitializer,
        stopIfUnobserved,
        hydrated,
      });
    }).catch(cause => {
      if (!runtime || runtime.disposed) return;
      runtime.version++;
      runtime.controller?.abort();
      runtime.controller = undefined;
      cellValue.fail(cause);
      status.pending = false;
      updatePending();
      runtime.disposed = true;
      computation.dispose();
      releaseOwnerCleanup();
    });
  };

  // The hydration entrypoint installs this registry before creating the app.
  // Consume an existing snapshot synchronously so the first read is available.
  const registry = getAsyncResourceRegistry();
  if (
    !import.meta.env.SSR &&
    resourceID !== undefined &&
    registry?.hasAsyncResourceValue(resourceID, owner)
  ) {
    const hydrated = registry.readAsyncResourceValue<T>(resourceID, owner);

    if (hydrated.found) {
      const controller = new AbortController();
      runtime = {
        version: 1,
        controller,
        disposed: false,
      };
      computation.priority = 0;
      cellValue.resolve(hydrated.value as T);

      try {
        const probeResult = executeInitializer(controller.signal, true);
        if (isPromiseLike<T>(probeResult)) {
          void Promise.resolve(probeResult).catch(() => {});
        }
      } catch {
        // The serialized value remains authoritative if the probe suspends.
      }

      controller.abort();
      runtime.controller = undefined;
      attachAsyncRuntime(true);
      return state;
    }
  }

  const initialController = input.length > 0 ? new AbortController() : undefined;
  runtime = {
    version: 1,
    controller: initialController,
    disposed: false,
  };

  let initialResult: T | PromiseLike<T> | undefined;
  let initialError: unknown;
  let hasInitialError = false;

  try {
    initialResult = executeInitializer(initialController?.signal as AbortSignal);
  } catch (cause) {
    hasInitialError = true;
    initialError = cause;
  }

  let asyncResult = false;
  if (!hasInitialError) {
    try {
      asyncResult = isPromiseLike<T>(initialResult);
    } catch (cause) {
      hasInitialError = true;
      initialError = cause;
    }
  }

  if (!asyncResult && !hasInitialError) {
    runtime.controller = undefined;
    cellValue.resolve(initialResult as T);
    computation.dispose();
    runtime.disposed = true;
    return state;
  }

  registerOwnerCleanup();

  if (hasInitialError) {
    if (!(initialError instanceof PendingReadError)) {
      initialController?.abort();
      runtime.controller = undefined;
      cellValue.fail(initialError);
      status.pending = false;
      updatePending();
      runtime.disposed = true;
      computation.dispose();
      releaseOwnerCleanup();
      return state;
    }

    initialController?.abort();
    runtime.controller = undefined;
    if (hasDependency(computation, initialError.source)) {
      setPending(initialError.promise);
    } else {
      waitForBeforeAsyncModule(initialError.promise);
    }
  } else {
    settleBeforeAsyncModule(
      initialResult as T | PromiseLike<T>,
      initialController,
      runtime.version,
    );
  }

  attachAsyncRuntime();

  return state;
}
