import {
  disposeNodeOwners,
  removeManagedNode,
} from "./$cmpnt.util";
import type { Owner } from "../life-cycle/owner";

// Maps an owned range's first node to its terminal anchor. This is needed only
// for boundaries that intentionally survive as a unit, such as lazy hydration.
const rangeEndByStart = new WeakMap<Node, Node>();
const rangeEndNodes = new WeakSet<Node>();
let hasRegisteredNodeRanges = false;

export function registerNodeRange(start: Node, end: Node): void {
  rangeEndByStart.set(start, end);
  rangeEndNodes.add(end);
  hasRegisteredNodeRanges = true;
}

/**
 * A fast-path boundary must not cut through a registered lazy range. Ranges
 * are nested in the flattened node sequence, so a reverse depth scan detects
 * a start/end pair split across the boundary without allocating a stack.
 */
function isNodeRangeBoundarySafe(nodes: readonly Node[], boundary: number): boolean {
  if (!hasRegisteredNodeRanges) return true;

  let openRanges = 0;

  for (let index = nodes.length - 1; index >= 0; index--) {
    if (index === boundary - 1 && openRanges !== 0) return false;

    const current = nodes[index]!;
    if (rangeEndNodes.has(current)) openRanges++;
    if (rangeEndByStart.has(current)) openRanges--;

    if (openRanges < 0) return false;
  }

  return openRanges === 0;
}

/**
 * Removes a rendered node and, when it starts a managed range, the complete
 * range. The containing scope stays alive while child scopes are disposed.
 */
export function removeRenderedNode(
  parent: Node,
  node: Node,
  scopeOwner?: Owner,
  disposeOwners = true,
): void {
  if (node.parentNode !== parent) return;

  const rangeEnd = rangeEndByStart.get(node);
  if (!rangeEnd || rangeEnd.parentNode !== parent) {
    removeManagedNode(node, { scopeOwner, disposeOwners });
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
    removeManagedNode(node, { scopeOwner, disposeOwners });
    return;
  }

  try {
    if (disposeOwners) disposeNodeOwners(node, scopeOwner);
  } finally {
    for (const rangeNode of range) {
      removeManagedNode(rangeNode, { scopeOwner, disposeOwners: false });
    }
  }
}

/**
 * Checks whether a sequence is still contiguous immediately before its slot
 * anchor. expectedOffset aligns a contiguous node slice with its expected
 * position without allocating a Set or a sliced array.
 */
function areNodesContiguousBefore(
  parent: Node,
  nodes: readonly Node[],
  expectedNodes: readonly Node[],
  expectedOffset: number,
  before: Node | null,
): boolean {
  let cursor = before;

  for (let index = nodes.length - 1; index >= 0; index--) {
    const current = nodes[index]!;
    const expectedIndex = index - expectedOffset;

    if (
      expectedIndex >= 0 &&
      expectedIndex < expectedNodes.length &&
      current !== expectedNodes[expectedIndex]
    ) {
      return false;
    }
    if (current.parentNode !== parent) return false;

    // Rendered node arrays contain each node in a managed range, including
    // its end anchor. Verify actual sibling order rather than jumping to the
    // range end: the nodes between a start and end are part of this sequence.
    if (current.nextSibling !== cursor) return false;

    cursor = current;
  }

  return true;
}

/**
 * Reconciles a concrete child list against a parent and optional exclusive
 * insertion anchor. The common append and tail-removal cases avoid allocating
 * a retention Set and revisiting every desired node. Irregular layouts fall
 * through to the general backwards reconciler.
 */
export function reconcileRenderedNodes(
  parent: Node,
  previousNodes: readonly Node[],
  nextNodes: readonly Node[],
  before: Node | null = null,
  scopeOwner?: Owner,
  disposeRemovedOwners = true,
): void {
  const anchor = before?.parentNode === parent ? before : null;

  // Fast no-op: unchanged nodes are already in their committed positions.
  if (
    previousNodes.length === nextNodes.length &&
    areNodesContiguousBefore(parent, previousNodes, nextNodes, 0, anchor)
  ) {
    return;
  }

  // Fast append: keep the old prefix in place and insert only detached tail
  // nodes. If a nested effect or external mutation disturbed the layout, use
  // the full reconciler below to restore the exact desired order.
  if (
    previousNodes.length < nextNodes.length &&
    isNodeRangeBoundarySafe(nextNodes, previousNodes.length) &&
    areNodesContiguousBefore(parent, previousNodes, nextNodes, 0, anchor)
  ) {
    let canAppend = true;

    for (let index = previousNodes.length; index < nextNodes.length; index++) {
      const current = nextNodes[index]!;
      if (current === anchor || current.parentNode === parent) {
        canAppend = false;
        break;
      }
    }

    if (canAppend) {
      for (let index = previousNodes.length; index < nextNodes.length; index++) {
        parent.insertBefore(nextNodes[index]!, anchor);
      }
      return;
    }
  }


  // Fast prepend: keep the old suffix in place and insert only detached
  // leading nodes. This is the mirror image of append and is useful for
  // collections that grow at the front.
  if (
    previousNodes.length > 0 &&
    previousNodes.length < nextNodes.length &&
    areNodesContiguousBefore(
      parent,
      previousNodes,
      nextNodes,
      previousNodes.length - nextNodes.length,
      anchor,
    ) &&
    isNodeRangeBoundarySafe(nextNodes, nextNodes.length - previousNodes.length)
  ) {
    const reference = previousNodes[0]!;
    let canPrepend = true;

    for (let index = 0; index < nextNodes.length - previousNodes.length; index++) {
      const current = nextNodes[index]!;
      if (current === reference || current.parentNode === parent) {
        canPrepend = false;
        break;
      }
    }

    if (canPrepend) {
      for (let index = 0; index < nextNodes.length - previousNodes.length; index++) {
        parent.insertBefore(nextNodes[index]!, reference);
      }
      return;
    }
  }

  // Fast tail removal: the old list is contiguous and the desired list is an
  // exact prefix. Preserve the existing disposal order used by the fallback.
  if (
    previousNodes.length > nextNodes.length &&
    isNodeRangeBoundarySafe(previousNodes, nextNodes.length) &&
    areNodesContiguousBefore(parent, previousNodes, nextNodes, 0, anchor)
  ) {
    for (let index = nextNodes.length; index < previousNodes.length; index++) {
      removeRenderedNode(parent, previousNodes[index]!, scopeOwner, disposeRemovedOwners);
    }
    return;
  }


  // Fast prefix removal: the desired list is the old contiguous suffix.
  // Remove only the departing leading nodes; retained nodes need no placement
  // pass because their relative DOM order is already correct.
  if (
    previousNodes.length > nextNodes.length &&
    areNodesContiguousBefore(
      parent,
      previousNodes,
      nextNodes,
      previousNodes.length - nextNodes.length,
      anchor,
    ) &&
    isNodeRangeBoundarySafe(previousNodes, previousNodes.length - nextNodes.length)
  ) {
    for (let index = 0; index < previousNodes.length - nextNodes.length; index++) {
      removeRenderedNode(parent, previousNodes[index]!, scopeOwner, disposeRemovedOwners);
    }
    return;
  }

  const retained = new Set(nextNodes);

  for (const previous of previousNodes) {
    if (retained.has(previous) || previous.parentNode !== parent) continue;
    removeRenderedNode(parent, previous, scopeOwner, disposeRemovedOwners);
  }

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
