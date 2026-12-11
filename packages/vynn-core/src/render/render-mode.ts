import { getOwnerContext, setOwnerContext } from "../context/owner-context";

export type RenderMode = "string" | "stream";

const RENDER_MODE = Symbol("vynn.render-mode");

export function getRenderMode(): RenderMode | null {
  return getOwnerContext<RenderMode>(RENDER_MODE) ?? null;
}

export function setRenderMode(mode: RenderMode): void {
  setOwnerContext(RENDER_MODE, mode);
}
