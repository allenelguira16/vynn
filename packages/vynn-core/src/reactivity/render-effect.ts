import { isReactiveGenerator } from "./async/generator";
import { createEffect } from "./effect-core";

type SyncEffectCallback = () => void | (() => void);

export function $renderEffect(callback: SyncEffectCallback): () => void {
  return createEffect(() => {
    const result = callback();

    if (isReactiveGenerator(result)) {
      throw new TypeError(
        "[vynn]: $renderEffect() must remain synchronous and cannot use a generator.",
      );
    }

    return result;
  }, 1, "$renderEffect");
}
