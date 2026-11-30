import { isPromiseLike } from "./graph";
import { createEffect, type EffectCleanup } from "./effect-core";
import { isReactiveGenerator, runReactiveGenerator } from "./async/generator";

type EffectCallback = () =>
  | void
  | EffectCleanup
  | Generator<unknown, void | EffectCleanup, unknown>;

/** Runs after derived computations and renderer effects. */
export function $effect(callback: EffectCallback): () => void {
  return createEffect(context => {
    const result = callback();
    if (!isReactiveGenerator(result)) return result;

    const generatorRun = runReactiveGenerator(
      result,
      context.execution,
      context.runInEffectContext,
      context.isCurrent,
    );
    context.setCancel(generatorRun.cancel);

    if (isPromiseLike(generatorRun.result)) {
      void Promise.resolve(generatorRun.result).then(
        nextCleanup => {
          context.setCleanup(
            typeof nextCleanup === "function"
              ? nextCleanup as EffectCleanup
              : undefined,
          );
        },
        cause => {
          if (context.isCurrent()) context.reportError(cause);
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
  }, 2, "$effect");
}

export { batch, transaction, untrack } from "./graph";
