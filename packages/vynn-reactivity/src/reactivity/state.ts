import { isReactiveServer } from "../integrations";
import { bindOwner, getOwner, getOwnerChildren, runWithOwner } from "../life-cycle/owner";
import {
  allocateAsyncResourceID,
  allocateAsyncResourceIDFor,
  hasAsyncResourceValue,
  readAsyncResourceValue,
  createAsyncResourceScopeRunner,
  writeAsyncResourceValue,
  getAsyncResourceReadOwner,
} from "../integrations";
import {
  batch,
  createComputation,
  execute,
  hasDependency,
  isPromiseLike,
  node,
  notify,
  runComputation,
  track,
  type Source,
  assertNotInComputedGetter,
} from "./graph";
import {
  createAbortControllerSlot,
  NO_ABORT_CONTROLLER_SLOT,
  settleAsync,
} from "./async/resource";
import { isReactiveGenerator, runReactiveGenerator } from "./async/generator";
import { PendingReadError } from "./async/pending-error";
import { registerPending } from "./async/pending";
import { REF, WRITABLE_REF, markRef, type WritableReactiveRef } from "./ref";

export type State<T> = WritableReactiveRef<T>;
type StateInitializer<T> = (
  signal: AbortSignal,
) => T | PromiseLike<T> | Generator<unknown, T, unknown>;

