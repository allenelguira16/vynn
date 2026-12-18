import {
  batch,
  createComputedComputation,
  executeInitialComputation,
  execute,
  isPromiseLike,
  hasDependency,
  notify,
  runComputation,
  track,
  assertNotInComputedGetter,
  getActiveComputedOwnerScope,
  type Computation,
  type ExecutionContext,
  type Source,
} from "./graph";
import {
  bindOwner,
  getOwner,
  runWithOwner,
  setOwnerDisposeCallback,
  type Owner,
} from "../life-cycle/owner";
import {
  getExplicitOwnerContextScope,
  runWithComputedOwnerScopes,
  setActiveComputedOwnerResolver,
} from "../life-cycle/owner-context-scope";
import {
  allocateAsyncResourceID,
  allocateAsyncResourceIDFor,
  peekAsyncHydrationResourceID,
  hasAsyncResourceValue,
  readAsyncResourceValue,
  withAsyncHydrationProbe,
  writeAsyncResourceValue,
  getAsyncResourceReadOwner,
} from "../resource/registry";
import { isAsyncGetterFromLazy, registerPromiseFromLazy } from "../components/lazy-metadata";
import {
  createAbortControllerSlot,
  settleAsync,
  type AbortControllerSlot,
} from "./async/resource";
import { isReactiveGenerator, runReactiveGenerator } from "./async/generator";
import {
  registerComputedPending,
  updatePendingRecord,
  type ComputedPendingState,
} from "./async/pending";
import { PendingReadError } from "./async/pending-error";
import { REF, type ReactiveRef } from "./ref";

export type Computed<T> = ReactiveRef<T>;

// Let Provider/resource scopes consult the active graph computation lazily.
setActiveComputedOwnerResolver(getActiveComputedOwnerScope);

const asyncComputeds = new WeakSet<object>();

export function isAsyncComputed(value: object): boolean {
  return asyncComputeds.has(value);
}

export type ComputedOptions<T> = {
  /** Defaults to Object.is. Set false to notify on every recomputation. */
  equals?: false | ((previous: T, next: T) => boolean);
};

type ComputedNode<T> = Computation & Source & Computed<T> & {
  /** Original context scope captured when this computed was created. */
  contextOwner?: Owner | null;
  hasContextOwner?: boolean;
  /** Retained only for async continuations that outlive their parent Owner. */
  computedOwner?: Owner | null;
  getter: (signal: AbortSignal) => T | PromiseLike<T> | Generator<unknown, T, unknown>;
  lazyGetter: boolean;
  hydrationResourceID?: string;
  resourceID?: string;
  computedValue: T | undefined;
  hasValue: boolean;
  pending: boolean;
  pendingPromise?: Promise<unknown>;
  computedError?: unknown;
  hasError: boolean;
  version: number;
  hydrationProbeComplete: boolean;
  hydratedValue?: { found: boolean; value: T | undefined };
  controllerSlot?: AbortControllerSlot;
  generatorController?: AbortController;
  cancelGenerator?: () => void;
  hydrationProbeIsGenerator?: boolean;
  hydrationProbeCancel?: () => void;
  computedOptions?: ComputedOptions<T>;
};

function getComputedOwner<T>(computation: ComputedNode<T>): Owner | null {
  return computation.parent ?? computation.computedOwner ?? null;
}

function clearComputedContextOwner(owner: Owner): void {
  const computation = owner as ComputedNode<unknown>;
  delete computation.contextOwner;
  delete computation.hasContextOwner;
}

/**
 * Ownerless computeds can start synchronous and turn asynchronous after a
 * dependency change. Install their hydration refresh only when that async
 * transition first occurs, rather than allocating it for every ownerless sync
 * computed at creation.
 */
function ensureOwnerlessComputedRefresh<T>(computation: ComputedNode<T>): void {
  if (getComputedOwner(computation) !== null) return;

  const state = computation as ComputedPendingState;
  if (state.refresh) return;

  state.refresh = () => {
    try {
      void computation.value;
    } catch {
      // Pending and failed values remain observable through normal value reads.
    }
    updatePendingRecord(
      state,
      computation.pending,
      computation.pendingPromise,
    );
  };
}

