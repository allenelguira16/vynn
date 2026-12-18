import type { Owner } from "@vynn/reactivity";
import { disposeNodeOwners, removeManagedNode } from "./$cmpnt.util";
import { getRenderHostOrUndefined } from "../host";

const rangeEndByStart = new WeakMap<Node, Node>();

export function getRenderNodeParent(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) return operations.parent(node) as Node | null;
  return node.parentNode;
}

export function getRenderNodeNextSibling(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) return operations.nextSibling(node) as Node | null;
  return node.nextSibling;
}

export function insertRenderNode(parent: Node, child: Node, before: Node | null): void {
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

export function registerNodeRange(start: Node, end: Node): void {
  rangeEndByStart.set(start, end);
}

export function reconcileNodeRange(
  start: Node,
  end: Node,
  nextNodes: Node[],
  scopeOwner?: Owner,
): void {
  const parent = getRenderNodeParent(end);
  if (!parent || getRenderNodeParent(start) !== parent) return;

  let cursor: Node | null = getRenderNodeNextSibling(start);

  for (const node of nextNodes) {
    if (node === cursor) {
      cursor = getRenderNodeNextSibling(cursor);
      continue;
    }

    insertRenderNode(parent, node, cursor && cursor !== end ? cursor : end);
  }

  // Snapshot leftovers before disposing nested ranges because a child
  // finalizer may remove several siblings at once.
  const leftovers: Node[] = [];
  while (cursor && cursor !== end) {
    leftovers.push(cursor);
    cursor = getRenderNodeNextSibling(cursor);
  }

  const nextSet = new Set(nextNodes);
  for (const node of leftovers) {
    if (!nextSet.has(node) && getRenderNodeParent(node) === parent) {
      removeRenderedNode(parent, node, scopeOwner);
    }
  }
}

export function removeNodeRange(start: Node, end: Node, scopeOwner?: Owner): void {
  const parent = getRenderNodeParent(start);

  if (parent && getRenderNodeParent(end) === parent) {
    const contents: Node[] = [];
    let current = getRenderNodeNextSibling(start);

    while (current && current !== end) {
      contents.push(current);
      current = getRenderNodeNextSibling(current);
    }

    for (const node of contents) {
      removeManagedNode(node, { scopeOwner, disposeOwners: false });
    }
  }

  removeManagedNode(start, { scopeOwner, disposeOwners: false });
  removeManagedNode(end, { scopeOwner, disposeOwners: false });
}

export function removeRenderedNode(
  parent: Node,
  node: Node,
  scopeOwner?: Owner,
): void {
  if (getRenderNodeParent(node) !== parent) return;

  const rangeEnd = rangeEndByStart.get(node);
  if (!rangeEnd || getRenderNodeParent(rangeEnd) !== parent) {
    removeManagedNode(node, { scopeOwner });
    return;
  }

  const range: Node[] = [];
  let current: Node | null = node;

  while (current) {
    range.push(current);
    if (current === rangeEnd) break;
    current = getRenderNodeNextSibling(current);
  }

  if (range.at(-1) !== rangeEnd) {
    removeManagedNode(node, { scopeOwner });
    return;
  }

  try {
    disposeNodeOwners(node, scopeOwner);
  } finally {
    for (const rangeNode of range) {
      removeManagedNode(rangeNode, { scopeOwner, disposeOwners: false });
    }
  }
}

export function replaceRenderedNode(
  parent: Node,
  previousNode: Node,
  nextNode: Node,
  scopeOwner?: Owner,
): void {
  if (previousNode === nextNode) return;

  const rangeEnd = rangeEndByStart.get(previousNode);
  const lastNode = rangeEnd && getRenderNodeParent(rangeEnd) === parent
    ? rangeEnd
    : previousNode;
  const reference = getRenderNodeNextSibling(lastNode);

  removeRenderedNode(parent, previousNode, scopeOwner);
  insertRenderNode(
    parent,
    nextNode,
    reference && getRenderNodeParent(reference) === parent ? reference : null,
  );
}
