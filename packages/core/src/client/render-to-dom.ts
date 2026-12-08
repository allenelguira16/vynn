import { createOwner, disposeOwner, runWithOwner } from "../life-cycle/owner";
import { untrack } from "../reactivity/effect";
import { $insert } from "../render/insert";

export type Component<P = void> = (props: P) => unknown;

export function renderToDOM<P>(
  component: Component<P>,
  target: Element,
  props?: P
): () => void {
  if (!target || typeof target.insertBefore !== "function") {
    throw new TypeError("[vynn/core] renderToDOM() requires a DOM mount element.");
  }

  const owner = createOwner(null);
  let disposeInsertion = () => {};

  try {
    runWithOwner(owner, () => {
      // Component execution is structural. Reactive child accessors and
      // compiler-generated render effects establish their own dependencies.
      disposeInsertion = $insert(target, () => untrack(() => component(props as P)));
    });
  } catch (error) {
    disposeOwner(owner);
    throw error;
  }

  let disposed = false;

  return () => {
    if (disposed) return;
    disposed = true;

    disposeInsertion();
    disposeOwner(owner);
  };
}