function isComputedValueEqual<T>(
  hasValue: boolean,
  previous: T | undefined,
  next: T,
  options?: ComputedOptions<T>,
): boolean {
  if (!hasValue || options?.equals === false) return false;
  return (options?.equals ?? Object.is)(previous as T, next);
}

let activeComputedExecution: ComputedNode<unknown> | undefined;
let activeComputedSignal: AbortSignal | undefined;
let activeComputedHydrationProbe = false;

function invokeActiveComputedGetterRaw(): unknown {
  const computation = activeComputedExecution!;
  return computation.getter(activeComputedSignal as AbortSignal);
}

function invokeActiveComputedGetter(): unknown {
  return activeComputedHydrationProbe
    ? withAsyncHydrationProbe(invokeActiveComputedGetterRaw)
    : invokeActiveComputedGetterRaw();
}

function invokeActiveComputedWithOwnerScopes(): unknown {
  const computation = activeComputedExecution!;
  const owner = getComputedOwner(computation);
  return runWithComputedOwnerScopes(
    owner,
    computation,
    invokeActiveComputedGetter,
    computation.hasContextOwner ? computation.contextOwner! : owner,
  );
}

/** Static execute callback shared by every computed instance. */
function executeActiveComputedGetter<T>(
  execution: ExecutionContext,
): T | PromiseLike<T> {
  const computation = activeComputedExecution as ComputedNode<T>;
  // ComputedComputationNode.run already enters a null-Owner scope before this
  // callback. Do not repeat the same context check around ordinary getters.
  const result = invokeActiveComputedWithOwnerScopes();

  if (
    result === null ||
    typeof result !== "object" ||
    !isReactiveGenerator<T>(result)
  ) {
    return result as T | PromiseLike<T>;
  }

  // Generator support is uncommon. Only this continuation path needs to look
  // up and explicitly restore the captured Owner between yields.
  const owner = getComputedOwner(computation);
  const contextOwner = computation.hasContextOwner ? computation.contextOwner! : owner;
  const runInContext = <Value>(callback: () => Value): Value => {
    const run = () => runWithComputedOwnerScopes(owner, computation, callback, contextOwner);
    return getOwner() === null ? run() : runWithOwner(null, run);
  };

  const runVersion = computation.version;
  if (owner) computation.computedOwner = owner;
  const generatorRun = runReactiveGenerator(
    result,
    execution,
    runInContext,
    () => runVersion === computation.version && !computation.disposed,
  );

  if (activeComputedHydrationProbe) {
    computation.hydrationProbeIsGenerator = true;
    computation.hydrationProbeCancel = generatorRun.cancel;
  } else {
    computation.cancelGenerator = generatorRun.cancel;
  }

  return generatorRun.result;
}

/**
 * Execute a computed through a shared callback. The temporary module scope is
 * stack-safe for nested computed reads and is restored before async continuations
 * run; generator continuations explicitly resume their captured execution.
 */
function executeComputedGetter<T>(
  computation: ComputedNode<T>,
  signal: AbortSignal | undefined,
  probe: boolean,
): T | PromiseLike<T> {
  // The common top-level sync path starts with default signal/probe slots.
  // Save only the active computation instead of rewriting all three globals.
  if (
    computation.runID === 0 &&
    activeComputedExecution === undefined &&
    activeComputedSignal === undefined &&
    !activeComputedHydrationProbe &&
    signal === undefined &&
    !probe
  ) {
    activeComputedExecution = computation as ComputedNode<unknown>;
    try {
      return executeInitialComputation(computation, executeActiveComputedGetter<T>);
    } finally {
      activeComputedExecution = undefined;
    }
  }

  const previousComputation = activeComputedExecution;
  const previousSignal = activeComputedSignal;
  const previousProbe = activeComputedHydrationProbe;

  activeComputedExecution = computation as ComputedNode<unknown>;
  activeComputedSignal = signal;
  activeComputedHydrationProbe = probe;

  try {
    return computation.runID === 0
      ? executeInitialComputation(computation, executeActiveComputedGetter<T>)
      : execute(computation, executeActiveComputedGetter<T>, true);
  } finally {
    activeComputedExecution = previousComputation;
    activeComputedSignal = previousSignal;
    activeComputedHydrationProbe = previousProbe;
  }
}

