import {
  disposeNodeOwners,
  removeManagedNode,
} from "./$cmpnt.util";
import type { Owner } from "../life-cycle/owner";

// Maps an owned range's first node to its terminal anchor. This is needed only
// for boundaries that intentionally survive as a unit, such as lazy hydration.
const rangeEndByStart = new WeakMap<Node, Node>();

export function registerNodeRange(start: Node, end: Node): void {
  rangeEndByStart.set(start, end);
}

/**
 * Removes a rendered node and, when it starts a managed range, the complete
 * range. The containing scope stays alive while child scopes are disposed.
 */
export function removeRenderedNode(
  parent: Node,
  node: Node,
  scopeOwner?: Owner,
): void {
  if (node.parentNode !== parent) return;

  const rangeEnd = rangeEndByStart.get(node);
  if (!rangeEnd || rangeEnd.parentNode !== parent) {
    removeManagedNode(node, { scopeOwner });
    return;
  }

  const range: Node[] = [];
  let current: Node | null = node;

  while (current) {
    range.push(current);
    if (current === rangeEnd) break;
    current = current.nextSibling;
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

/**
 * Reconciles a concrete child list against a parent and optional exclusive
 * insertion anchor. Walking backwards gives every node a stable reference:
 * the next desired node, or the caller's anchor. It also naturally handles
 * reorder, insertion, deletion, and nodes that nested render effects inserted
 * before this commit.
 */
export function reconcileRenderedNodes(
  parent: Node,
  previousNodes: readonly Node[],
  nextNodes: readonly Node[],
  before: Node | null = null,
  scopeOwner?: Owner,
): void {
  const retained = new Set(nextNodes);

  for (const previous of previousNodes) {
    if (retained.has(previous) || previous.parentNode !== parent) continue;
    removeRenderedNode(parent, previous, scopeOwner);
  }

  const anchor = before?.parentNode === parent ? before : null;
  let cursor = anchor;

  for (let index = nextNodes.length - 1; index >= 0; index--) {
    const current = nextNodes[index]!;

    if (current.parentNode !== parent || current.nextSibling !== cursor) {
      parent.insertBefore(current, cursor);
    }

    cursor = current;
  }
}

/**
 * Replaces one rendered node while respecting an owned range. If a start
 * anchor is replaced, the insertion point is captured after the full range.
 */
export function replaceRenderedNode(
  parent: Node,
  previousNode: Node,
  nextNode: Node,
  scopeOwner?: Owner,
): void {
  if (previousNode === nextNode) return;

  const rangeEnd = rangeEndByStart.get(previousNode);
  const lastNode = rangeEnd?.parentNode === parent ? rangeEnd : previousNode;
  const reference = lastNode.nextSibling;

  removeRenderedNode(parent, previousNode, scopeOwner);

  parent.insertBefore(
    nextNode,
    reference?.parentNode === parent ? reference : null,
  );
}
