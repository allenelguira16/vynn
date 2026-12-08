import {
  batch,
  createEffectComputation,
  createRenderComputation,
  disposeComputation,
  runComputation,
  untrack
} from "./graph";
import { getOwner, registerCleanup, runWithOwner } from "../life-cycle/owner";
import { getAsyncBoundary, getErrorBoundary } from "../context/boundaries";
import { NotReadyError } from "./async/not-ready-error";

export type EffectCleanup = () => void;
export type EffectCallback = () => void | EffectCleanup;

function invokeWithBoundaries<T>(
  owner: ReturnType<typeof getOwner>,
  callback: () => T
): T | undefined {
  try {
    return owner ? runWithOwner(owner, callback) : callback();
  } catch (cause) {
    if (cause instanceof NotReadyError) {
      const boundary = getAsyncBoundary(owner);
      if (!boundary) throw cause;

      boundary(cause.promise);
      return undefined;
    }

    if (cause instanceof Error) {
      const boundary = getErrorBoundary(owner);
      if (boundary) {
        boundary(cause);
        return undefined;
      }
    }

    throw cause;
  }
}

function createEffect(callback: EffectCallback, render: boolean): EffectCleanup {
  if (typeof callback !== "function") {
    throw new TypeError("[vynn/core] An effect requires a callback.");
  }

  const owner = getOwner();
  const run = () => {
    const result = invokeWithBoundaries(owner, callback);

    if (typeof result !== "function") return undefined;
    return () => {
      invokeWithBoundaries(owner, result as EffectCleanup);
    };
  };

  const computation = render
    ? createRenderComputation(run)
    : createEffectComputation(run);

  let disposed = false;
  let unregister = () => {};

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    unregister();
    disposeComputation(computation);
  };

  unregister = registerCleanup(dispose);

  try {
    runComputation(computation);
  } catch (error) {
    dispose();
    throw error;
  }

  return dispose;
}

export function $effect(callback: EffectCallback): EffectCleanup {
  return createEffect(callback, false);
}

export function $renderEffect(callback: EffectCallback): EffectCleanup {
  return createEffect(callback, true);
}

export { batch, untrack };
export const transaction = batch;
