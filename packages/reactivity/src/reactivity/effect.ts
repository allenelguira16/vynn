import {
  beginRuntimeHydrationAttempt,
  getRuntimeErrorBoundary,
  rollbackRuntimeHydrationAttempt,
} from "../runtime-integration";
import {
  getOwner,
  runWithOwner,
  setOwnerDisposeCallback,
  type Owner,
} from "../life-cycle/owner";
import {
  areRuntimeHydrationClaimsDisabled,
  withRuntimeHydrationClaimsDisabled,
} from "../runtime-integration";
import { NotReadyError } from "../reactivity/async/not-ready-error";
import {
  assertNotInComputedGetter,
  batch,
  createComputation,
  createSharedParentOwnedComputation,
  execute,
  runComputation,
  untrack,
  isPromiseLike,
  type Computation,
  type ExecutionContext,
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

  const boundary = runWithOwner(owner, getRuntimeErrorBoundary);
  if (error instanceof Error && boundary) {
    boundary(error);
    return;
  }

  throw error;
}

function runWithHydrationClaims<T>(
  suppress: boolean,
  callback: () => T,
  computation?: Computation,
): T {
  if (!suppress) {
    return computation
      ? (callback as (computation: Computation) => T)(computation)
      : callback();
  }

  return computation
    ? withRuntimeHydrationClaimsDisabled(
        () => (callback as (computation: Computation) => T)(computation),
      )
    : withRuntimeHydrationClaimsDisabled(callback);
}

const EFFECT_CLEANUP = Symbol("vynn.effect-cleanup");
const EFFECT_SUPPRESS_HYDRATION = Symbol("vynn.effect-suppress-hydration");

type EffectComputation = Computation & {
  [EFFECT_CLEANUP]?: EffectCleanup;
  [EFFECT_SUPPRESS_HYDRATION]?: boolean;
};

const RENDER_HANDLE_CALLBACK = Symbol("vynn.render-handle-callback");
const RENDER_HANDLE_SUPPRESS_HYDRATION = Symbol("vynn.render-handle-suppress-hydration");
const RENDER_HANDLE_HYDRATION_ATTEMPT = Symbol("vynn.render-handle-hydration-attempt");

type RenderHandleComputation = EffectComputation & {
  [RENDER_HANDLE_CALLBACK]?: (computation: Computation) => void | EffectCleanup;
  [RENDER_HANDLE_SUPPRESS_HYDRATION]?: true;
  [RENDER_HANDLE_HYDRATION_ATTEMPT]?: unknown;
};

const renderHandleSharedFields = new WeakMap<
  (computation: Computation) => void | EffectCleanup,
  object
>();

function getRenderHandleSharedFields(
  callback: (computation: Computation) => void | EffectCleanup,
): object {
  let fields = renderHandleSharedFields.get(callback);
  if (!fields) {
    fields = {
      callback: runRenderHandleComputation,
      priority: 1,
      [RENDER_HANDLE_CALLBACK]: callback,
    };
    renderHandleSharedFields.set(callback, fields);
  }

  return fields;
}

/** Executes the user callback inside the already-active graph execution. */
function executeRenderHandle(execution: ExecutionContext): void | EffectCleanup {
  const computation = (execution.computation ?? execution) as RenderHandleComputation;
  const callback = computation[RENDER_HANDLE_CALLBACK];
  if (!callback) return undefined;

  const suppressHydration = computation[RENDER_HANDLE_SUPPRESS_HYDRATION] === true;

  try {
    const result = runWithHydrationClaims(
      suppressHydration,
      callback as unknown as () => void | EffectCleanup,
      computation,
    );
    if (isReactiveGenerator(result)) {
      throw new TypeError(
        "[vynn]: $renderEffect() must remain synchronous and cannot use a generator.",
      );
    }

    return typeof result === "function" ? result as EffectCleanup : undefined;
  } catch (cause) {
    if (cause instanceof NotReadyError) {
      rollbackRuntimeHydrationAttempt(computation[RENDER_HANDLE_HYDRATION_ATTEMPT]);
    }
    reportError(cause, computation.parent ?? computation);
    return undefined;
  }
}

