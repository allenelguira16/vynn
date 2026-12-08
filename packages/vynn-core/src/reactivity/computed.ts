import {
  batch,
  createComputation,
  createComputedNode,
  execute,
  resumeExecution,
  deferDependencyCommit,
  settleDependencyCommit,
  isPromiseLike,
  hasDependency,
  notify,
  runComputation,
  refreshComputationHeight,
  track,
  assertNotInComputedGetter,
} from "./graph";
import { runWithOwnerContext } from "../context/owner-context";
import {
  attachOwnerToNode,
  getOwner,
  runWithOwner,
} from "../life-cycle/owner";
import {
  allocateAsyncResourceID,
  allocateAsyncResourceIDFor,
  peekAsyncResourceID,
  hasAsyncResourceValue,
  readAsyncResourceValue,
  withAsyncHydrationProbe,
  writeAsyncResourceValue,
  getAsyncResourceReadOwner,
  withAsyncResourceReadOwner,
} from "../runtime/async/runtime";
import { bindRuntimeContext } from "../runtime/context";
import { isAsyncGetterFromLazy, registerPromiseFromLazy } from "../runtime/lazy";
import { createAbortControllerSlot, settleAsync } from "./async/resource";
import { isReactiveGenerator, runReactiveGenerator } from "./async/generator";
import { registerPending } from "./async/pending";
import { PendingReadError } from "./async/pending-error";
import { markRef, type ReactiveRef } from "./ref";
import { getActiveActionContext } from "./async/action-context";

export type Computed<T> = ReactiveRef<T>;

type AsyncStream<T> = {
  iterator: AsyncIterator<T>;
  execution: import("./graph").ExecutionContext;
  done: boolean;
  closed: boolean;
  close(): void;
};

function assertAsyncIteratorResult<T>(value: unknown): asserts value is IteratorResult<T> {
  if (value === null || typeof value !== "object") {
    throw new TypeError("[vynn]: AsyncIterator.next() must resolve to an iterator result object.");
  }
}

function getAsyncIterator<T>(value: unknown): AsyncIterator<T> | undefined {
  if (value === null || (typeof value !== "object" && typeof value !== "function")) {
    return undefined;
  }
  const method = (value as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator];
  if (method == null) return undefined;
  if (typeof method !== "function") {
    throw new TypeError("[vynn]: AsyncIterable has a non-callable Symbol.asyncIterator.");
  }
  const iterator = method.call(value) as AsyncIterator<T>;
  if (!iterator || typeof iterator.next !== "function") {
    throw new TypeError("[vynn]: Symbol.asyncIterator() must return an async iterator.");
  }
  return iterator;
}

/**
 * Evaluate a synchronous computed getter against an action's staged inputs
 * without mutating the shared computed node or publishing an intermediate value.
 */
function readComputedInAction<T>(
  getter: (signal: AbortSignal) => unknown,
  owner: ReturnType<typeof getOwner>,
): T {
  const temporary = createComputation(() => {}, 0);
  const controller = new AbortController();

  try {
    const result = execute(temporary, () =>
      runWithOwner(null, () =>
        runWithOwnerContext(owner, () =>
          withAsyncResourceReadOwner(owner, () => getter(controller.signal)),
        ),
      ),
    );

    if (isPromiseLike(result)) {
      void Promise.resolve(result).catch(() => {});
      throw new TypeError(
        "[vynn]: Reading an asynchronous computed value inside action() is not supported. Yield its async input explicitly.",
      );
    }

    if (isReactiveGenerator(result)) {
      try {
        result.return(undefined as never);
      } catch {
        // Close best-effort; the action read itself is already rejected.
      }
      throw new TypeError("[vynn]: Generator-backed computed reads are not supported inside action().");
    }

    const iterator = getAsyncIterator<T>(result);
    if (iterator) {
      try {
        const returned = iterator.return?.();
        if (returned) void Promise.resolve(returned).catch(() => {});
      } catch {
        // Close best-effort; the action read itself is already rejected.
      }
      throw new TypeError("[vynn]: Streaming computed reads are not supported inside action().");
    }

    return result as T;
  } finally {
    controller.abort();
    temporary.dispose();
  }
}

const asyncComputeds = new WeakSet<object>();

export function isAsyncComputed(value: object): boolean {
  return asyncComputeds.has(value);
}

export type ComputedOptions<T> = {
  /** Defaults to Object.is. Set false to notify on every recomputation. */
  equals?: false | ((previous: T, next: T) => boolean);
};

