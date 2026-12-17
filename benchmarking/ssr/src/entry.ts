import { getRenderHost } from "../../../packages/render/src/internal";
import type { RenderElement, RenderNode } from "../../../packages/render/src/internal";

export { renderToServer } from "../../../packages/server/src/render-to-server";

export function createSSRNode(tagName: string): RenderElement {
  const host = getRenderHost();
  return host.nodes.createElement(tagName, host.namespace.element(tagName));
}

export function createSSRText(value: string): RenderNode {
  return getRenderHost().nodes.createText(value);
}

export function appendSSRNode(parent: RenderElement, child: RenderNode): void {
  getRenderHost().nodes.insertBefore(parent, child, null);
}

export function setSSRAttribute(element: RenderElement, name: string, value: string): void {
  getRenderHost().attributes.setAttribute(element, name, value);
}
