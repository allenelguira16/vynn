import { getOwner, runWithOwner } from "./owner";
import { assertNotInComputedGetter, batch, createComputation, notify, runWithComputation, track, type Computation, type Source } from "./graph";
import {
  isPromiseLike,
  isReactiveGenerator,
  runReactiveGenerator,
  type ReactiveGeneratorRun,
  PendingReadError,
  registerPending,
  reportPendingRead,
} from "./async";
import { WRITABLE_REF, markRef, type WritableReactiveRef } from "./ref";
import {
  allocateResourceID,
  createResourceScopeRunner,
  readResourceValue,
  writeResourceValue,
} from "./resource-runtime";

export type State<T> = WritableReactiveRef<T>;
export type StateInitializer<T> = (signal: AbortSignal) => T | PromiseLike<T> | Generator<unknown, T, unknown>;

export function createStateValue<T>(initial: T): State<T> {
  let current = initial;
  const source: Source = {};
  return markRef({
    get value(): T {
      track(source);
      return current;
    },
    set value(next: T) {
      if (Object.is(current, next)) return;
      current = next;
      batch(() => notify(source));
    },
  }, true) as State<T>;
}

function createAsyncState<T>(initializer: StateInitializer<T>): State<T> {
  const owner = getOwner();
  if (owner?.disposed || owner?.disposing) {
    throw new Error("[vynn/reactivity]: Cannot create state inside a disposed Owner.");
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
  let resourceID: string | undefined;
  let runInResourceScope: <Value>(callback: () => Value) => Value = callback => callback();
  let shouldWriteResource = false;
  let hasHydratedValue = false;
  let computation: Computation | undefined;

  const cancelActiveRun = (): void => {
    version++;
    controller?.abort();
    controller = undefined;
    cancelGenerator?.();
    cancelGenerator = undefined;
    promise = undefined;
  };

  const setPending = (next: Promise<unknown>): void => {
    const changed = !pending || promise !== next;
    pending = true;
    promise = next;
    if (changed) {
      batch(() => {
        notify(pendingSource);
        notify(valueSource);
      });
    }
  };

  const settle = (run: number, value: T, failed = false, cause?: unknown): void => {
    if (
      run !== version ||
      owner?.disposed ||
      owner?.disposing ||
      computation?.disposed ||
      computation?.disposing
    ) return;

    const changed = pending || hasError || !hasValue ||
      (!failed && !Object.is(current, value));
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

    if (changed) {
      batch(() => {
        notify(valueSource);
        notify(pendingSource);
      });
    }
  };

  const state = markRef({
    get value(): T {
      track(valueSource);
      if (pending && promise && !hasHydratedValue) {
        reportPendingRead(promise);
        throw new PendingReadError(promise, valueSource);
      }
      if (hasError) throw error;
      if (!hasValue) throw new Error("[vynn/reactivity]: State has no value.");
      return current as T;
    },
    set value(next: T) {
      // A direct write wins over the in-flight request, while preserving the
      // initializer's dependencies for future source changes.
      cancelActiveRun();
      const changed = pending || hasError || !hasValue || !Object.is(current, next);
      current = next;
      hasValue = true;
      pending = false;
      error = undefined;
      hasError = false;
      hasHydratedValue = false;
      if (resourceID !== undefined) {
        shouldWriteResource = true;
        runInResourceScope(() => writeResourceValue(resourceID, next));
      }
      if (changed) {
        batch(() => {
          notify(valueSource);
          notify(pendingSource);
        });
      }
    },
  }, true) as State<T>;

  registerPending(state, pendingSource, () => pending && !hasHydratedValue, () => promise);
  resourceID = allocateResourceID(state);
  runInResourceScope = createResourceScopeRunner(resourceID);
  const hydrated = runInResourceScope(() => readResourceValue<T>(resourceID));
  if (hydrated.found) {
    current = hydrated.value;
    hasValue = true;
    hasHydratedValue = true;
    // Continue through computation creation so client-side reads made by the
    // initializer become dependencies. The hydrated value remains readable
    // until this first client revalidation settles.
  }

  const runInitializer = (): void => {
    controller?.abort();
    controller = undefined;
    cancelGenerator?.();
    cancelGenerator = undefined;
    promise = undefined;

    const run = ++version;
    let result: T | PromiseLike<T> | Generator<unknown, T, unknown>;

    try {
      if (initializer.length > 0) {
        controller = new AbortController();
        result = runInResourceScope(() =>
          owner
            ? runWithOwner(owner, () => initializer(controller!.signal))
            : initializer(controller!.signal),
        );
      } else {
        result = runInResourceScope(() =>
          owner
            ? runWithOwner(owner, () => initializer(undefined as never))
            : initializer(undefined as never),
        );
      }
    } catch (cause) {
      // A pending read from another async state is a dependency, not a failure.
      if (cause instanceof PendingReadError) setPending(cause.promise);
      else settle(run, undefined as T, true, cause);
      return;
    }

    if (isReactiveGenerator<T>(result)) {
      let runner: ReactiveGeneratorRun<T>;
      try {
        runner = runReactiveGenerator(
          result,
          (callback, shouldTrack) => runInResourceScope(() => {
            const invoke = () => owner ? runWithOwner(owner, callback) : callback();
            return computation
              ? runWithComputation(computation, invoke, shouldTrack)
              : invoke();
          }),
          () =>
            run === version &&
            !owner?.disposed &&
            !owner?.disposing &&
            !computation?.disposed &&
            !computation?.disposing,
        );
      } catch (cause) {
        settle(run, undefined as T, true, cause);
        return;
      }

      cancelGenerator = runner.pending ? runner.cancel : undefined;
      if (!runner.pending) {
        settle(run, runner.value as T);
      } else {
        shouldWriteResource = true;
        setPending(runner.promise);
        void runner.promise.then(
          value => {
            if (run === version) cancelGenerator = undefined;
            settle(run, value);
          },
          cause => {
            if (run === version) cancelGenerator = undefined;
            settle(run, undefined as T, true, cause);
          },
        );
      }
    } else {
      let promiseLike: boolean;
      try {
        promiseLike = isPromiseLike<T>(result);
      } catch (cause) {
        settle(run, undefined as T, true, cause);
        return;
      }

      if (promiseLike) {
        const currentPromise = Promise.resolve(result);
        shouldWriteResource = true;
        setPending(currentPromise);
        void currentPromise.then(
          value => settle(run, value),
          cause => settle(run, undefined as T, true, cause),
        );
      } else {
        settle(run, result as T);
      }
    }
  };

  computation = createComputation(runInitializer, 0, { parent: owner });
  const dispose = computation.onDispose;
  computation.onDispose = () => {
    dispose?.();
    cancelActiveRun();
  };

  return state;
}
export function $state<T>(initializer: StateInitializer<T>): State<T>;
export function $state<T>(initializer: () => T | PromiseLike<T>): State<T>;
export function $state<T>(initial?: T): State<T>;
export function $state<T>(input?: T | StateInitializer<T>): State<T> {
  assertNotInComputedGetter("$state");
  if (typeof input !== "function") return createStateValue(input as T);
  return createAsyncState(input as StateInitializer<T>);
}

export function isState<T = unknown>(value: unknown): value is State<T> {
  return value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    WRITABLE_REF in value;
}