function readHydrationProbeState<T>(
  computation: ComputedNode<T>,
): [boolean, (() => void) | undefined] {
  return [
    computation.hydrationProbeIsGenerator === true,
    computation.hydrationProbeCancel,
  ];
}

function runComputed<T>(this: ComputedNode<T>): void {
  const pendingState = this as ComputedPendingState;
  const fastInitialPath =
    this.version === 0 &&
    this.controllerSlot === undefined &&
    this.hydrationProbeComplete &&
    !this.lazyGetter &&
    this.hydrationResourceID === undefined;

    this.dirty = false;
    const current = ++this.version;
    const controller = fastInitialPath ? undefined : this.controllerSlot?.start(true);

    // A newly constructed computed has no previous generator run to cancel.
    // Keep the abort/cancel checks only for actual recomputations.
    if (current > 1) {
      if (this.generatorController) {
        this.generatorController.abort();
        this.generatorController = undefined;
      }
      if (this.cancelGenerator) {
        this.cancelGenerator();
        this.cancelGenerator = undefined;
      }
    }

    let result!: T | PromiseLike<T>;
    try {
      if (fastInitialPath) {
        result = executeComputedGetter(this, undefined, false);
      } else {
        let usedProbeResult = false;

        if (
          !this.hydrationProbeComplete &&
          !import.meta.env.SSR &&
          !this.lazyGetter &&
          getComputedOwner(this) &&
          hasAsyncResourceValue(this.hydrationResourceID, getComputedOwner(this))
        ) {
          const probeController = new AbortController();
          let probeCancel: (() => void) | undefined;
          let probeIsGenerator = false;
          let probeResult: T | PromiseLike<T>;

          this.hydrationProbeIsGenerator = false;
          delete this.hydrationProbeCancel;

          try {
            probeResult = executeComputedGetter(this, probeController.signal, true);
            [probeIsGenerator, probeCancel] = readHydrationProbeState(this);
          } catch (cause) {
            delete this.hydrationProbeIsGenerator;
            delete this.hydrationProbeCancel;
            probeController.abort();

            // A dependency may itself need to hydrate before this getter can
            // reveal whether it returns a Promise. Keep the probe available for
            // the next run rather than assigning this derived value an ID.
            if (!(cause instanceof PendingReadError && hasDependency(this, cause.source))) {
              this.hydrationProbeComplete = true;
            }

            throw cause;
          }

          delete this.hydrationProbeIsGenerator;
          delete this.hydrationProbeCancel;

          if (isPromiseLike<T>(probeResult)) {
            if (this.parent && this.computedOwner === undefined) {
              this.computedOwner = this.parent;
            }
            this.hydrationProbeComplete = true;

            // Dependencies have already claimed their hydration slots during the
            // probe. Allocate this computed's slot only after those reads.
            this.resourceID ??= allocateAsyncResourceID(getComputedOwner(this));
            const hydrated = readAsyncResourceValue<T>(this.resourceID, getComputedOwner(this));

            if (probeIsGenerator) {
              // Generator execution starts only after the fake-async wrapper has
              // restored native APIs. Keep the real run alive so reads after
              // yield become dependencies, while the SSR value remains readable.
              this.generatorController = probeController;
              this.cancelGenerator = probeCancel;
              if (hydrated.found) {
                this.hydratedValue = hydrated;
                result = probeResult;
                usedProbeResult = true;
              } else {
                result = probeResult;
                usedProbeResult = true;
              }
            } else {
              // Ordinary async getters retain the existing fake-async probe:
              // their async side effects are performed only by the live run.
              void Promise.resolve(probeResult).catch(() => {});
              probeController.abort();
              probeCancel?.();

              if (hydrated.found) {
                this.hydratedValue = hydrated;
                result = hydrated.value as T;
                usedProbeResult = true;
              }
            }
          } else {
            // A synchronous derived getter is its own result. It may have read
            // and consumed an async dependency, but it must not claim that
            // dependency's serialized value as its own.
            this.hydrationProbeComplete = true;
            if (!probeIsGenerator) probeController.abort();
            result = probeResult as T;
            usedProbeResult = true;
          }
        }

        if (!this.hydrationProbeComplete && !import.meta.env.SSR && !this.lazyGetter && getComputedOwner(this)) {
          // No candidate SSR value exists at the next resource slot. Skip the
          // hydration probe rather than evaluating this getter twice.
          this.hydrationProbeComplete = true;
        }

        if (!usedProbeResult) {
          result = executeComputedGetter(
            this,
            controller?.signal,
            false,
          );
        }
      }
    } catch (cause) {
      this.controllerSlot?.abortRun(controller);
      batch(() => {
        let changed: boolean;

        if (
          cause instanceof PendingReadError &&
          hasDependency(this, cause.source)
        ) {
          this.onDispose ??= () => {
            this.version++;
            this.controllerSlot?.abort();
            this.generatorController?.abort();
            this.generatorController = undefined;
            this.cancelGenerator?.();
            this.cancelGenerator = undefined;
            this.pending = false;
            this.pendingPromise = undefined;
            updatePendingRecord(pendingState, this.pending, this.pendingPromise, false);
          };
          changed = !this.pending || this.pendingPromise !== cause.promise || this.hasError;
          this.computedError = undefined;
          this.hasError = false;
          this.pending = true;
          this.pendingPromise = cause.promise;
        } else {
          changed = !this.hasError || this.pending || !Object.is(this.computedError, cause);
          this.computedError = cause;
          this.hasError = true;
          this.pending = false;
          this.pendingPromise = undefined;
        }

        updatePendingRecord(pendingState, this.pending, this.pendingPromise);
        if (changed) notify(this);
      });
      return;
    }

    // The first ordinary synchronous computed has no prior value or async
    // state to reconcile. Publish primitives without entering the general
    // hydration/thenable state machine.
    if (
      fastInitialPath &&
      (result === null ||
        (typeof result !== "object" && typeof result !== "function"))
    ) {
      this.computedValue = result as T;
      this.hasValue = true;
      return;
    }

    // Other paths can also return primitives, but may need state reconciliation.
    if (
      (result === null ||
        (typeof result !== "object" && typeof result !== "function")) &&
      !this.hydratedValue &&
      !this.hasValue &&
      !this.pending &&
      !this.hasError &&
      this.pendingPromise === undefined
    ) {
      this.controllerSlot?.finish(controller);
      this.computedValue = result as T;
      this.hasValue = true;
      return;
    }

    let asyncResult = false;
    if (
      result !== null &&
      (typeof result === "object" || typeof result === "function")
    ) {
      try {
        asyncResult = isPromiseLike<T>(result);
      } catch (cause) {
        this.controllerSlot?.abortRun(controller);
        batch(() => {
          const changed = !this.hasError || this.pending || !Object.is(this.computedError, cause);
          this.computedError = cause;
          this.hasError = true;
          this.pending = false;
          this.pendingPromise = undefined;
          updatePendingRecord(pendingState, this.pending, this.pendingPromise);
          if (changed) notify(this);
        });
        return;
      }
    }

    if (asyncResult) {
      this.onDispose ??= () => {
        this.version++;
        this.controllerSlot?.abort();
        this.generatorController?.abort();
        this.generatorController = undefined;
        this.cancelGenerator?.();
        this.cancelGenerator = undefined;
        this.pending = false;
        this.pendingPromise = undefined;
        updatePendingRecord(pendingState, this.pending, this.pendingPromise, false);
      };
    }

    if (this.hydratedValue?.found) {
      asyncComputeds.add(this);
      ensureOwnerlessComputedRefresh(this);
      const next = this.hydratedValue.value as T;
      this.hydratedValue = undefined;

      if (asyncResult) {
        const promise = Promise.resolve(result as PromiseLike<T>);

        void settleAsync({
          promise,
          isCurrent: () => current === this.version && !this.disposed,
          resolve: bindOwner(nextValue => batch(() => {
            this.controllerSlot?.finish(controller);
            this.generatorController = undefined;

            const changed = this.pending || this.hasError || !isComputedValueEqual(this.hasValue, this.computedValue, nextValue as T, this.computedOptions);
            this.computedValue = nextValue as T;
            this.hasValue = true;
            this.pendingPromise = undefined;
            this.computedError = undefined;
            this.hasError = false;
            this.pending = false;
            updatePendingRecord(pendingState, this.pending, this.pendingPromise);
            if (changed) notify(this);
          })),
          reject: bindOwner(cause => batch(() => {
            this.controllerSlot?.finish(controller);
            this.generatorController = undefined;

            const changed = !this.hasError || this.pending || !Object.is(this.computedError, cause);
            this.computedError = cause;
            this.hasError = true;
            this.pending = false;
            this.pendingPromise = undefined;
            updatePendingRecord(pendingState, this.pending, this.pendingPromise);
            if (changed) notify(this);
          })),
        });
      } else {
        this.controllerSlot?.finish(controller);
        this.generatorController = undefined;
      }

      batch(() => {
        const changed = this.pending || this.hasError || !isComputedValueEqual(this.hasValue, this.computedValue, next, this.computedOptions);
        this.computedValue = next;
        this.hasValue = true;
        this.pendingPromise = undefined;
        this.computedError = undefined;
        this.hasError = false;
        this.pending = false;
        updatePendingRecord(pendingState, this.pending, this.pendingPromise);
        if (changed) notify(this);
      });
      return;
    }

    if (asyncResult) {
      if (this.parent && this.computedOwner === undefined) {
        this.computedOwner = this.parent;
      }
      if (!this.lazyGetter && getComputedOwner(this) && this.resourceID === undefined) {
        this.resourceID = allocateAsyncResourceID(getComputedOwner(this));
      }
      asyncComputeds.add(this);
      ensureOwnerlessComputedRefresh(this);
      const promise = Promise.resolve(result as PromiseLike<T>);
      if (this.lazyGetter) registerPromiseFromLazy(promise);
      const changed = !this.pending || this.pendingPromise !== promise || this.hasError;

      this.pendingPromise = promise;
      this.computedError = undefined;
      this.hasError = false;
      this.pending = true;

      void settleAsync({
        promise,
        isCurrent: () => current === this.version && !this.disposed,
        resolve: bindOwner(next => batch(() => {
          this.controllerSlot?.finish(controller);
          this.generatorController = undefined;
          const valueChanged = this.pending || this.hasError || !isComputedValueEqual(this.hasValue, this.computedValue, next as T, this.computedOptions);
          this.computedValue = next as T;
          this.hasValue = true;
          this.pendingPromise = undefined;
          this.computedError = undefined;
          this.hasError = false;
          this.pending = false;
          updatePendingRecord(pendingState, this.pending, this.pendingPromise);
          if (valueChanged) notify(this);
        })),
        reject: bindOwner(cause => batch(() => {
          this.controllerSlot?.finish(controller);
          this.generatorController = undefined;
          let errorChanged: boolean;

          if (
            cause instanceof PendingReadError &&
            hasDependency(this, cause.source)
          ) {
            errorChanged = !this.pending || this.pendingPromise !== cause.promise || this.hasError;
            this.computedError = undefined;
            this.hasError = false;
            this.pending = true;
            this.pendingPromise = cause.promise;
          } else {
            errorChanged = !this.hasError || this.pending || !Object.is(this.computedError, cause);
            this.computedError = cause;
            this.hasError = true;
            this.pending = false;
            this.pendingPromise = undefined;
          }

          updatePendingRecord(pendingState, this.pending, this.pendingPromise);
          if (errorChanged) notify(this);
        })),
      });

      batch(() => {
        updatePendingRecord(pendingState, this.pending, this.pendingPromise);
        if (changed) notify(this);
      });
      return;
    }

    this.controllerSlot?.finish(controller);

    // A computed cannot have consumers until $computed() returns. Publish its
    // first synchronous value directly instead of batching and notifying an
    // empty subscriber list.
    if (!this.hasValue && !this.pending && !this.hasError && this.pendingPromise === undefined) {
      this.computedValue = result as T;
      this.hasValue = true;
      return;
    }

    batch(() => {
      const changed = this.pending || this.hasError || !isComputedValueEqual(this.hasValue, this.computedValue, result as T, this.computedOptions);
      this.computedValue = result as T;
      this.hasValue = true;
      this.pendingPromise = undefined;
      this.computedError = undefined;
      this.hasError = false;
      this.pending = false;
      updatePendingRecord(pendingState, this.pending, this.pendingPromise);
      if (changed) notify(this);
    });

}

