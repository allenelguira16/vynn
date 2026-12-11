import type { Owner } from "../life-cycle/owner";

export const RENDER_SLOT_OWNER = Symbol("vynn.render-slot-owner");

type RenderSlotAccessor = (() => unknown) & {
  [RENDER_SLOT_OWNER]?: () => Owner | undefined;
};

export function createRenderSlotAccessor<T extends () => unknown>(
  accessor: T,
  getOwner: () => Owner | undefined,
): T {
  Object.defineProperty(accessor, RENDER_SLOT_OWNER, {
    configurable: false,
    enumerable: false,
    value: getOwner,
    writable: false,
  });

  return accessor;
}

export function getRenderSlotOwner(accessor: Function): Owner | undefined {
  return (accessor as RenderSlotAccessor)[RENDER_SLOT_OWNER]?.();
}
