import { getOwner, getOwnerCleanups, runWithOwner, type Owner } from "../life-cycle/owner";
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
  Object.defineProperty(accessor, RENDER_SLOT, {
    configurable: false,
    enumerable: false,
    value: getMetadata,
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
const childrenAccessors = new WeakMap<object, () => unknown>();

/** Invalidates a memoized JSX children tree after a speculative render suspends. */
export function invalidateChildren(receiver: object): void {
  childrenAccessors.delete(receiver);
}

export function $children<T>(
  receiver: object,
  render: () => T,
): () => T {
  const existing = childrenAccessors.get(receiver);
  if (existing) return existing as () => T;

  const owner = getOwner();
  let hasResolved = false;
  let resolved: T;

  const accessor = createRenderSlotAccessor(
    () => {
      if (!hasResolved) {
        const next = owner
          ? runWithOwner(owner, () => untrack(render))
          : untrack(render);
        resolved = next;
        hasResolved = true;
      }

      return resolved;
    },
    () => ({ owner: owner ?? undefined }),
  );

  childrenAccessors.set(receiver, accessor);

  if (owner) {
    getOwnerCleanups(owner).push(() => {
      if (childrenAccessors.get(receiver) === accessor) {
        childrenAccessors.delete(receiver);
      }
    });
  }

  return accessor;
}
