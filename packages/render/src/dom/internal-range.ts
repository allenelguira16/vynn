import { INTERNAL_RANGE_END_MARKER, INTERNAL_RANGE_START_MARKER } from "../const";
import { getRenderHostOrUndefined } from "../host";

function getParent(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) return operations.parent(node) as Node | null;
  return node.parentNode;
}

function getPreviousSibling(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) return operations.previousSibling(node) as Node | null;
  return node.previousSibling;
}

function getFirstChild(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) return operations.firstChild(node) as Node | null;
  return node.firstChild;
}

function getNextSibling(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) return operations.nextSibling(node) as Node | null;
  return node.nextSibling;
}

function getNodeKind(node: Node): string {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) return operations.kind(node);
  switch (node.nodeType) {
    case Node.ELEMENT_NODE: return "element";
    case Node.TEXT_NODE: return "text";
    case Node.COMMENT_NODE: return "comment";
    case Node.DOCUMENT_FRAGMENT_NODE: return "fragment";
    default: return "other";
  }
}

function getNodeText(node: Node): string {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) return operations.text(node);
  return node.nodeValue ?? "";
}

function removeNode(node: Node): void {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) {
    operations.remove(node);
    return;
  }
  node.parentNode?.removeChild(node);
}

/**
 * Returns true when a node is enclosed by an internal SSR range.
 *
 * The scan walks previous siblings from the node towards its ancestors. A
 * depth counter keeps nested ranges balanced without adding attributes to
 * every resource element.
 */
export function isWithinInternalRange(node: Node): boolean {
  let current: Node | null = node;

  while (current) {
    const parent = getParent(current);
    if (!parent) break;

    let depth = 0;
    let sibling = getPreviousSibling(current);

    while (sibling) {
      if (isInternalRangeEnd(sibling)) {
        depth++;
      } else if (isInternalRangeStart(sibling)) {
        if (depth === 0) return true;
        depth--;
      }

      sibling = getPreviousSibling(sibling);
    }

    current = parent;
  }

  return false;
}

/** Removes internal range delimiters while preserving their contents. */
export function removeInternalRangeMarkers(root: Node): void {
  let child = getFirstChild(root);

  while (child) {
    const next = getNextSibling(child);

    if (isInternalRangeMarker(child)) {
      removeNode(child);
    } else {
      removeInternalRangeMarkers(child);
    }

    child = next;
  }
}

function isInternalRangeMarker(node: Node): node is Comment {
  return isInternalRangeStart(node) || isInternalRangeEnd(node);
}

function isInternalRangeStart(node: Node): node is Comment {
  return getNodeKind(node) === "comment" &&
    getNodeText(node) === INTERNAL_RANGE_START_MARKER;
}

function isInternalRangeEnd(node: Node): node is Comment {
  return getNodeKind(node) === "comment" &&
    getNodeText(node) === INTERNAL_RANGE_END_MARKER;
}
