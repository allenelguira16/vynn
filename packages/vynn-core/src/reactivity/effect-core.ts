import { getRuntimeContext, runWithRuntimeContext } from "../runtime/context";
import { getErrorBoundary } from "../context/error-boundary";
import { getOwner, getOwnerCleanups, runWithOwner } from "../life-cycle/owner";
import {
  areHydrationClaimsDisabled,
  withHydrationClaimsDisabled,
} from "../client/hydration-runtime";
import { NotReadyError } from "./async/not-ready-error";
import {
  assertNotInComputedGetter,
  batch,
  createComputation,
  execute,
  runComputation,
  untrack,
  type ExecutionContext,
} from "./graph";

export type EffectCleanup = () => void;

export type EffectRunContext = {
  execution: ExecutionContext;
  runInEffectContext: <T>(callback: () => T) => T;
  isCurrent: () => boolean;
  setCancel: (cancel: () => void) => void;
  setCleanup: (cleanup: void | EffectCleanup) => void;
  reportError: (error: unknown) => void;
};

type EffectRunner = (context: EffectRunContext) => void | EffectCleanup;

function reportError(error: unknown, owner: ReturnType<typeof getOwner>): void {
  if (error instanceof NotReadyError) return;

  const boundary = runWithOwner(owner, getErrorBoundary);
  if (error instanceof Error && boundary) {
    boundary(error);
    return;
  }

  throw error;
}

export function createEffect(
  callback: EffectRunner,
  priority: 1 | 2,
  primitive: "$renderEffect" | "$effect",
): () => void {
  assertNotInComputedGetter(primitive);

  const owner = getOwner();
  const runtimeContext = getRuntimeContext();

  if (owner?.disposed) {
    throw new Error("[vynn]: Cannot create an effect inside a disposed owner.");
  }

  // JSX created by user effects is detached work rather than part of the
  // component's SSR output. Carry this flag into nested render effects so
  // deferred bindings cannot consume the component's hydration claims later.
  const suppressHydration = priority === 2 || areHydrationClaimsDisabled();
  const runInEffectContext = <T>(callback: () => T): T =>
    runWithOwner(owner, () =>
      suppressHydration ? withHydrationClaimsDisabled(callback) : callback(),
    );

  let cleanup: void | EffectCleanup;
  let stopped = false;
  let cancelRun: (() => void) | undefined;

  const computation = createComputation(() => {
    batch(() => {
      cancelRun?.();
      cancelRun = undefined;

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
        const isCurrent = () =>
          !stopped &&
          !computation.disposed &&
          computation.runID === execution.runID;

        const context: EffectRunContext = {
          execution,
          runInEffectContext,
          isCurrent,
          setCancel(cancel) {
            cancelRun = cancel;
          },
          setCleanup(nextCleanup) {
            if (isCurrent()) cleanup = nextCleanup;
          },
          reportError(cause) {
            runWithRuntimeContext(runtimeContext, () => reportError(cause, owner));
          },
        };

        try {
          return runInEffectContext(() => callback(context));
        } catch (cause) {
          reportError(cause, owner);
          return undefined;
        }
      });
    });
  }, priority);

  const stop = () => {
    if (stopped) return;
    stopped = true;

    if (owner) {
      const cleanups = owner.cleanups;
      if (cleanups) {
        const index = cleanups.indexOf(stop);
        if (index !== -1) cleanups.splice(index, 1);
      }
    }

    const finalCleanup = cleanup;
    cleanup = undefined;
    cancelRun?.();
    cancelRun = undefined;
    computation.dispose();

    if (finalCleanup) {
      try {
        runWithRuntimeContext(runtimeContext, () =>
          runInEffectContext(() => untrack(finalCleanup)),
        );
      } catch (cause) {
        runWithRuntimeContext(runtimeContext, () => reportError(cause, owner));
      }
    }
  };

  if (owner) getOwnerCleanups(owner).push(stop);

  try {
    runComputation(computation);
  } catch (cause) {
    stop();
    throw cause;
  }

  return stop;
}