/** Shared runner for internal synchronous render handles. */
function runRenderHandleComputation(this: RenderHandleComputation): void {
  const suppressHydration = this[RENDER_HANDLE_SUPPRESS_HYDRATION] === true;

  batch(() => {
    const previousCleanup = this[EFFECT_CLEANUP];
    setEffectCleanup(this, undefined, suppressHydration);

    if (previousCleanup) {
      try {
        untrack(previousCleanup);
      } catch (cause) {
        reportError(cause, this.parent ?? this);
      }
    }

    const hydrationAttempt = beginRuntimeHydrationAttempt();
    if (hydrationAttempt !== undefined) {
      this[RENDER_HANDLE_HYDRATION_ATTEMPT] = hydrationAttempt;
    }

    let nextCleanup: void | EffectCleanup;
    try {
      nextCleanup = execute(this, executeRenderHandle);
    } finally {
      delete this[RENDER_HANDLE_HYDRATION_ATTEMPT];
    }

    setEffectCleanup(this, nextCleanup, suppressHydration);
  });
}

/**
 * Fast path for renderer-owned synchronous effects. The generic $effect path
 * remains responsible for generator cancellation and asynchronous cleanup.
 */
function createRenderEffectHandle(
  callback: (computation: Computation) => void | EffectCleanup,
  initialState: object,
): Computation {
  assertNotInComputedGetter("$renderEffect");

  const owner = getOwner();
  if (owner?.disposed) {
    throw new Error("[vynn]: Cannot create an effect inside a disposed owner.");
  }

  const suppressHydration = areRuntimeHydrationClaimsDisabled();
  const computation = createSharedParentOwnedComputation(
    getRenderHandleSharedFields(callback),
    owner ?? undefined,
  ) as RenderHandleComputation;
  if (suppressHydration) computation[RENDER_HANDLE_SUPPRESS_HYDRATION] = true;
  Object.assign(computation, initialState);
  // The parent-owner execution trampoline invokes this shared runner with
  // the computation as its receiver, so no per-instance bound callback is needed.

  try {
    runComputation(computation);
  } catch (cause) {
    computation.dispose();
    throw cause;
  }

  return computation;
}

/** Shared finalizer: computations without a cleanup allocate no callback closure. */
function finalizeEffectCleanup(owner: Owner): void {
  const computation = owner as EffectComputation;
  const cleanup = computation[EFFECT_CLEANUP];
  const suppressHydration = computation[EFFECT_SUPPRESS_HYDRATION] === true;
  delete computation[EFFECT_CLEANUP];
  delete computation[EFFECT_SUPPRESS_HYDRATION];

  if (!cleanup) return;

  const cleanupOwner = computation.parent ?? computation;

  try {
    runWithOwner(cleanupOwner, () =>
      runWithHydrationClaims(suppressHydration, () => untrack(cleanup)),
    );
  } catch (cause) {
    runWithOwner(cleanupOwner, () => reportError(cause, cleanupOwner));
  }
}

function setEffectCleanup(
  computation: Computation,
  cleanup: void | EffectCleanup,
  suppressHydration: boolean,
): void {
  const effect = computation as EffectComputation;

  if (typeof cleanup === "function") {
    effect[EFFECT_CLEANUP] = cleanup;
    effect[EFFECT_SUPPRESS_HYDRATION] = suppressHydration;
    setOwnerDisposeCallback(computation, finalizeEffectCleanup, false);
  } else {
    delete effect[EFFECT_CLEANUP];
    delete effect[EFFECT_SUPPRESS_HYDRATION];
    setOwnerDisposeCallback(computation, undefined);
  }
}

