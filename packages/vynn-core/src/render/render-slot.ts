import { runWithOwner, type Owner } from "../life-cycle/owner";

export const RENDER_SLOT = Symbol("vynn.render-slot");

export type RenderSlotMetadata = {
  /** Owner used while resolving the slot's JSX functions. */
  owner?: Owner;
  /**
   * Whether the parent insertion pipeline should retain this owner until all
   * of this slot's currently rendered nodes have been removed.
   */
  trackOwner: boolean;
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


/**
 * Evaluates ordinary JSX callbacks inside the render memo while preserving
 * nested render-slot accessors for their own parent insertion effects.
 */
export function resolveRenderSlotValue<T>(value: T): T {
  if (typeof value === "function") {
    if (getRenderSlotMetadata(value)) return value;

    return resolveRenderSlotValue((value as () => unknown)()) as T;
  }

  if (Array.isArray(value)) {
    return value.map((child) => resolveRenderSlotValue(child)) as T;
  }

  return value;
}

/** Reads a render-slot accessor under the lifecycle context that produced it. */
export function readRenderSlot<T>(accessor: () => T): T {
  const owner = getRenderSlotMetadata(accessor)?.owner;
  return owner ? runWithOwner(owner, accessor) : accessor();
}