function readComputedValue<T>(this: ComputedNode<T>): T {
  const pendingState = this as ComputedPendingState;

      if (this.disposed) {
        if (!this.hasValue) {
          throw new Error("[vynn]: Cannot read a computed value after its owner was disposed before initialization.");
        }
        return this.computedValue as T;
      }
      if (this.running) {
        throw new Error("Circular computed dependency detected.");
      }

      // A resolved synchronous computed has no hydration/resource work. Track
      // it and return before resolving the async resource Owner on every read.
      if (
        this.hasValue &&
        !this.dirty &&
        !this.pending &&
        !this.hasError &&
        !asyncComputeds.has(this)
      ) {
        track(this);
        return this.computedValue as T;
      }

      const readerOwner = getAsyncResourceReadOwner();
      const isAsyncResource = asyncComputeds.has(this);
      const readResourceID = !this.lazyGetter && isAsyncResource
        ? (this.resourceID ?? (readerOwner
          ? allocateAsyncResourceIDFor(this, readerOwner)
          : undefined))
        : undefined;

      // Ownerless resources may have started before hydration established the
      // render runtime. Consume the server snapshot when the first component
      // reads the resource, invalidating any speculative client settlement.
      if (
        getComputedOwner(this) === null &&
        !import.meta.env.SSR &&
        readResourceID !== undefined &&
        readerOwner &&
        hasAsyncResourceValue(readResourceID, readerOwner)
      ) {
        const hydrated = readAsyncResourceValue<T>(readResourceID, readerOwner);
        if (hydrated.found) {
          const next = hydrated.value as T;
          const changed = this.pending || this.hasError || !isComputedValueEqual(this.hasValue, this.computedValue, next, this.computedOptions);
          this.version++;
          this.controllerSlot?.abort();
          this.dirty = false;
          this.computedValue = next;
          this.hasValue = true;
          this.pending = false;
          this.pendingPromise = undefined;
          this.computedError = undefined;
          this.hasError = false;
          updatePendingRecord(pendingState, this.pending, this.pendingPromise);
          if (changed) notify(this);
        }
      }

      track(this);
      if (this.dirty) runComputation(this);
      if (this.hasError) throw this.computedError;
      if (this.pending && this.pendingPromise) {
        throw new PendingReadError(
          this.pendingPromise,
          this,
          !(this.lazyGetter && import.meta.env.SSR),
        );
      }
      if (!this.hasValue && this.pending) {
        throw new Error("Async computation is pending without an associated Promise.");
      }
      if (
        import.meta.env.SSR &&
        readResourceID !== undefined &&
        readerOwner &&
        asyncComputeds.has(this)
      ) {
        writeAsyncResourceValue(readResourceID, this.computedValue, readerOwner);
      }
      return this.computedValue as T;
}

