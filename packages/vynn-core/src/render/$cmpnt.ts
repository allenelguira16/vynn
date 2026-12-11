import type { JSX } from "../jsx-runtime";

import { runAfterHydration } from "../client/hydration-runtime";

import { bindOwner, captureOwnerIdentityState, commitOwnerIdentityState, createOwner, disposeOwner, getOwner, getOwnerCleanups, restoreOwnerIdentityState, runWithOwner, type Owner } from "../life-cycle/owner";
import { untrack } from "../reactivity/effect";
import { isRootNode, registerOwnerNode, rootNodes } from "./$cmpnt.util";
import { createRenderSlotAccessor, getRenderSlotMetadata } from "./render-slot";

/**
 * Component output is resolved by the parent renderer after the component
 * function has returned. Capture this component's Owner on any deferred child
 * accessors so they still execute inside the component's context/lifecycle
 * subtree when the parent later resolves them.
 *
 * Existing Owner-scoped slots keep their own boundary. Arrays are copied only
 * when a nested accessor actually needs binding.
 */
function bindRenderSlotOwner(value: JSX.Element, owner: Owner): JSX.Element {
  if (Array.isArray(value)) {
    let next: JSX.Element[] | undefined;

    for (let index = 0; index < value.length; index++) {
      const child = value[index]!;
      const bound = bindRenderSlotOwner(child, owner);

      if (bound !== child) {
        next ??= value.slice();
        next[index] = bound;
      }
    }

    return next ?? value;
  }

  if (typeof value !== "function" || getRenderSlotMetadata(value)) {
    return value;
  }

  return createRenderSlotAccessor(value as () => JSX.Element, () => ({ owner }));
}


/**
 * Creates a component function with its own reactive owner and lifecycle.
 *
 * Each component invocation creates a new owner and a DOM marker used to
 * track the component's lifetime. The component is evaluated within that
 * owner, and registered mount callbacks run after evaluation.
 *
 * The component's owner is disposed with its parent Owner or by explicitly
 * unmounting the root rendered tree. Removing DOM nodes externally does not
 * implicitly dispose their component Owners.
 *
 * @param Component The component function to wrap.
 * @returns A component function that creates and manages an owner for each invocation.
 */
export function $cmpnt(Component: () => JSX.Element): () => JSX.Element;

export function $cmpnt<P>(Component: (props: P) => JSX.Element): (props?: P) => JSX.Element;

export function $cmpnt<P>(Component: ((props?: P) => JSX.Element) | (() => JSX.Element)) {
  return (props?: P): JSX.Element => {
    const identityState = captureOwnerIdentityState(getOwner());
    let owner: Owner;

    try {
      owner = createOwner();
    } catch (error) {
      restoreOwnerIdentityState(identityState);
      throw error;
    }
    // owner.Component = Component;
    let marker: Node | undefined;

    if (!import.meta.env.SSR) {
      marker = document.createTextNode("");
      registerOwnerNode(marker, owner);
    }

    return runWithOwner(owner, () => {
      let initialized = false;

      try {
        const resolved = untrack(() => Component(props));
        const nodes = Array.isArray(resolved) ? resolved.flat() : [resolved];

        if (!import.meta.env.SSR) nodes.push(marker!);

        const output = bindRenderSlotOwner(nodes, owner);
        commitOwnerIdentityState(identityState);
        initialized = true;
        return output;
      } catch (error) {
        try {
          disposeOwner(owner);
        } catch (cleanupError) {
          restoreOwnerIdentityState(identityState);
          throw new AggregateError(
            [error, cleanupError],
            "[Vynn] Component initialization failed and partial cleanup also failed.",
          );
        }

        restoreOwnerIdentityState(identityState);
        throw error;
      } finally {
        // A component that suspends or throws never committed its render tree.
        // Its partial Owner is already disposed and must not run onMount.
        const mounts = initialized ? owner.mount : undefined;
        if (!import.meta.env.SSR && mounts?.length) {
          runAfterHydration(() => {
            for (const mount of mounts) {
              const cleanup = mount();

              if (typeof cleanup === "function") {
                getOwnerCleanups(owner).push(bindOwner(cleanup));
              }
            }
          });
        }
      }
    });

    // return function read() {
    // return runWithOwner(owner, () => result);
    // } as unknown as JSX.Element;
  };
}

export { rootNodes, isRootNode };
