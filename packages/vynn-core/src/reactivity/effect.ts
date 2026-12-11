import { getErrorBoundary } from "../context/error-boundary";
import {
  createOwner,
  disposeOwner,
  getOwner,
  getOwnerCleanups,
  runWithOwner,
} from "../life-cycle/owner";
import {
  areHydrationClaimsDisabled,
  withHydrationClaimsDisabled,
} from "../client/hydration-runtime";
import { NotReadyError } from "../reactivity/async/not-ready-error";
import {
  assertNotInComputedGetter,
  batch,
  createComputation,
  execute,
  runComputation,
  untrack,
  isPromiseLike,
} from "./graph";
import { isReactiveGenerator, runReactiveGenerator } from "./async/generator";

type EffectCleanup = () => void;
type SyncEffectCallback = () => void | EffectCleanup;
type EffectCallback = () =>
  | void
  | EffectCleanup
  | Generator<unknown, void | EffectCleanup, unknown>;

function reportError(error: unknown, owner: ReturnType<typeof getOwner>): void {
  if (error instanceof NotReadyError) return;

  const boundary = runWithOwner(owner, getErrorBoundary);
  if (error instanceof Error && boundary) {
    boundary(error);
    return;
  }

  throw error;
}

function createEffect(callback: EffectCallback, priority: 1 | 2): () => void {
  assertNotInComputedGetter(priority === 1 ? "$renderEffect" : "$effect");

  const owner = getOwner();
  const executionOwner = owner ?? createOwner(null, { identity: false });

  if (owner?.disposed) {
    throw new Error("[vynn]: Cannot create an effect inside a disposed owner.");
  }

  // JSX created by user effects is detached work rather than part of the
  // component's SSR output. Carry this flag into nested render effects so
  // deferred bindings cannot consume the component's hydration claims later.
  const suppressHydration = priority === 2 || areHydrationClaimsDisabled();
  const runInEffectContext = <T>(callback: () => T): T =>
    runWithOwner(executionOwner, () =>
      suppressHydration ? withHydrationClaimsDisabled(callback) : callback(),
    );

  let cleanup: void | EffectCleanup;
  let stopped = false;
  let cancelGenerator: (() => void) | undefined;

  const computation = createComputation(() => {
    batch(() => {
      cancelGenerator?.();
      cancelGenerator = undefined;

      const previousCleanup = cleanup;
      cleanup = undefined;

      if (previousCleanup) {
        try {
          runInEffectContext(() => untrack(previousCleanup));
        } catch (cause) {
          reportError(cause, executionOwner);
        }
      }

      cleanup = execute(computation, execution => {
        try {
          return runInEffectContext(() => {
            const result = callback();
            if (!isReactiveGenerator(result)) return result;

            if (priority === 1) {
              throw new TypeError(
                "[vynn]: $renderEffect() must remain synchronous and cannot use a generator.",
              );
            }

            const generatorRun = runReactiveGenerator(
              result,
              execution,
              runInEffectContext,
              () => !stopped &&
                !computation.disposed &&
                computation.runID === execution.runID,
            );
            cancelGenerator = generatorRun.cancel;

            if (isPromiseLike(generatorRun.result)) {
              void Promise.resolve(generatorRun.result).then(
                nextCleanup => {
                  if (
                    stopped ||
                    computation.disposed ||
                    computation.runID !== execution.runID
                  ) {
                    return;
                  }

                  cleanup = typeof nextCleanup === "function"
                    ? nextCleanup as EffectCleanup
                    : undefined;
                },
                cause => {
                  if (
                    stopped ||
                    computation.disposed ||
                    computation.runID !== execution.runID
                  ) {
                    return;
                  }

                  runWithOwner(executionOwner, () => reportError(cause, executionOwner));
                },
              ).catch(cause => {
                queueMicrotask(() => {
                  throw cause;
                });
              });

              return undefined;
            }

            return typeof generatorRun.result === "function"
              ? generatorRun.result as EffectCleanup
              : undefined;
          });
        } catch (cause) {
          reportError(cause, executionOwner);
          return undefined;
        }
      });
    });
  }, priority, executionOwner);

  const stop = () => {
    if (stopped) return;
    stopped = true;

    {
      const cleanups = executionOwner.cleanups;
      if (cleanups) {
        const index = cleanups.indexOf(stop);
        if (index !== -1) cleanups.splice(index, 1);
      }
    }

    const finalCleanup = cleanup;
    cleanup = undefined;
    cancelGenerator?.();
    cancelGenerator = undefined;
    computation.dispose();

    try {
      if (finalCleanup) {
        try {
          runWithOwner(executionOwner, () =>
            runInEffectContext(() => untrack(finalCleanup)),
          );
        } catch (cause) {
          runWithOwner(executionOwner, () => reportError(cause, executionOwner));
        }
      }
    } finally {
      // Effects created outside a component own a detached root Owner.
      // Component-owned effects leave disposal to their parent Owner.
      if (!owner) disposeOwner(executionOwner);
    }
  };

  getOwnerCleanups(executionOwner).push(stop);

  try {
    runComputation(computation);
  } catch (cause) {
    stop();
    throw cause;
  }

  return stop;
}

export function $renderEffect(callback: SyncEffectCallback): () => void {
  return createEffect(callback, 1);
}

/** Runs after derived computations and renderer effects. */
export function $effect(callback: EffectCallback): () => void {
  return createEffect(callback, 2);
}

export { batch, transaction, untrack } from "./graph";
