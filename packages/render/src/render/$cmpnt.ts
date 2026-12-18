import type { JSX } from "../jsx-runtime";

import { runAfterHydration } from "../client/hydration-runtime";
import { bindOwner, getOwner, getOwnerCleanups } from "@vynn/reactivity";
import { untrack } from "@vynn/reactivity";
import { isRootNode, rootNodes } from "./$cmpnt.util";
import { bindChildAccessors } from "./$bind-context";

/**
 * Wraps a component so each invocation runs without tracking reads made by
 * the component body. Components remain transparent to the owner tree; any
 * lifecycle work belongs to the active structural or root scope.
 */
export function $cmpnt(Component: () => JSX.Element): () => JSX.Element;

export function $cmpnt<P>(Component: (props: P) => JSX.Element): (props?: P) => JSX.Element;

export function $cmpnt<P>(Component: ((props?: P) => JSX.Element) | (() => JSX.Element)) {
  return (props?: P): JSX.Element => {
    const owner = getOwner();
    const mountStart = owner?.mount?.length ?? 0;
    let completed = false;

    try {
      const result = untrack(() => Component(props));
      completed = true;
      return bindChildAccessors(result);
    } finally {
      const mounts = owner?.mount;

      // Drain only registrations created by this invocation. A failed
      // component must not leave callbacks for an enclosing wrapper to run.
      if (owner && mounts && mounts.length > mountStart) {
        const callbacks = mounts.splice(mountStart);

        if (completed && !import.meta.env.SSR) {
          runAfterHydration(() => {
            if (owner.disposed) return;

            for (const mount of callbacks) {
              const cleanup = mount();

              if (typeof cleanup === "function") {
                getOwnerCleanups(owner).push(bindOwner(cleanup));
              }
            }
          }, "current");
        }
      }
    }
  };
}

export { rootNodes, isRootNode };
