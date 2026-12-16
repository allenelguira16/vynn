import { getRenderHost, type RenderNode } from "./host";

/** Create or claim a text node through the active platform host. */
export function $text(value: string | number): RenderNode {
  return getRenderHost().nodes.createText(String(value));
}
