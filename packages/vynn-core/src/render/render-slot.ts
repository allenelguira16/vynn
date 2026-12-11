import { runWithOwner, type Owner } from "../life-cycle/owner";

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