const COMPUTED_VALUE_PROPERTY_DESCRIPTOR: PropertyDescriptor = {
  configurable: true,
  enumerable: true,
  get: readComputedValue,
};
const COMPUTED_REF_PROPERTY_DESCRIPTOR: PropertyDescriptor = {
  value: true,
};

export function $computed<T>(
  getter: (signal: AbortSignal) => Generator<unknown, T, unknown>,
  options?: ComputedOptions<T>,
): Computed<T>;
export function $computed<T>(
  getter: (signal: AbortSignal) => PromiseLike<T>,
  options?: ComputedOptions<T>,
): Computed<T>;
export function $computed<T>(
  getter: (signal: AbortSignal) => T,
  options?: ComputedOptions<T>,
): Computed<T>;
export function $computed<T>(
  getter: () => Generator<unknown, T, unknown>,
  options?: ComputedOptions<T>,
): Computed<T>;
export function $computed<T>(
  getter: () => T,
  options?: ComputedOptions<T>,
): Computed<T>;
export function $computed<T>(
  getter: (signal: AbortSignal) => T | PromiseLike<T> | Generator<unknown, T, unknown>,
  options?: ComputedOptions<T>,
): Computed<T>;
export function $computed<T>(
  getter: () => PromiseLike<T>,
  options?: ComputedOptions<T>,
): Computed<T>;
export function $computed<T>(
  getter: (signal: AbortSignal) => T | PromiseLike<T> | Generator<unknown, T, unknown>,
  options?: ComputedOptions<T>,
): Computed<T> {
  assertNotInComputedGetter("$computed");

  if (typeof getter !== "function") {
    throw new TypeError("[vynn]: $computed() requires a getter function.");
  }

  const owner = getOwner();
  if (owner?.disposed) {
    throw new Error("[vynn]: Cannot create a computed value inside a disposed owner.");
  }

  const lazyGetter = isAsyncGetterFromLazy(getter);
  const hydrationResourceID =
    lazyGetter ||
    import.meta.env.SSR ||
    typeof window === "undefined" ||
    owner === null
      ? undefined
      : peekAsyncHydrationResourceID(owner);
  const controllerSlot = getter.length > 0 ? createAbortControllerSlot() : undefined;


  const computation = createComputedComputation(
    runComputed as () => void,
    owner,
    true,
  ) as ComputedNode<T>;

  computation.getter = getter;

  const explicitContextOwner = getExplicitOwnerContextScope();
  if (explicitContextOwner !== undefined) {
    computation.contextOwner = explicitContextOwner;
    computation.hasContextOwner = true;
    setOwnerDisposeCallback(computation, clearComputedContextOwner, false);
  }

  // The shared prototype supplies the common false/empty defaults. Materialize
  // only the uncommon true/async state on this instance.
  if (lazyGetter) computation.lazyGetter = true;
  if (hydrationResourceID !== undefined) {
    computation.hydrationResourceID = hydrationResourceID;
    computation.hydrationProbeComplete = false;
  }
  if (controllerSlot) computation.controllerSlot = controllerSlot;
  if (options !== undefined) computation.computedOptions = options;

  const computed = computation as ComputedNode<T> & Computed<T>;
  // Keep the public ref shape exact while avoiding the bulk descriptor
  // helper on every computed construction.
  Object.defineProperty(computed, "value", COMPUTED_VALUE_PROPERTY_DESCRIPTOR);
  Object.defineProperty(computed, REF, COMPUTED_REF_PROPERTY_DESCRIPTOR);

  const registerBoundary = !(lazyGetter && import.meta.env.SSR);
  // Owner-backed synchronous computed refs are self-identifying and have no
  // pending state to register yet. Ownerless values still need pending metadata,
  // while their hydration refresh is installed lazily by the first async run.
  if (owner === null || !registerBoundary) {
    registerComputedPending(
      computed,
      computation,
      computation.pending,
      computation.pendingPromise,
      registerBoundary,
    );
  }

  // The graph node is also its lifecycle node and was linked directly to its
  // parent when created. Async values install cancellation only if necessary.
  runComputation(computation);

  return computed;
}

export { isPending } from "./async/pending";
