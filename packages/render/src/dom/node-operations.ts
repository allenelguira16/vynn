import { getRenderHostOrUndefined, type RenderNodeKind } from "../host";

export function getRenderNodeParent(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) return operations.parent(node) as Node | null;
  return node.parentNode;
}

export function getRenderNodeFirstChild(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) return operations.firstChild(node) as Node | null;
  return node.firstChild;
}

export function getRenderNodeNextSibling(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) return operations.nextSibling(node) as Node | null;
  return node.nextSibling;
}

export function getRenderNodePreviousSibling(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) return operations.previousSibling(node) as Node | null;
  return node.previousSibling;
}

/** Returns true for either a native DOM node or an opaque active-host node. */
export function isRenderNode(value: unknown): value is Node {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(value)) return true;
  return typeof Node !== "undefined" && value instanceof Node;
}

export function getRenderNodeKind(node: Node): RenderNodeKind {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) return operations.kind(node);
  if (typeof Node === "undefined" || !(node instanceof Node)) return "other";

  switch (node.nodeType) {
    case Node.ELEMENT_NODE: return "element";
    case Node.TEXT_NODE: return "text";
    case Node.COMMENT_NODE: return "comment";
    case Node.DOCUMENT_FRAGMENT_NODE: return "fragment";
    default: return "other";
  }
}

export function insertRenderNodeBefore(
  parent: Node,
  child: Node,
  before: Node | null = null,
): void {
  const operations = getRenderHostOrUndefined()?.nodes;

  if (
    operations &&
    operations.isNode(parent) &&
    operations.isNode(child) &&
    (before === null || operations.isNode(before))
  ) {
    operations.insertBefore(parent, child, before);
    return;
  }

  parent.insertBefore(child, before);
}

export function appendRenderNode(parent: Node, child: Node): void {
  insertRenderNodeBefore(parent, child, null);
}

export function removeRenderNode(node: Node): void {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) {
    operations.remove(node);
    return;
  }

  node.parentNode?.removeChild(node);
}

export function createRenderText(value: string): Text {
  const operations = getRenderHostOrUndefined()?.nodes;
  return (operations ? operations.createText(value) : document.createTextNode(value)) as Text;
}

export function createRenderComment(value: string): Comment {
  const operations = getRenderHostOrUndefined()?.nodes;
  return (operations ? operations.createComment(value) : document.createComment(value)) as Comment;
}

export function createRenderFragment(): DocumentFragment {
  const operations = getRenderHostOrUndefined()?.nodes;
  return (operations?.createFragment
    ? operations.createFragment()
    : document.createDocumentFragment()) as DocumentFragment;
}

export function setRenderText(node: Text, value: string): void {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) operations.setText(node, value);
  else node.data = value;
}

export function getRenderNodeText(node: Node): string {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) return operations.text(node);
  return node.textContent ?? "";
}

export function getRenderElementName(node: Node): string {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) return operations.elementName(node);
  return (node as Element).localName;
}

export function getRenderElementNamespace(node: Node): string | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) return operations.namespace(node);
  return (node as Element).namespaceURI;
}

export function isRenderTextNode(node: Node): node is Text {
  return getRenderNodeKind(node) === "text";
}
