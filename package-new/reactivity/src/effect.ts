import {
  assertNotInComputedGetter,
  createComputation,
  disposeComputation,
  runWithComputation,
  type Computation,
} from "./graph";
import { isReactiveGenerator, runReactiveGenerator } from "./async";
import { reportOwnerError } from "./owner";

export type EffectCleanup = () => void;
export type EffectCallback = () =>
  | void
  | EffectCleanup
  | Generator<unknown, void | EffectCleanup, unknown>;
export type RenderEffectCallback = () => void | EffectCleanup;

function createEffect(callback: EffectCallback, priority: 1 | 2): () => void {
  assertNotInComputedGetter(priority === 1 ? "$renderEffect" : "$effect");

  let computation!: Computation;
  let cancelGenerator: (() => void) | undefined;

  const runEffect = () => {
    cancelGenerator?.();
    cancelGenerator = undefined;

    const result = callback();
    if (!isReactiveGenerator(result)) return result;

    if (priority === 1) {
      throw new TypeError("[vynn/reactivity]: $renderEffect() must remain synchronous and cannot use a generator.");
    }

    const runID = computation.runID;
    const runner = runReactiveGenerator(
      result,
      (step, shouldTrack) => computation
        ? runWithComputation(computation, step, shouldTrack)
        : step(),
      () => !computation?.disposed &&
        !computation?.disposing &&
        computation?.runID === runID,
    );

    cancelGenerator = runner.pending ? runner.cancel : undefined;
    if (!runner.pending) {
      if (typeof runner.value === "function") computation.cleanup = runner.value;
      return undefined;
    }
    void runner.promise.then(
      cleanup => {
        if (
          computation.disposed ||
          computation.disposing ||
          computation.runID !== runID
        ) return;
        cancelGenerator = undefined;
        if (typeof cleanup === "function") computation.cleanup = cleanup;
      },
      cause => {
        if (
          computation.disposed ||
          computation.disposing ||
          computation.runID !== runID
        ) return;
        cancelGenerator = undefined;
        reportOwnerError(computation, cause);
      },
    );
    return undefined;
  };

  computation = createComputation(runEffect, priority);
  const graphDispose = computation.onDispose;
  computation.onDispose = () => {
    graphDispose?.();
    cancelGenerator?.();
    cancelGenerator = undefined;
  };

  return () => disposeComputation(computation);
}

/** Runs synchronously after reactive derivations have stabilized. */
export function $renderEffect(callback: RenderEffectCallback): () => void {
  return createEffect(callback, 1);
}

/** Runs after the synchronous derived/render queues, in a microtask. */
export function $effect(callback: EffectCallback): () => void {
  return createEffect(callback, 2);
}