function createEffect(
  callback: EffectCallback,
  priority: 1 | 2,
  returnStop = true,
  returnComputation = false,
): (() => void) | Computation | void {
  assertNotInComputedGetter(priority === 1 ? "$renderEffect" : "$effect");

  const owner = getOwner();

  if (owner?.disposed) {
    throw new Error("[vynn]: Cannot create an effect inside a disposed owner.");
  }

  // JSX created by user effects is detached work rather than part of the
  // component's SSR output. Carry this flag into nested render effects so
  // deferred bindings cannot consume the component's hydration claims later.
  const suppressHydration = priority === 2 || areRuntimeHydrationClaimsDisabled();

  let cancelGenerator: (() => void) | undefined;
  let computation!: Computation;

  computation = createComputation(() => {
    batch(() => {
      if (cancelGenerator) {
        cancelGenerator();
        cancelGenerator = undefined;
        computation.onDispose = undefined;
      }

      const effect = computation as EffectComputation;
      const previousCleanup = effect[EFFECT_CLEANUP];
      setEffectCleanup(computation, undefined, suppressHydration);

      if (previousCleanup) {
        try {
          untrack(previousCleanup);
        } catch (cause) {
          reportError(cause, owner ?? computation);
        }
      }

      const hydrationAttempt = beginRuntimeHydrationAttempt();
      const nextCleanup = execute(computation, execution => {
        try {
          const result = runWithHydrationClaims(
            suppressHydration,
            callback,
            returnComputation ? computation : undefined,
          );
          if (!isReactiveGenerator(result)) return result;

          if (priority === 1) {
            throw new TypeError(
              "[vynn]: $renderEffect() must remain synchronous and cannot use a generator.",
            );
          }

          const generatorRun = runReactiveGenerator(
            result,
            execution,
            callback => runWithHydrationClaims(suppressHydration, callback),
            () =>
              !computation.disposed &&
              computation.runID === execution.runID,
          );
          cancelGenerator = generatorRun.cancel;
          computation.onDispose = () => {
            cancelGenerator?.();
            cancelGenerator = undefined;
          };

          if (isPromiseLike(generatorRun.result)) {
            void Promise.resolve(generatorRun.result).then(
              nextCleanup => {
                if (
                  computation.disposed ||
                  computation.runID !== execution.runID
                ) {
                  return;
                }

                setEffectCleanup(
                  computation,
                  typeof nextCleanup === "function"
                    ? nextCleanup as EffectCleanup
                    : undefined,
                  suppressHydration,
                );
              },
              cause => {
                if (
                  computation.disposed ||
                  computation.runID !== execution.runID
                ) {
                  return;
                }

                runWithOwner(owner ?? computation, () => reportError(cause, owner ?? computation));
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
        } catch (cause) {
          if (cause instanceof NotReadyError) {
            rollbackRuntimeHydrationAttempt(hydrationAttempt);
          }
          reportError(cause, owner ?? computation);
          return undefined;
        }
      });
      setEffectCleanup(computation, nextCleanup, suppressHydration);
    });
  }, priority, owner ?? undefined, false, true, true);

  // The graph node is already attached directly to the parent's child list.
  // No wrapper Owner or secondary cleanup entry is needed.
  try {
    runComputation(computation);
  } catch (cause) {
    computation.dispose();
    throw cause;
  }

  if (returnComputation) return computation;
  return returnStop ? () => computation.dispose() : undefined;
}

export function $renderEffect(callback: SyncEffectCallback): () => void {
  return createEffect(callback, 1) as () => void;
}

/**
 * Internal render binding for work owned by the current lifecycle scope.
 * The owner tree disposes the computation directly, so no stop closure is
 * needed or retained by the caller.
 */
export function $renderEffectInternal(callback: SyncEffectCallback): void {
  createEffect(callback, 1, false);
}

/** Internal render effect that returns its existing lifecycle computation. */
export function $renderEffectHandle(
  callback: (computation: Computation) => void | EffectCleanup,
  initialState?: object,
): Computation {
  return initialState === undefined
    ? createEffect(callback as EffectCallback, 1, false, true) as Computation
    : createRenderEffectHandle(callback, initialState);
}

/** Runs after derived computations and renderer effects. */
export function $effect(callback: EffectCallback): () => void {
  return createEffect(callback, 2) as () => void;
}

export { batch, transaction, untrack } from "./graph";
