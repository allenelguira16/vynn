import type { JSX } from "../jsx-runtime";

import { runAfterHydration } from "../client/hydration-runtime";
import {
  bindOwner,
  captureOwnerIdentityState,
  commitOwnerIdentityState,
  disposeOwner,
  getOwner,
  addOwnerCleanup,
  restoreOwnerIdentityState,
  type OwnerCleanup,
} from "../life-cycle/owner";
import { untrack } from "../reactivity/effect";
import { isRootNode, rootNodes } from "./$cmpnt.util";
import { createRenderSlotAccessor, getRenderSlotMetadata } from "./render-slot";

/**
 * Bind deferred children to the active structural/root Owner. Components are
 * transparent to the Owner tree; the parent remains responsible for their
 * lifecycle while render-slot accessors retain the context in which they were
 * authored.
 */
function bindRenderSlotOwner(value: JSX.Element, owner: NonNullable<ReturnType<typeof getOwner>>): JSX.Element {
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

export function $cmpnt(Component: () => JSX.Element): () => JSX.Element;

export function $cmpnt<P>(Component: (props: P) => JSX.Element): (props?: P) => JSX.Element;

export function $cmpnt<P>(Component: ((props?: P) => JSX.Element) | (() => JSX.Element)) {
  return (props?: P): JSX.Element => {
    const owner = getOwner();
    const mountStart = owner?.mount?.length ?? 0;
    const childStart = owner?.children?.length ?? 0;
    const cleanupStart = owner?.cleanups?.length ?? 0;
    const identityState = owner ? captureOwnerIdentityState(owner) : undefined;
    let completed = false;

    try {
      const result = untrack(Component as (props: P | undefined) => JSX.Element, props);
      const bound = owner ? bindRenderSlotOwner(result, owner) : result;

      if (identityState) commitOwnerIdentityState(identityState);
      completed = true;
      return bound;
    } catch (cause) {
      const errors: unknown[] = [];

      if (owner) {
        // Components are transparent in the successful case. If one throws,
        // roll back only the lifecycle work it registered during this call.
        const children = owner.children;
        if (children && children.length > childStart) {
          const createdChildren = children.slice(childStart);
          for (let index = createdChildren.length - 1; index >= 0; index--) {
            try {
              disposeOwner(createdChildren[index]!);
            } catch (cleanupError) {
              errors.push(cleanupError);
            }
          }
        }

        const cleanups = owner.cleanups;
        if (cleanups && cleanups.length > cleanupStart) {
          const createdCleanups = cleanups.splice(cleanupStart);
          for (let index = createdCleanups.length - 1; index >= 0; index--) {
            try {
              const cleanup = createdCleanups[index] as OwnerCleanup;
              if (typeof cleanup === "function") cleanup();
              else cleanup.dispose();
            } catch (cleanupError) {
              errors.push(cleanupError);
            }
          }
        }
      }

      if (identityState) restoreOwnerIdentityState(identityState);

      if (errors.length > 0) {
        throw new AggregateError(
          [cause, ...errors],
          "[Vynn] Component rendering failed and rollback of its partial lifecycle work also failed.",
        );
      }

      throw cause;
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
                addOwnerCleanup(owner, bindOwner(cleanup), false);
              }
            }
          }, false);
        }
      }
    }
  };
}

export { rootNodes, isRootNode };
