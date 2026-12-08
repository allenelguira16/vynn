import { createSource, notify, track } from "./graph";
import { registerCleanup } from "../life-cycle/owner";
import { $renderEffect } from "./effect";
import { markRef, type ReactiveRef } from "./ref";
import { PendingReadError } from "./async/pending-error";
import { registerPendingState } from "./async/pending";

export type Computed<T> = ReactiveRef<T>;

export type ComputedOptions<T> = {
  equals?: false | ((previous: T, next: T) => boolean);
};

type Getter<T> = (signal: AbortSignal) => T | PromiseLike<T>;

function isPromiseLike<T>(value: unknown): value is PromiseLike<T> {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

export function $computed<T>(
  getter: () => PromiseLike<T>,
  options?: ComputedOptions<T>
): Computed<T>;
export function $computed<T>(
  getter: (signal: AbortSignal) => PromiseLike<T>,
  options?: ComputedOptions<T>
): Computed<T>;
export function $computed<T>(
  getter: (signal: AbortSignal) => T | PromiseLike<T>,
  options?: ComputedOptions<T>
): Computed<T>;
export function $computed<T>(getter: () => T, options?: ComputedOptions<T>): Computed<T>;
export function $computed<T>(
  getter: Getter<T> | (() => T),
  options: ComputedOptions<T> = {}
): Computed<T> {
  if (typeof getter !== "function") {
    throw new TypeError("[vynn/core] $computed() requires a getter function.");
  }

  const source = createSource();
  const pendingSource = createSource();
  let value: T | undefined;
  let hasValue = false;
  let pending = false;
  let pendingPromise: Promise<unknown> | undefined;
  let error: unknown;
  let hasError = false;
  let version = 0;
  let disposed = false;
  let controller: AbortController | undefined;

  const isEqual = (next: T): boolean => {
    if (!hasValue || options.equals === false) return false;
    return (options.equals ?? Object.is)(value as T, next);
  };

  const updatePending = (next: boolean, promise?: Promise<unknown>): boolean => {
    const changed = pending !== next || (next && pendingPromise !== promise);
    pending = next;
    pendingPromise = next ? promise : undefined;

    if (changed) {
      notify(pendingSource);
      notify(source);
    }

    return changed;
  };

  const updateValue = (next: T) => {
    const changed = !hasValue || !isEqual(next) || hasError;
    value = next;
    hasValue = true;
    error = undefined;
    hasError = false;
    const pendingChanged = updatePending(false);
    if (changed && !pendingChanged) notify(source);
  };

  const updateError = (cause: unknown) => {
    const changed = !hasError || !Object.is(error, cause) || pending;
    error = cause;
    hasError = true;
    const pendingChanged = updatePending(false);
    if (changed && !pendingChanged) notify(source);
  };

  const stop = $renderEffect(() => {
    if (disposed) return;

    const current = ++version;
    controller?.abort();
    controller = new AbortController();
    const currentController = controller;

    let result: T | PromiseLike<T>;

    try {
      result = getter.length > 0
        ? (getter as Getter<T>)(currentController.signal)
        : (getter as () => T)();
    } catch (cause) {
      if (cause instanceof PendingReadError) {
        updatePending(true, cause.promise);
        // The read registered a dependency before suspending. The dependency
        // will notify this computation when it settles, causing a retry.
        return () => {
          currentController.abort();
        };
      }

      updateError(cause);
      return () => {
        currentController.abort();
      };
    }

    if (!isPromiseLike<T>(result)) {
      updateValue(result as T);
      return () => {
        currentController.abort();
      };
    }

    const promise = Promise.resolve(result);
    updatePending(true, promise);

    void promise.then(
      next => {
        if (disposed || current !== version || currentController.signal.aborted) return;
        updateValue(next);
      },
      cause => {
        if (disposed || current !== version || currentController.signal.aborted) return;
        updateError(cause);
      }
    );

    return () => {
      currentController.abort();
    };
  });

  const computed = markRef({
    get value(): T {
      track(source);

      if (hasError) throw error;

      if (pending) {
        if (!pendingPromise) {
          throw new Error("[vynn/core] A computed value is pending without a Promise.");
        }
        throw new PendingReadError(pendingPromise, source);
      }

      if (!hasValue) {
        throw new Error("[vynn/core] A computed value has not produced a result.");
      }

      return value as T;
    }
  }, false) as Computed<T>;

  registerPendingState(computed, {
    pendingSource,
    isPending: () => pending,
    getPromise: () => pendingPromise
  });

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    version++;
    controller?.abort();
    stop();
  };

  registerCleanup(dispose);

  return computed;
}
