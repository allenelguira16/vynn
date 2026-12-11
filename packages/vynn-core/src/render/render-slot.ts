import { captureOwnerIdentityState, createOwner, disposeOwner, getOwner, getOwnerCleanups, restoreOwnerIdentityState, runWithOwner, type Owner, type OwnerIdentityState } from "../life-cycle/owner";
import { untrack } from "../reactivity/effect";

export const RENDER_SLOT = Symbol("vynn.render-slot");

export type RenderSlotMetadata = {
  owner?: Owner;
};

type RenderSlotAccessor = (() => unknown) & {
  [RENDER_SLOT]?: () => RenderSlotMetadata;
};

export function createRenderSlotAccessor<T extends () => unknown>(
  accessor: T,
  getMetadata: () => RenderSlotMetadata,
): T {
  // Metadata is immutable by convention after slot creation. Dynamic owners
  // (notably $children) mutate the returned object rather than allocating a
  // fresh metadata object on every renderer lookup.
  const metadata = getMetadata();

  Object.defineProperty(accessor, RENDER_SLOT, {
    configurable: false,
    enumerable: false,
    value: () => metadata,
    writable: false,
  });

  return accessor;
}

export function getRenderSlotMetadata(accessor: Function): RenderSlotMetadata | undefined {
  return (accessor as RenderSlotAccessor)[RENDER_SLOT]?.();
}

/** Read an accessor in the lifecycle context captured by its render slot. */
export function readRenderSlotAccessor<T>(accessor: () => T): T {
  const owner = getRenderSlotMetadata(accessor)?.owner;
  return owner ? runWithOwner(owner, accessor) : accessor();
}

/** Resolve plain nested accessors, leaving Owner-scoped slots to resolveNode. */
export function resolveRenderSlotValue(value: unknown): unknown {
  while (typeof value === "function") {
    if (getRenderSlotMetadata(value)) return value;
    value = (value as () => unknown)();
  }

  return value;
}


/**
 * Memoizes a compiler-generated JSX children factory for one props object.
 *
 * The factory creates the structural child tree (including component Owners)
 * once. Accessors returned inside that tree remain reactive and are resolved
 * by the renderer's separate child-resolution computation.
 */
type ChildrenMemo = {
  accessor: () => unknown;
  dispose(rollbackIdentity?: boolean): void;
};

const childrenAccessors = new WeakMap<object, ChildrenMemo>();

/** Invalidates and disposes a memoized JSX children tree after a suspended probe. */
export function invalidateChildren(receiver: object): void {
  const memo = childrenAccessors.get(receiver);
  if (!memo) return;

  childrenAccessors.delete(receiver);
  memo.dispose(true);
}

export function $children<T>(
  receiver: object,
  render: () => T,
): () => T {
  const existing = childrenAccessors.get(receiver);
  if (existing) return existing.accessor as () => T;

  const parentOwner = getOwner() ?? undefined;
  let treeOwner: Owner | undefined;
  let treeIdentityState: OwnerIdentityState | undefined;
  let hasResolved = false;
  let resolved: T;
  let disposed = false;

  const metadata: RenderSlotMetadata = { owner: parentOwner };

  const dispose = (rollbackIdentity = false): void => {
    if (disposed) return;
    disposed = true;

    try {
      if (treeOwner && !treeOwner.disposed) {
        disposeOwner(treeOwner);
      }
    } finally {
      if (rollbackIdentity && treeIdentityState) {
        restoreOwnerIdentityState(treeIdentityState);
      }

      treeOwner = undefined;
      treeIdentityState = undefined;
      resolved = undefined as T;
      hasResolved = false;
    }
  };

  const accessor = createRenderSlotAccessor(
    () => {
      if (disposed) {
        throw new Error("[Vynn] Cannot read an invalidated children accessor.");
      }

      if (!hasResolved) {
        const identityState = captureOwnerIdentityState(parentOwner ?? null);
        const nextOwner = parentOwner
          ? createOwner(parentOwner, { identity: false })
          : undefined;

        try {
          const next = nextOwner
            ? runWithOwner(nextOwner, () => untrack(render))
            : untrack(render);

          treeOwner = nextOwner;
          treeIdentityState = identityState;
          metadata.owner = nextOwner;
          resolved = next;
          hasResolved = true;
        } catch (error) {
          try {
            if (nextOwner && !nextOwner.disposed) disposeOwner(nextOwner);
          } catch (cleanupError) {
            restoreOwnerIdentityState(identityState);
            throw new AggregateError(
              [error, cleanupError],
              "[Vynn] JSX children construction failed and partial cleanup also failed.",
            );
          }

          restoreOwnerIdentityState(identityState);
          throw error;
        }
      }

      return resolved;
    },
    () => metadata,
  );

  const memo: ChildrenMemo = { accessor, dispose };
  childrenAccessors.set(receiver, memo);

  if (parentOwner) {
    getOwnerCleanups(parentOwner).push(() => {
      if (childrenAccessors.get(receiver) === memo) {
        childrenAccessors.delete(receiver);
      }

      dispose();
    });
  }

  return accessor as () => T;
}
