import type { RenderNode } from "@vynn/render";
import { createContextKey, getOwnerContext, setOwnerContext } from "@vynn/reactivity/internal";

export type RenderErrorBoundary = (error: unknown) => readonly RenderNode[] | undefined;

const RENDER_ERROR_BOUNDARY = createContextKey<RenderErrorBoundary>("vynn.render.error-boundary");

/** Install a framework error-boundary renderer on the active Owner. */
export function setRenderErrorBoundary(handler: RenderErrorBoundary): void {
  setOwnerContext(RENDER_ERROR_BOUNDARY, handler);
}

/** Find the nearest framework error boundary in the active Owner ancestry. */
export function getRenderErrorBoundary(): RenderErrorBoundary | undefined {
  return getOwnerContext(RENDER_ERROR_BOUNDARY);
}