export function $computed<T>(
  getter: (signal: AbortSignal) => Generator<unknown, T, unknown>,
  options?: ComputedOptions<T>,
): Computed<T>;
export function $computed<T>(
  getter: (signal: AbortSignal) => AsyncIterable<T>,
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
  getter: () => AsyncIterable<T>,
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
  getter: (signal: AbortSignal) =>
    | T
    | PromiseLike<T>
    | AsyncIterable<T>
    | Generator<unknown, T, unknown>,
  options?: ComputedOptions<T>,
): Computed<T>;
export function $computed<T>(
  getter: () => PromiseLike<T>,
  options?: ComputedOptions<T>,
): Computed<T>;
export function $computed<T>(
  getter: (signal: AbortSignal) =>
    | T
    | PromiseLike<T>
    | AsyncIterable<T>
    | Generator<unknown, T, unknown>,
  options: ComputedOptions<T> = {},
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
  const hydrationResourceID = lazyGetter ? undefined : peekAsyncResourceID(owner);
  let resourceID: string | undefined;

  let hydrationProbeComplete = false;
  let hydratedValue: { found: boolean; value: T | undefined } | undefined;
  const controllerSlot = createAbortControllerSlot();
  let generatorController: AbortController | undefined;
  let cancelGenerator: (() => void) | undefined;
  let cancelStream: (() => void) | undefined;
  const closeStream = (): void => {
    const close = cancelStream as (() => void) | undefined;
    cancelStream = undefined;
    close?.();
  };
  let updatePending = (_notifyObservers?: boolean) => {};

  let computation!: ReturnType<typeof createComputedNode>;
  const isEqual = (next: T): boolean => {
    if (!computation.hasValue || options.equals === false) return false;
    return (options.equals ?? Object.is)(computation.currentValue as T, next);
  };

  computation = createComputedNode(() => withAsyncResourceReadOwner(owner, () => {
    computation.dirty = false;
    const current = ++computation.version;
    const controller = controllerSlot.start(getter.length > 0);
    generatorController?.abort();
    generatorController = undefined;
    cancelGenerator?.();
    cancelGenerator = undefined;
    closeStream();

    const runInContext = <Value>(callback: () => Value): Value =>
      runWithOwner(null, () =>
        runWithOwnerContext(owner, () => withAsyncResourceReadOwner(owner, callback)),
      );

    let stream: AsyncStream<T> | undefined;
    let streamController: AbortController | undefined;

    const attachStream = (
      iterator: AsyncIterator<T>,
      execution: import("./graph").ExecutionContext,
    ): AsyncStream<T> => {
      const active: AsyncStream<T> = {
        iterator,
        execution,
        done: false,
        closed: false,
        close() {
          if (active.done || active.closed) return;
          active.closed = true;
          if (cancelStream === active.close) cancelStream = undefined;
          try {
            const result = active.iterator.return?.();
            if (result) void Promise.resolve(result).catch(() => {});
          } catch {
            // Iterator teardown must not replace the current computation result.
          }
        },
      };
      stream = active;
      cancelStream = active.close;
      return active;
    };

    const finishStream = (active: AsyncStream<T>): void => {
      active.done = true;
      if (cancelStream === active.close) cancelStream = undefined;
      settleDependencyCommit(active.execution, true);
      if (streamController) {
        controllerSlot.finish(streamController);
        if (generatorController === streamController) generatorController = undefined;
      }
    };

    const commitStreamValue = (next: T): void => {
      batch(() => {
        const changed = computation.pending || computation.hasError || !isEqual(next);
        computation.currentValue = next;
        computation.hasValue = true;
        computation.pendingPromise = undefined;
        computation.error = undefined;
        computation.hasError = false;
        computation.pending = false;
        updatePending();
        refreshComputationHeight(computation);
        if (changed) notify(computation);
      });
    };

    const handleAsyncError = (cause: unknown): void => {
      if (stream && !stream.done) {
        stream.close();
        settleDependencyCommit(stream.execution, false);
        if (streamController) {
          controllerSlot.abortRun(streamController);
          if (generatorController === streamController) generatorController = undefined;
        }
      }
      batch(() => {
        let changed: boolean;
        if (cause instanceof PendingReadError && hasDependency(computation, cause.source)) {
          changed = !computation.pending ||
            computation.pendingPromise !== cause.promise ||
            computation.hasError;
          computation.error = undefined;
          computation.hasError = false;
          computation.pending = true;
          computation.pendingPromise = cause.promise;
        } else {
          changed = !computation.hasError ||
            computation.pending ||
            !Object.is(computation.error, cause);
          computation.error = cause;
          computation.hasError = true;
          computation.pending = false;
          computation.pendingPromise = undefined;
        }
        updatePending();
        if (changed) notify(computation);
      });
    };

    const pumpStream = (active: AsyncStream<T>, runVersion: number): void => {
      const current = (): boolean =>
        runVersion === computation.version && !computation.disposed;
      const pull = (): void => {
        if (!current() || active.done || active.closed) return;
        let step: IteratorResult<T> | PromiseLike<IteratorResult<T>>;
        try {
          step = resumeExecution(active.execution, () =>
            runInContext(() => active.iterator.next()),
          );
        } catch (cause) {
          if (current()) handleAsyncError(cause);
          return;
        }
        void Promise.resolve(step).then(
          bindRuntimeContext(result => {
            if (!current() || active.closed) return;
            try {
              assertAsyncIteratorResult<T>(result);
              if (result.done) {
                finishStream(active);
                return;
              }
              commitStreamValue(result.value);
              pull();
            } catch (cause) {
              if (current()) handleAsyncError(cause);
            }
          }),
          bindRuntimeContext(cause => {
            if (current()) handleAsyncError(cause);
          }),
        ).catch(cause => {
          queueMicrotask(() => { throw cause; });
        });
      };
      pull();
    };

    const executeGetter = (
      signal: AbortSignal,
      runVersion: number,
      onCancel: (cancel: () => void) => void,
      probe: boolean,
      onGenerator?: () => void,
      onAsyncIterable?: () => void,
      executionController?: AbortController,
    ): T | PromiseLike<T> => execute(computation, execution => {
      const result = runInContext(() =>
        probe
          ? withAsyncHydrationProbe(() => getter(signal))
          : getter(signal),
      );
      if (!isReactiveGenerator<T>(result)) {
        const iterator = runInContext(() => getAsyncIterator<T>(result));
        if (!iterator) return result as T | PromiseLike<T>;
        onAsyncIterable?.();
        streamController = executionController;
        deferDependencyCommit(execution);
        const active = attachStream(iterator, execution);
        return Promise.resolve(
          resumeExecution(execution, () =>
            runInContext(() => active.iterator.next()),
          ),
        ).then(bindRuntimeContext(step => {
          assertAsyncIteratorResult<T>(step);
          if (step.done) {
            finishStream(active);
            return undefined as T;
          }
          return step.value;
        }));
      }

      onGenerator?.();

      const generatorRun = runReactiveGenerator(
        result,
        execution,
        runInContext,
        () => runVersion === computation.version && !computation.disposed,
      );
      onCancel(generatorRun.cancel);
      return generatorRun.result;
    });

    let result!: T | PromiseLike<T>;
    try {
      let usedProbeResult = false;

      if (
        !hydrationProbeComplete &&
        !import.meta.env.SSR &&
        !lazyGetter &&
        owner &&
        hasAsyncResourceValue(hydrationResourceID, owner)
      ) {
        const probeController = new AbortController();
        let probeCancel: (() => void) | undefined;
        let probeIsGenerator = false;
        let probeIsAsyncIterable = false;
        let probeResult: T | PromiseLike<T>;

        try {
          probeResult = executeGetter(
            probeController.signal,
            current,
            cancel => {
              probeCancel = cancel;
            },
            true,
            () => {
              probeIsGenerator = true;
            },
            () => {
              probeIsAsyncIterable = true;
            },
            probeController,
          );
        } catch (cause) {
          probeController.abort();

          // A dependency may itself need to hydrate before this getter can
          // reveal whether it returns a Promise. Keep the probe available for
          // the next run rather than assigning this derived value an ID.
          if (!(cause instanceof PendingReadError && hasDependency(computation, cause.source))) {
            hydrationProbeComplete = true;
          }

          throw cause;
        }

        if (isPromiseLike<T>(probeResult)) {
          hydrationProbeComplete = true;

          // Dependencies have already claimed their hydration slots during the
          // probe. Allocate this computed's slot only after those reads.
          resourceID ??= allocateAsyncResourceID(owner);
          const hydrated = readAsyncResourceValue<T>(resourceID, owner);

          if (probeIsGenerator || probeIsAsyncIterable) {
            // Keep the probed generator/stream alive so it can publish its result.
            generatorController = probeController;
            if (probeIsGenerator) cancelGenerator = probeCancel;
            if (hydrated.found) {
              hydratedValue = hydrated;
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
              hydratedValue = hydrated;
              result = hydrated.value as T;
              usedProbeResult = true;
            }
          }
        } else {
          // A synchronous derived getter is its own result. It may have read
          // and consumed an async dependency, but it must not claim that
          // dependency's serialized value as its own.
          hydrationProbeComplete = true;
          if (!probeIsGenerator) probeController.abort();
          result = probeResult as T;
          usedProbeResult = true;
        }
      }

      if (!hydrationProbeComplete && !import.meta.env.SSR && !lazyGetter && owner) {
        // No candidate SSR value exists at the next resource slot. Skip the
        // hydration probe rather than evaluating this getter twice.
        hydrationProbeComplete = true;
      }

      if (!usedProbeResult) {
        result = executeGetter(
          controller?.signal as AbortSignal,
          current,
          cancel => {
            cancelGenerator = cancel;
          },
          false,
          undefined,
          undefined,
          controller,
        );
      }
    } catch (cause) {
      controllerSlot.abortRun(controller);
      closeStream();
      batch(() => {
        let changed: boolean;

        if (
          cause instanceof PendingReadError &&
          hasDependency(computation, cause.source)
        ) {
          changed = !computation.pending || computation.pendingPromise !== cause.promise || computation.hasError;
          computation.error = undefined;
          computation.hasError = false;
          computation.pending = true;
          computation.pendingPromise = cause.promise;
        } else {
          changed = !computation.hasError || computation.pending || !Object.is(computation.error, cause);
          computation.error = cause;
          computation.hasError = true;
          computation.pending = false;
          computation.pendingPromise = undefined;
        }

        updatePending();
        if (changed) notify(computation);
      });
      return;
    }

    let asyncResult: boolean;
    try {
      asyncResult = isPromiseLike<T>(result);
    } catch (cause) {
      controllerSlot.abortRun(controller);
      batch(() => {
        const changed = !computation.hasError || computation.pending || !Object.is(computation.error, cause);
        computation.error = cause;
        computation.hasError = true;
        computation.pending = false;
        computation.pendingPromise = undefined;
        updatePending();
        if (changed) notify(computation);
      });
      return;
    }

    if (hydratedValue?.found) {
      asyncComputeds.add(computed);
      const next = hydratedValue.value as T;
      hydratedValue = undefined;

      if (asyncResult) {
        const promise = Promise.resolve(result as PromiseLike<T>);

        void settleAsync({
          promise,
          isCurrent: () => current === computation.version && !computation.disposed,
          resolve: bindRuntimeContext(nextValue => {
            if (!stream || stream.done || streamController !== controller) {
              controllerSlot.finish(controller);
            }
            if (!stream || stream.done) generatorController = undefined;
            batch(() => {
              const changed = computation.pending || computation.hasError || !isEqual(nextValue as T);
              computation.currentValue = nextValue as T;
              computation.hasValue = true;
              computation.pendingPromise = undefined;
              computation.error = undefined;
              computation.hasError = false;
              computation.pending = false;
              updatePending();
              if (changed) notify(computation);
            });
            if (stream && !stream.done && !stream.closed) pumpStream(stream, current);
          }),
          reject: bindRuntimeContext(cause => {
            controllerSlot.finish(controller);
            generatorController = undefined;
            handleAsyncError(cause);
          }),
        });
      } else {
        controllerSlot.finish(controller);
        generatorController = undefined;
      }

      batch(() => {
        const changed = computation.pending || computation.hasError || !isEqual(next);
        computation.currentValue = next;
        computation.hasValue = true;
        computation.pendingPromise = undefined;
        computation.error = undefined;
        computation.hasError = false;
        computation.pending = false;
        updatePending();
        if (changed) notify(computation);
      });
      return;
    }

    if (asyncResult) {
      if (!lazyGetter && owner && resourceID === undefined) {
        resourceID = allocateAsyncResourceID(owner);
      }
      asyncComputeds.add(computed);
      const promise = Promise.resolve(result as PromiseLike<T>);
      if (lazyGetter) registerPromiseFromLazy(promise);
      const changed = !computation.pending || computation.pendingPromise !== promise || computation.hasError;

      computation.pendingPromise = promise;
      computation.error = undefined;
      computation.hasError = false;
      computation.pending = true;

      void settleAsync({
        promise,
        isCurrent: () => current === computation.version && !computation.disposed,
        resolve: bindRuntimeContext(next => {
          if (!stream || stream.done) {
            controllerSlot.finish(controller);
            generatorController = undefined;
          }
          batch(() => {
            const valueChanged = computation.pending || computation.hasError || !isEqual(next as T);
            computation.currentValue = next as T;
            computation.hasValue = true;
            computation.pendingPromise = undefined;
            computation.error = undefined;
            computation.hasError = false;
            computation.pending = false;
            updatePending();
            if (valueChanged) notify(computation);
          });
          if (stream && !stream.done && !stream.closed) pumpStream(stream, current);
        }),
        reject: bindRuntimeContext(cause => {
          controllerSlot.finish(controller);
          generatorController = undefined;
          handleAsyncError(cause);
        }),
      });

      batch(() => {
        updatePending();
        if (changed) notify(computation);
      });
      return;
    }

    controllerSlot.finish(controller);
    batch(() => {
      const changed = computation.pending || computation.hasError || !isEqual(result as T);
      computation.currentValue = result as T;
      computation.hasValue = true;
      computation.pendingPromise = undefined;
      computation.error = undefined;
      computation.hasError = false;
      computation.pending = false;
      updatePending();
      if (changed) notify(computation);
    });
  }), 0);

  computation.invalidate = () => {
    if (computation.dirty || computation.disposed) return;
    computation.dirty = true;
    computation.run();
  };

  const computed = markRef<typeof computation, T>(computation) as unknown as Computed<T>;
  Object.defineProperty(computed, "value", {
    enumerable: true,
    get() {
      if (computation.disposed) {
        if (!computation.hasValue) {
          throw new Error("[vynn]: Cannot read a computed value after its owner was disposed before initialization.");
        }
        return computation.currentValue as T;
      }
      if (computation.running) {
        throw new Error("Circular computed dependency detected.");
      }

      if (getActiveActionContext()) {
        return readComputedInAction<T>(getter, owner);
      }

      const readerOwner = getAsyncResourceReadOwner();
      const isAsyncResource = asyncComputeds.has(computed);
      const readResourceID = !lazyGetter && isAsyncResource
        ? (resourceID ?? (readerOwner
          ? allocateAsyncResourceIDFor(computed, readerOwner)
          : undefined))
        : undefined;

      // Ownerless resources may have started before hydration established the
      // render runtime. Consume the server snapshot when the first component
      // reads the resource, invalidating any speculative client settlement.
      if (
        owner === null &&
        !import.meta.env.SSR &&
        readResourceID !== undefined &&
        readerOwner &&
        hasAsyncResourceValue(readResourceID, readerOwner)
      ) {
        const hydrated = readAsyncResourceValue<T>(readResourceID, readerOwner);
        if (hydrated.found) {
          const next = hydrated.value as T;
          const changed = computation.pending || computation.hasError || !isEqual(next);
          computation.version++;
          controllerSlot.abort();
          computation.dirty = false;
          computation.currentValue = next;
          computation.hasValue = true;
          computation.pending = false;
          computation.pendingPromise = undefined;
          computation.error = undefined;
          computation.hasError = false;
          updatePending();
          if (changed) notify(computation);
        }
      }

      track(computation);
      if (computation.dirty) runComputation(computation);
      if (computation.hasError) throw computation.error;
      if (computation.pending && computation.pendingPromise) {
        throw new PendingReadError(
          computation.pendingPromise,
          computation,
          !(lazyGetter && import.meta.env.SSR),
        );
      }
      if (!computation.hasValue && computation.pending) {
        throw new Error("Async computation is pending without an associated Promise.");
      }
      if (
        import.meta.env.SSR &&
        readResourceID !== undefined &&
        readerOwner &&
        asyncComputeds.has(computed)
      ) {
        writeAsyncResourceValue(readResourceID, computation.currentValue as T, readerOwner);
      }
      return computation.currentValue as T;
    },
  });

  updatePending = registerPending(
    computed,
    () => computation.pending,
    () => computation.pendingPromise,
    !(lazyGetter && import.meta.env.SSR),
    () => {
      try {
        void computed.value;
      } catch {
        // Pending and failed values remain observable through normal value reads.
      }
      updatePending();
    },
  );

  attachOwnerToNode(computation, owner, () => {
    computation.version++;
    controllerSlot.abort();
    generatorController?.abort();
    generatorController = undefined;
    cancelGenerator?.();
    cancelGenerator = undefined;
    closeStream();
    computation.pending = false;
    computation.pendingPromise = undefined;
    updatePending(false);
  });

  runComputation(computation);

  return computed;
}

export { isPending } from "./async/pending";
