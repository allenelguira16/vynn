import { findHydrationRangeEnd } from "./range.js";

export const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";
export const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
export const MATHML_NAMESPACE = "http://www.w3.org/1998/Math/MathML";

export type DOMNamespace = "html" | "svg" | "mathml";
export type RenderPrimitive = string | number | bigint | boolean | null | undefined;
export type RenderValue = RenderPrimitive | Node | readonly RenderValue[];

const DEFERRED_RENDER_VALUE = Symbol("vynn.deferred-render-value");

type DeferredRenderValue = {
  readonly [DEFERRED_RENDER_VALUE]: (parent: Node, before: Node | null) => RenderValue;
};

/** Defers creating a child subtree until its actual parent DOM range is ready. */
export function deferRenderValue(
  render: (parent: Node, before: Node | null) => RenderValue
): RenderValue {
  return { [DEFERRED_RENDER_VALUE]: render } as unknown as RenderValue;
}

function isDeferredRenderValue(value: unknown): value is DeferredRenderValue {
  return typeof value === "object" &&
    value !== null &&
    typeof (value as DeferredRenderValue)[DEFERRED_RENDER_VALUE] === "function";
}

/** Resolves deferred child values recursively without evaluating unrelated nodes. */
export function resolveDeferredRenderValue(
  value: RenderValue,
  parent: Node,
  before: Node | null
): RenderValue {
  if (isDeferredRenderValue(value)) {
    return resolveDeferredRenderValue(value[DEFERRED_RENDER_VALUE](parent, before), parent, before);
  }
  if (Array.isArray(value)) {
    let changed = false;
    const resolved = value.map(child => {
      const next = resolveDeferredRenderValue(child, parent, before);
      if (next !== child) changed = true;
      return next;
    });
    return changed ? resolved : value;
  }
  return value;
}

export function getNamespaceURI(namespace: DOMNamespace): string {
  switch (namespace) {
    case "svg":
      return SVG_NAMESPACE;
    case "mathml":
      return MATHML_NAMESPACE;
    default:
      return HTML_NAMESPACE;
  }
}

export function createElement(
  tag: string,
  namespace: DOMNamespace = "html",
  ownerDocument: Document = document
): Element {
  return namespace === "html"
    ? ownerDocument.createElement(tag)
    : ownerDocument.createElementNS(getNamespaceURI(namespace), tag);
}

export function createText(value: unknown, ownerDocument: Document = document): Text {
  return ownerDocument.createTextNode(toText(value));
}

export function toText(value: unknown): string {
  return value == null || typeof value === "boolean" ? "" : String(value);
}

export function isNode(value: unknown): value is Node {
  return typeof value === "object" &&
    value !== null &&
    typeof (value as Node).nodeType === "number";
}

/** Appends a JSX-like value without constructing an intermediate Node array. */
export function appendValue(
  parent: Node,
  value: RenderValue,
  before: Node | null = null
): void {
  value = resolveDeferredRenderValue(value, parent, before);
  if (value == null || typeof value === "boolean") return;

  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      appendValue(parent, value[index]!, before);
    }
    return;
  }

  if (typeof value === "string" || typeof value === "number" || typeof value === "bigint") {
    const doc = parent.ownerDocument ?? (parent.nodeType === 9 ? parent as Document : document);
    parent.insertBefore(doc.createTextNode(String(value)), before);
    return;
  }

  if (isNode(value)) {
    parent.insertBefore(value, before);
    return;
  }

  throw new TypeError("[Vynn] Renderer received a value that is not a DOM node or JSX child.");
}

/** HTML template descendants are stored in .content, not childNodes. */
function childContainer(parent: Node): ParentNode {
  if (
    parent.nodeType === 1 &&
    (parent as Element).namespaceURI === HTML_NAMESPACE &&
    (parent as Element).localName === "template"
  ) {
    return (parent as HTMLTemplateElement).content;
  }
  return parent as ParentNode;
}

/** Direct child access for compiler-generated stable paths. */
function nextLogicalSibling(node: Node): Node | null {
  if (node.nodeType === 8) {
    const comment = node as Comment;
    if (comment.data.startsWith("vynn:")) {
      const end = findHydrationRangeEnd(comment);
      if (end) return end.nextSibling;
    }
  }
  return node.nextSibling;
}

/** Dynamic ranges count as one logical child for compiler-generated paths. */
export function childAt(parent: Node, index: number): Node {
  if (!Number.isInteger(index) || index < 0) {
    throw new RangeError("[Vynn] Child indexes must be non-negative integers.");
  }

  let current: Node | null = childContainer(parent).firstChild;
  for (let cursor = 0; current && cursor < index; cursor++) {
    current = nextLogicalSibling(current);
  }

  if (!current) {
    throw new Error("[Vynn] Compiled child path did not match the template.");
  }
  return current;
}

/** Direct sibling access for compiler-generated stable paths. */
export function siblingAt(node: Node, offset: number): Node {
  if (!Number.isInteger(offset) || offset < 0) {
    throw new RangeError("[Vynn] Sibling offsets must be non-negative integers.");
  }

  let current: Node | null = node;
  for (let cursor = 0; current && cursor < offset; cursor++) {
    current = current.nextSibling;
  }

  if (!current) {
    throw new Error("[Vynn] Compiled sibling path did not match the cloned template.");
  }
  return current;
}
