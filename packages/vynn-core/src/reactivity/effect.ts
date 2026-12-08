import { getRuntimeContext, runWithRuntimeContext } from "../runtime/context";
import { getErrorBoundary } from "../context/error-boundary";
import {
  attachOwnerToNode,
  getOwner,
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
  deferDependencyCommit,
  execute,
  isPromiseLike,
  runComputation,
  settleDependencyCommit,
  untrack,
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
  const runtimeContext = getRuntimeContext();

  if (owner?.disposed) {
    throw new Error("[vynn]: Cannot create an effect inside a disposed owner.");
  }

  // JSX created by user effects is detached work rather than part of the
  // component's SSR output. Carry this flag into nested render effects so
  // deferred bindings cannot consume the component's hydration claims later.
  const suppressHydration = priority === 2 || areHydrationClaimsDisabled();
  let computation!: ReturnType<typeof createComputation>;
  const runInEffectContext = <T>(callback: () => T): T =>
    runWithOwner(owner, () =>
      suppressHydration ? withHydrationClaimsDisabled(callback) : callback(),
    );

  let cleanup: void | EffectCleanup;
  let stopped = false;
  let cancelGenerator: (() => void) | undefined;

  computation = createComputation(() => {
    batch(() => {
      cancelGenerator?.();
      cancelGenerator = undefined;

      const previousCleanup = cleanup;
      cleanup = undefined;

      if (previousCleanup) {
        try {
          runInEffectContext(() => untrack(previousCleanup));
        } catch (cause) {
          reportError(cause, owner);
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
              deferDependencyCommit(execution);
              void Promise.resolve(generatorRun.result).then(
                nextCleanup => {
                  settleDependencyCommit(execution, true);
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
                  settleDependencyCommit(execution, false);
                  if (
                    stopped ||
                    computation.disposed ||
                    computation.runID !== execution.runID
                  ) {
                    return;
                  }

                  runWithRuntimeContext(runtimeContext, () => reportError(cause, owner));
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
          // An ErrorBoundary may consume this error. Keep the previous
          // dependency frame so sources skipped by the failed pass still
          // have a chance to trigger the next retry.
          deferDependencyCommit(execution);
          settleDependencyCommit(execution, false);
          reportError(cause, owner);
          return undefined;
        }
      });
    });
  }, priority);

  const finishEffect = (): void => {
    if (stopped) return;
    stopped = true;

    const finalCleanup = cleanup;
    cleanup = undefined;
    cancelGenerator?.();
    cancelGenerator = undefined;

    if (finalCleanup) {
      try {
        runWithRuntimeContext(runtimeContext, () =>
          runWithOwner(owner, () => untrack(finalCleanup)),
        );
      } catch (cause) {
        runWithRuntimeContext(runtimeContext, () => reportError(cause, owner));
      }
    }
  };

  attachOwnerToNode(computation, owner, finishEffect);
  const stop = () => computation.dispose();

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

export { action } from "./action";
