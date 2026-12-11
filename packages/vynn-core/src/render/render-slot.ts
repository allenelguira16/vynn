import { runWithOwner, type Owner } from "../life-cycle/owner";

export const RENDER_SLOT = Symbol("vynn.render-slot");

export type RenderSlotMetadata = {
  owner?: Owner;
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

/** Unwrap nested accessors while preserving any captured lifecycle Owner. */
export function resolveRenderSlotValue(value: unknown): unknown {
  while (typeof value === "function") {
    const metadata = getRenderSlotMetadata(value);
    value = metadata?.owner
      ? runWithOwner(metadata.owner, value as () => unknown)
      : (value as () => unknown)();
  }

  return value;
}
