import { getOwner } from "./owner";
import {
  assertNotInComputedGetter,
  batch,
  createComputation,
  notify,
  track,
  type Computation,
  type Source,
  runWithComputation,
} from "./graph";
import {
  isPromiseLike,
  isReactiveGenerator,
  runReactiveGenerator,
  type ReactiveGeneratorRun,
  PendingReadError,
  registerPending,
  reportPendingRead,
} from "./async";
import { markRef, type ReactiveRef } from "./ref";
import {
  allocateResourceID,
  createResourceScopeRunner,
  readResourceValue,
  writeResourceValue,
} from "./resource-runtime";

export type Computed<T> = ReactiveRef<T>;
export type ComputedOptions<T> = {
  equals?: false | ((previous: T, next: T) => boolean);
};
export type ComputedGetter<T> = (signal: AbortSignal) => T | PromiseLike<T> | Generator<unknown, T, unknown>;

function createComputed<T>(
  getter: ComputedGetter<T>,
  options: ComputedOptions<T>,
): Computed<T> {
  const parent = getOwner();
  if (parent?.disposed || parent?.disposing) {
    throw new Error("[vynn/reactivity]: Cannot create a computed value inside a disposed Owner.");
  }

  const valueSource: Source = {};
  const pendingSource: Source = {};
  let current: T | undefined;
  let hasValue = false;
  let pending = false;
  let error: unknown;
  let hasError = false;
  let promise: Promise<unknown> | undefined;
  let version = 0;
  let controller: AbortController | undefined;
  let cancelGenerator: (() => void) | undefined;
  let hasHydratedValue = false;
  const resourceIdentity = {};
  const resourceID = allocateResourceID(resourceIdentity);
  let computation!: Computation;

  const initialResourceScope = createResourceScopeRunner(resourceID);
  const hydrated = initialResourceScope(() => readResourceValue<T>(resourceID));
  if (hydrated.found) {
    current = hydrated.value;
    hasValue = true;
    hasHydratedValue = true;
  }

  const updatePending = (nextPromise: Promise<unknown>) => {
    const changed = !pending || promise !== nextPromise;
    pending = true;
    promise = nextPromise;
    if (changed) batch(() => {
      notify(pendingSource);
      notify(valueSource);
    });
  };

  const finish = (
    run: number,
    value: T,
    failed = false,
    cause?: unknown,
    runInResourceScope: <Value>(callback: () => Value) => Value = callback => callback(),
    shouldWriteResource = false,
  ) => {
    if (run !== version || computation?.disposed || computation?.disposing) return;
    const changed = pending || hasError || !hasValue ||
      (!failed && (options.equals === false || !(options.equals ?? Object.is)(current as T, value)));
    pending = false;
    promise = undefined;
    controller = undefined;
    if (failed) {
      error = cause;
      hasError = true;
      hasHydratedValue = false;
    } else {
      current = value;
      hasValue = true;
      error = undefined;
      hasError = false;
      hasHydratedValue = false;
      if (shouldWriteResource && resourceID !== undefined) {
        runInResourceScope(() => writeResourceValue(resourceID, value));
      }
    }
    if (changed) batch(() => {
      notify(valueSource);
      notify(pendingSource);
    });
  };

  computation = createComputation(() => {
    controller?.abort();
    controller = undefined;
    cancelGenerator?.();
    cancelGenerator = undefined;
    const run = ++version;
    const resourceScope = createResourceScopeRunner(resourceID);
    const runInResourceScope = <Value>(callback: () => Value): Value =>
      resourceScope(callback);
    let result: T | PromiseLike<T> | Generator<unknown, T, unknown>;

    try {
      result = runInResourceScope(() => {
        if (getter.length > 0) {
          controller = new AbortController();
          return getter(controller.signal);
        }
        return getter(undefined as never);
      });
    } catch (cause) {
      if (cause instanceof PendingReadError) {
        updatePending(cause.promise);
        return;
      }
      finish(run, undefined as T, true, cause, runInResourceScope);
      return;
    }

    let promiseLike: boolean;
    try {
      promiseLike = isPromiseLike<T>(result);
    } catch (cause) {
      finish(run, undefined as T, true, cause, runInResourceScope);
      return;
    }

    if (isReactiveGenerator<T>(result)) {
      let runner: ReactiveGeneratorRun<T>;
      try {
        runner = runReactiveGenerator(
          result,
          (callback, shouldTrack) => runInResourceScope(() =>
            computation
              ? runWithComputation(computation, callback, shouldTrack)
              : callback(),
          ),
          () => run === version && !computation?.disposed && !computation?.disposing,
        );
      } catch (cause) {
        finish(run, undefined as T, true, cause, runInResourceScope);
        return;
      }
      cancelGenerator = runner.pending ? runner.cancel : undefined;
      if (!runner.pending) {
        finish(run, runner.value as T, false, undefined, runInResourceScope);
      } else {
        updatePending(runner.promise);
        void runner.promise.then(
          value => {
            if (run === version) cancelGenerator = undefined;
            finish(run, value, false, undefined, runInResourceScope, true);
          },
          cause => {
            if (run === version) cancelGenerator = undefined;
            finish(run, undefined as T, true, cause, runInResourceScope);
          },
        );
      }
    } else if (promiseLike) {
      const currentPromise = Promise.resolve(result);
      updatePending(currentPromise);
      void currentPromise.then(
        value => finish(run, value, false, undefined, runInResourceScope, true),
        cause => finish(run, undefined as T, true, cause, runInResourceScope),
      );
    } else {
      finish(run, result as T, false, undefined, runInResourceScope);
    }
  }, 0, { ownerless: true, equals: false });

  const graphDispose = computation.onDispose;
  computation.onDispose = () => {
    graphDispose?.();
    version++;
    controller?.abort();
    controller = undefined;
    cancelGenerator?.();
    cancelGenerator = undefined;
    promise = undefined;
  };

  const computed = markRef({
    get value(): T {
      track(valueSource);
      if (pending && promise && !hasHydratedValue) {
        reportPendingRead(promise);
        throw new PendingReadError(promise, valueSource);
      }
      if (hasError) throw error;
      if (!hasValue) throw new Error("[vynn/reactivity]: Computed value has no value.");
      return current as T;
    },
  }) as Computed<T>;

  registerPending(computed, pendingSource, () => pending, () => promise);
  return computed;
}

export function $computed<T>(getter: ComputedGetter<T>, options?: ComputedOptions<T>): Computed<T>;
export function $computed<T>(getter: () => T | PromiseLike<T> | Generator<unknown, T, unknown>, options?: ComputedOptions<T>): Computed<T>;
export function $computed<T>(
  getter: (() => T | PromiseLike<T>) | ComputedGetter<T>,
  options: ComputedOptions<T> = {},
): Computed<T> {
  assertNotInComputedGetter("$computed");
  if (typeof getter !== "function") {
    throw new TypeError("[vynn/reactivity]: $computed() requires a getter function.");
  }
  return createComputed(getter as ComputedGetter<T>, options);
}
