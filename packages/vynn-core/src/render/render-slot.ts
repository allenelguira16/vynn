import type { Owner } from "../life-cycle/owner";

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
