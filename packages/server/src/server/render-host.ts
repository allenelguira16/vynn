import type { RenderHost, RenderNode, RenderNodeKind } from "@vynn/render";
import {
  SSR_COMMENT,
  SSR_ELEMENT,
  SSR_NODE,
  SSR_TEXT,
  createSSRComment,
  createSSRNode,
  createSSRText,
} from "@vynn/render";

function asSSRNode(value: RenderNode): SSR_NODE {
  if (!(value instanceof SSR_NODE)) {
    throw new TypeError("[vynn/server]: Expected an SSR render node.");
  }
  return value;
}

function asSSRElement(value: RenderNode): SSR_ELEMENT {
  const node = asSSRNode(value);
  if (!(node instanceof SSR_ELEMENT)) {
    throw new TypeError("[vynn/server]: Expected an SSR element.");
  }
  return node;
}

function readText(node: SSR_NODE): string {
  if (node instanceof SSR_TEXT) return node.value;
  if (node instanceof SSR_COMMENT) return "";
  if (node instanceof SSR_ELEMENT) return node.children.map(readText).join("");
  return "";
}

/** Creates the server implementation of the shared renderer host contract. */
export function createSSRRenderHost(): RenderHost {
  const nodes = {
    isNode(value: unknown): value is RenderNode {
      return value instanceof SSR_NODE;
    },
    kind(node: RenderNode): RenderNodeKind {
      const target = asSSRNode(node);
      if (target instanceof SSR_ELEMENT) return "element";
      if (target instanceof SSR_TEXT) return "text";
      if (target instanceof SSR_COMMENT) return "comment";
      return "other";
    },
    createElement(tagName: string): RenderNode {
      return createSSRNode(tagName);
    },
    createText(value: string): RenderNode {
      return createSSRText(value);
    },
    createComment(value: string): RenderNode {
      return createSSRComment(value);
    },
    parent(node: RenderNode): RenderNode | null {
      return asSSRNode(node).parent;
    },
    firstChild(node: RenderNode): RenderNode | null {
      const target = asSSRNode(node);
      return target instanceof SSR_ELEMENT ? target.firstChild : null;
    },
    nextSibling(node: RenderNode): RenderNode | null {
      return asSSRNode(node).nextSibling;
    },
    previousSibling(node: RenderNode): RenderNode | null {
      return asSSRNode(node).previousSibling;
    },
    insertBefore(parent: RenderNode, child: RenderNode, before: RenderNode | null): void {
      asSSRElement(parent).insertBefore(
        asSSRNode(child),
        before === null ? null : asSSRNode(before),
      );
    },
    remove(node: RenderNode): void {
      const target = asSSRNode(node);
      target.parent?.removeChild(target);
    },
    text(node: RenderNode): string {
      const target = asSSRNode(node);
      return target instanceof SSR_COMMENT ? target.value : readText(target);
    },
    setText(node: RenderNode, value: string): void {
      const target = asSSRNode(node);
      if (target instanceof SSR_TEXT || target instanceof SSR_COMMENT) {
        target.value = value;
        return;
      }
      if (target instanceof SSR_ELEMENT) {
        for (const child of [...target.children]) target.removeChild(child);
        if (value.length > 0) target.appendChild(createSSRText(value));
        return;
      }
      throw new TypeError("[vynn/server]: This SSR node cannot contain text.");
    },
    elementName(element: RenderNode): string {
      return asSSRElement(element).type;
    },
    namespace(node: RenderNode): string | null {
      const target = asSSRNode(node);
      return target instanceof SSR_ELEMENT ? target.namespaceURI : null;
    },
  };

  const attributes = {
    get(element: RenderNode, name: string): string | null {
      return asSSRElement(element).attributes[name] ?? null;
    },
    entries(element: RenderNode): Array<[string, string]> {
      return Object.entries(asSSRElement(element).attributes);
    },
    set(element: RenderNode, name: string, value: string): void {
      asSSRElement(element).attributes[name] = value;
    },
    remove(element: RenderNode, name: string): void {
      delete asSSRElement(element).attributes[name];
    },
    setProperty(_element: RenderNode, _name: string, _value: unknown): void {
      // Runtime-only DOM properties have no server-side representation.
    },
    toggle(element: RenderNode, name: string, enabled: boolean): void {
      if (enabled) asSSRElement(element).attributes[name] = "";
      else delete asSSRElement(element).attributes[name];
    },
    setHTML(element: RenderNode, value: string | null): void {
      const target = asSSRElement(element);
      if (value === null) {
        delete target.innerHTML;
        return;
      }
      if (target.children.length > 0) {
        throw new Error("[vynn]: An element cannot have both the html prop and children.");
      }
      target.innerHTML = value;
    },
    getHTML(element: RenderNode): string {
      return asSSRElement(element).innerHTML ?? "";
    },
    hasChildren(element: RenderNode): boolean {
      return asSSRElement(element).children.length > 0;
    },
    hasRawHTML(element: RenderNode): boolean {
      return asSSRElement(element).innerHTML !== undefined;
    },
  };

  return { platform: "server", nodes, attributes };
}