function cell<T>(
  initial: T,
  initialized = true,
  onWrite: () => void = () => {},
  beforeRead: () => void = () => {},
  onRead: (value: T) => void = () => {},
): {
  state: State<T>;
  fail: (error: unknown) => void;
  setPending: (promise: Promise<unknown>) => void;
  getPendingPromise: () => Promise<unknown> | undefined;
  resolve: (value: T) => void;
} {
  const source: Source = node();
  let value = initial;
  let hasValue = initialized;
  let error: unknown;
  let hasError = false;
  let pendingPromise: Promise<unknown> | undefined;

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
    setPending(promise) {
      if (pendingPromise === promise) return;
      pendingPromise = promise;
      notify(source);
    },
    getPendingPromise() {
      return pendingPromise;
    },
    resolve(value) {
      setValue(value, false);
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
 * Synchronous state cells share accessor implementations through a prototype.
 * Keeping the current value on the Source avoids allocating getter/setter
 * closures for every state instance.
 */
class StateValueSource<T> {
  declare readonly [REF]: T;
  declare readonly [WRITABLE_REF]: true;

  #current: T;

  constructor(value: T) {
    this.#current = value;

    // Keep the public accessor own/enumerable and the ref brands
    // non-enumerable, while reusing the shared class accessors. Installing the
    // descriptors directly avoids allocating a temporary descriptor map for
    // every synchronous state cell.
    Object.defineProperty(this, "value", STATE_VALUE_PROPERTY_DESCRIPTOR);
  }

  get value(): T {
    track(this as unknown as Source);
    return this.#current;
  }

  set value(next: T) {
    if (Object.is(this.#current, next)) return;
    this.#current = next;
    notify(this as unknown as Source);
  }
}

// Ref brands are immutable and checked with the `in` operator. Keep them
// on the shared prototype instead of allocating two symbol properties on
// every synchronous state cell.
Object.defineProperties(StateValueSource.prototype, {
  [REF]: { value: true },
  [WRITABLE_REF]: { value: true },
});

const stateValueAccessors = Object.getOwnPropertyDescriptor(
  StateValueSource.prototype,
  "value",
)!;

const STATE_VALUE_PROPERTY_DESCRIPTOR: PropertyDescriptor = {
  configurable: true,
  enumerable: true,
  get: stateValueAccessors.get,
  set: stateValueAccessors.set,
};

/**
 * Creates a plain synchronous state cell for an already-evaluated value.
 *
 * Function values are stored as-is. This is the fast path for $state() when
 * its argument is already a value rather than an initializer.
 */
export function createStateValue<T>(value: T): State<T> {
  // List item/index cells are always synchronous values. Avoid constructing
  // the async-capable cell state machine and its pending/error closures.
  // The state object is also its graph Source, avoiding a second allocation.
  return new StateValueSource(value) as unknown as State<T>;
}

export function $state<T>(initializer: StateInitializer<T>): State<T>;
export function $state<T>(initializer: () => PromiseLike<T>): State<T>;
export function $state<T>(initializer: () => T): State<T>;
export function $state<T>(initializer: () => T | PromiseLike<T>): State<T>;
export function $state<T>(initial?: T): State<T>;
export function $state<T>(
  input?: T | StateInitializer<T>,
): State<T> {
  assertNotInComputedGetter("$state");

  if (typeof input !== "function") return createStateValue(input as T);

  return createAsyncState(input as StateInitializer<T>);
}

function createAsyncState<T>(input: StateInitializer<T>): State<T> {
  const owner = getOwner();
  if (owner?.disposed) {
    throw new Error("[vynn]: Cannot create state inside a disposed owner.");
  }

  const resourceID = allocateAsyncResourceID();
  const controllerSlot = input.length > 0
    ? createAbortControllerSlot()
    : NO_ABORT_CONTROLLER_SLOT;
  let pending = false;
  let asyncResource = false;
  let hydrationRead = false;
  let resourceReadOwner: ReturnType<typeof getOwner> = null;
  let resourceReadID: string | undefined;
  let version = 0;
  let updatePending = (_notifyObservers?: boolean) => {};
  let ownerCleanup: (() => void) | undefined;
  let resolveState = (_value: T) => {};
  let reactive = false;
  let generatorController: AbortController | undefined;
  let cancelGenerator: (() => void) | undefined;
  let computation: ReturnType<typeof createComputation> | undefined;

  const disposeComputation = () => {
    generatorController?.abort();
    generatorController = undefined;
    cancelGenerator?.();
    cancelGenerator = undefined;
    if (!computation) return;
    computation.onDispose = undefined;
    computation.dispose();
    computation = undefined;
  };

  const releaseOwnerCleanup = () => {
    ownerCleanup = undefined;
  };

  const registerOwnerCleanup = () => {
    if (!owner || ownerCleanup || !computation) return;

    ownerCleanup = () => {
      version++;
      controllerSlot.abort();
      generatorController?.abort();
      generatorController = undefined;
      cancelGenerator?.();
      cancelGenerator = undefined;
      pending = false;
      updatePending(false);
      computation = undefined;
      ownerCleanup = undefined;
    };
    computation.onDispose = ownerCleanup;
    getOwnerChildren(owner).push(computation);
  };

  const cellValue = cell<T>(
    undefined as T,
    false,
    () => {
      version++;
      controllerSlot.abort();
      generatorController?.abort();
      generatorController = undefined;
      cancelGenerator?.();
      cancelGenerator = undefined;
      if (pending) {
        pending = false;
        updatePending();
      }
      // Keep an async initializer alive when it has reactive dependencies.
      // A manual write replaces the current value and invalidates in-flight work,
      // but a later dependency change should still be able to refresh the resource.
      if (computation?.dependencies === undefined) {
        disposeComputation();
        releaseOwnerCleanup();
      }
    },
    () => {
      resourceReadOwner = getAsyncResourceReadOwner();
      resourceReadID = undefined;
      if (!asyncResource || !resourceReadOwner) return;

      resourceReadID = resourceID ?? allocateAsyncResourceIDFor(state, resourceReadOwner);

      if (
        !isReactiveServer() &&
        owner === null &&
        !hydrationRead &&
        resourceReadID !== undefined &&
        hasAsyncResourceValue(resourceReadID, resourceReadOwner)
      ) {
        const hydrated = readAsyncResourceValue<T>(resourceReadID, resourceReadOwner);
        if (hydrated.found) {
          hydrationRead = true;
          version++;
          controllerSlot.abort();
          pending = false;
          resolveState(hydrated.value as T);
          updatePending();
        }
      }
    },
    value => {
      if (
        isReactiveServer() &&
        asyncResource &&
        resourceReadID !== undefined &&
        resourceReadOwner
      ) {
        writeAsyncResourceValue(resourceReadID, value, resourceReadOwner);
      }
    },
  );
  const state = cellValue.state;
  const { fail, setPending, getPendingPromise, resolve } = cellValue;
  resolveState = resolve;

  updatePending = registerPending(
    state,
    () => pending,
    getPendingPromise,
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

  const stopIfUnobserved = (): void => {
    if (computation?.dependencies !== undefined) return;
    disposeComputation();
    releaseOwnerCleanup();
  };

  const executeInitializer = (
    signal: AbortSignal,
    current: number,
    onGenerator?: () => void,
  ): T | PromiseLike<T> => {
    const activeComputation = computation;
    if (!activeComputation) {
      throw new Error("[vynn]: Cannot execute a disposed async state initializer.");
    }

    const runResourceScope = createAsyncResourceScopeRunner(resourceID, owner);
    const runInInitializerContext = <Value>(callback: () => Value): Value => {
      const previousPriority = activeComputation.priority;
      activeComputation.priority = 1;

      try {
        return runWithOwner(owner, () => runResourceScope(callback));
      } finally {
        activeComputation.priority = previousPriority;
      }
    };

    return execute(activeComputation, execution =>
      runInInitializerContext(() => {
        const result = (input as StateInitializer<T>)(signal);
        if (!isReactiveGenerator<T>(result)) return result;

        onGenerator?.();
        const generatorRun = runReactiveGenerator(
          result,
          execution,
          runInInitializerContext,
          () => current === version && !activeComputation.disposed,
        );
        cancelGenerator = generatorRun.cancel;
        return generatorRun.result;
      }),
    );
  };

  const waitFor = (promise: Promise<unknown>): void => {
    asyncResource = true;
    reactive = true;
    if (computation) computation.priority = 0;
    controllerSlot.abort();
    registerOwnerCleanup();
    const current = ++version;

    batch(() => {
      setPending(promise);
      pending = true;
      updatePending();
    });

    void settleAsync({
      promise,
      isCurrent: () => current === version && !!computation && !computation.disposed,
      resolve: bindOwner(() => {
        if (computation) runComputation(computation);
      }),
      reject: bindOwner(cause => {
        if (cause instanceof PendingReadError && computation && hasDependency(computation, cause.source)) {
          batch(() => {
            setPending(cause.promise);
            pending = true;
            updatePending();
          });
          return;
        }

        runWithOwner(owner, () => batch(() => {
          fail(cause);
          pending = false;
          updatePending();
          stopIfUnobserved();
        }));
      }),
    });
  };

  const start = (): void => {
    const activeComputation = computation;
    if (!activeComputation || activeComputation.disposed) return;

    const current = ++version;
    const controller = controllerSlot.start(input.length > 0);
    generatorController?.abort();
    generatorController = undefined;
    cancelGenerator?.();
    cancelGenerator = undefined;

    let result: T | PromiseLike<T>;
    try {
      result = executeInitializer(controller?.signal as AbortSignal, current);
    } catch (cause) {
      controllerSlot.abortRun(controller);

      if (cause instanceof PendingReadError) {
        if (hasDependency(activeComputation, cause.source)) {
          asyncResource = true;
          reactive = true;
          activeComputation.priority = 0;
          registerOwnerCleanup();

          batch(() => {
            setPending(cause.promise);
            pending = true;
            updatePending();
          });
        } else {
          waitFor(cause.promise);
        }
        return;
      }

      batch(() => {
        fail(cause);
        pending = false;
        updatePending();
      });
      if (reactive) stopIfUnobserved();
      else {
        disposeComputation();
        releaseOwnerCleanup();
      }
      return;
    }

    let asyncResult: boolean;
    try {
      asyncResult = isPromiseLike<T>(result);
    } catch (cause) {
      controllerSlot.abortRun(controller);
      batch(() => {
        fail(cause);
        pending = false;
        updatePending();
      });
      if (reactive) stopIfUnobserved();
      else {
        disposeComputation();
        releaseOwnerCleanup();
      }
      return;
    }

    if (!asyncResult) {
      controllerSlot.finish(controller);

      batch(() => {
        resolve(result as T);
        pending = false;
        updatePending();
      });

      if (reactive) {
        stopIfUnobserved();
      } else {
        // A synchronous initializer remains a one-shot initializer. Its
        // reads are deliberately not retained as reactive dependencies.
        disposeComputation();
        releaseOwnerCleanup();
      }
      return;
    }

    asyncResource = true;
    reactive = true;
    activeComputation.priority = 0;

    const promise = Promise.resolve(result as PromiseLike<T>);
    registerOwnerCleanup();
    batch(() => {
      setPending(promise);
      pending = true;
      updatePending();
    });

    void settleAsync({
      promise,
      isCurrent: () => current === version && !activeComputation.disposed,
      resolve: bindOwner(value => runWithOwner(owner, () => batch(() => {
        controllerSlot.finish(controller);
        resolve(value as T);
        pending = false;
        updatePending();
        stopIfUnobserved();
      }))),
      reject: bindOwner(cause => {
        if (cause instanceof PendingReadError && hasDependency(activeComputation, cause.source)) {
          controllerSlot.finish(controller);
          batch(() => {
            setPending(cause.promise);
            pending = true;
            updatePending();
          });
          return;
        }

        runWithOwner(owner, () => batch(() => {
          controllerSlot.finish(controller);
          fail(cause);
          pending = false;
          updatePending();
          stopIfUnobserved();
        }));
      }),
    });
  };

  const initialComputation = createComputation(start, 0, owner ?? undefined, false, false);
  computation = initialComputation;

  // Recreate nested resource slots without repeating async side effects,
  // then use the server's resolved one-shot value. The probe also collects
  // synchronous dependencies so a hydrated async state can refresh later.
  if (
    !isReactiveServer() &&
    resourceID !== undefined &&
    hasAsyncResourceValue(resourceID, owner)
  ) {
    const hydrated = readAsyncResourceValue<T>(resourceID, owner);

    if (hydrated.found) {
      asyncResource = true;
      reactive = true;
      const probeController = new AbortController();
      let probeIsGenerator = false;
      let probeResult: T | PromiseLike<T>;

      try {
        probeResult = executeInitializer(
          probeController.signal,
          version,
          () => {
            probeIsGenerator = true;
          },
        );
      } catch {
        // The serialized result remains authoritative if probing suspends.
        probeController.abort();
        cancelGenerator?.();
        cancelGenerator = undefined;

        if (computation) computation.priority = 0;
        registerOwnerCleanup();
        resolve(hydrated.value as T);
        stopIfUnobserved();
        return state;
      }

      if (computation) computation.priority = 0;
      registerOwnerCleanup();
      resolve(hydrated.value as T);

      if (probeIsGenerator && isPromiseLike<T>(probeResult)) {
        // Do not stop at the first yield. The live generator must resume so
        // later reads become dependencies, while the SSR snapshot stays usable.
        generatorController = probeController;
        const promise = Promise.resolve(probeResult);
        const current = version;

        void settleAsync({
          promise,
          isCurrent: () =>
            current === version &&
            !!computation &&
            !computation.disposed,
          resolve: bindOwner(value => runWithOwner(owner, () => batch(() => {
            generatorController = undefined;
            resolve(value);
            pending = false;
            updatePending();
            stopIfUnobserved();
          }))),
          reject: bindOwner(cause => runWithOwner(owner, () => batch(() => {
            generatorController = undefined;
            fail(cause);
            pending = false;
            updatePending();
            stopIfUnobserved();
          }))),
        });

        return state;
      }

      probeController.abort();
      cancelGenerator?.();
      cancelGenerator = undefined;
      stopIfUnobserved();
      return state;
    }
  }

  runComputation(initialComputation);
  return state;
}
