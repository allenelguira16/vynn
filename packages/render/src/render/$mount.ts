import type { JSX } from "../jsx-runtime";

import { runAfterHydration } from "../client/hydration-runtime";
import { addOwnerCleanup, bindOwner, getOwner } from "@vynn/reactivity";
import { untrack } from "@vynn/reactivity";

/**
 * Invoke a component in the current Owner without tracking reads from its
 * body. The compiler emits this primitive at every JSX component call site.
 */
export function $mount(Component: () => JSX.Element): JSX.Element;
export function $mount<P>(Component: (props: P) => JSX.Element, props: P): JSX.Element;
export function $mount<P>(
  Component: (props: P) => JSX.Element,
  props?: P,
): JSX.Element {
  const owner = getOwner();
  const mountStart = owner?.mount?.length ?? 0;
  let completed = false;

  try {
    const result = untrack(() => Component(props as P));
    completed = true;
    return result;
  } finally {
    const mounts = owner?.mount;

    // Drain only registrations created by this invocation. A failed
    // component must not leave callbacks for an enclosing invocation.
    if (owner && mounts && mounts.length > mountStart) {
      const callbacks = mounts.splice(mountStart);

      if (completed && !import.meta.env.SSR) {
        runAfterHydration(() => {
          if (owner.disposed) return;

          for (const mount of callbacks) {
            const cleanup = mount();

            if (typeof cleanup === "function") {
              addOwnerCleanup(owner, bindOwner(cleanup));
            }
          }
        }, "current");
      }
    }
  }
}
