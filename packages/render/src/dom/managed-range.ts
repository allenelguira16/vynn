import {
  getRenderNodeNextSibling as getNextSibling,
  getRenderNodeParent as getParent,
  insertRenderNodeBefore as insertBefore,
} from "./node-operations";

/**
 * A live, contiguous sequence of renderer nodes bounded by two stable nodes.
 *
 * The boundary association is intentionally private to the renderer. It lets
 * removal of an outer range include nodes inserted later by nested regions,
 * without keeping a strong registry of every live range.
 */
const rangeEndByStart = new WeakMap<Node, Node>();

/** Records the stable end boundary for a range's start node. */
export function registerManagedRange(start: Node, end: Node): void {
  if (start === end) {
    throw new Error("[vynn/render]: A managed range requires distinct start and end nodes.");
  }

  rangeEndByStart.set(start, end);
}

/** Returns the registered end boundary, if the node starts a managed range. */
export function getManagedRangeEnd(start: Node): Node | undefined {
  return rangeEndByStart.get(start);
}

/**
 * Snapshots a contiguous range, including both boundaries.
 *
 * Returning undefined means either boundary is detached, the boundaries have
 * different parents, or the end boundary is no longer reachable from the start.
 */
export function collectManagedRangeNodes(
  start: Node,
  end?: Node,
): Node[] | undefined {
  const endNode = end ?? rangeEndByStart.get(start);
  if (!endNode) return undefined;

  const parent = getParent(start);
  if (!parent || getParent(endNode) !== parent) return undefined;

  const nodes: Node[] = [];
  let current: Node | null = start;

  while (current) {
    nodes.push(current);
    if (current === endNode) return nodes;
    current = getNextSibling(current);
  }

  return undefined;
}

/**
 * Moves every node in a range to a new parent, preserving source order.
 *
 * If the insertion point is inside the range, the operation is a no-op. This
 * avoids splitting a range through an accidental self-referential move.
 */
export function moveManagedRange(
  start: Node,
  end: Node,
  parent: Node,
  before: Node | null = null,
): boolean {
  const nodes = collectManagedRangeNodes(start, end);
  if (!nodes) return false;
  if (before && nodes.includes(before)) return true;

  for (const node of nodes) insertBefore(parent, node, before);
  return true;
}

/** Removes a snapshotted range through the caller's lifecycle-aware remover. */
export function removeManagedRange(
  start: Node,
  end: Node,
  remove: (node: Node) => void,
): boolean {
  const nodes = collectManagedRangeNodes(start, end);
  if (!nodes) return false;

  for (const node of nodes) remove(node);
  return true;
}

/**
 * Reconciles a managed range while preserving the position of already-correct
 * nodes. The callback owns removal semantics because each caller has a
 * different lifecycle policy for nodes that leave its range.
 */
export function reconcileManagedRangeNodes(
  parent: Node,
  start: Node,
  end: Node,
  previousNodes: readonly Node[],
  nextNodes: readonly Node[],
  remove: (parent: Node, node: Node) => void,
): boolean {
  if (getParent(start) !== parent || getParent(end) !== parent) return false;

  const nextSet = new Set(nextNodes);

  // First dispose nodes that are no longer part of the rendered value.
  for (const node of previousNodes) {
    if (nextSet.has(node) || getParent(node) !== parent) continue;
    remove(parent, node);
  }

  // Keep the remaining server-claimed/client nodes in place whenever possible.
  let cursor: Node | null = getNextSibling(start);

  for (const node of nextNodes) {
    if (node === cursor) {
      cursor = getNextSibling(cursor);
      continue;
    }

    insertBefore(parent, node, cursor && cursor !== end ? cursor : end);
  }

  // Snapshot remaining nodes before invoking cleanup. A nested range's
  // finalizer may remove multiple siblings, invalidating a live sibling cursor.
  const leftovers: Node[] = [];
  while (cursor && cursor !== end) {
    leftovers.push(cursor);
    cursor = getNextSibling(cursor);
  }

  for (const node of leftovers) {
    if (getParent(node) === parent) remove(parent, node);
  }

  return true;
}


/**
 * A stable handle for a structural region. The range owns node boundaries,
 * not an Owner: callers retain control over lifecycle and disposal semantics.
 */
export type ManagedRange = {
  readonly start: Node;
  readonly end: Node;
  getParent(): Node | null;
  collect(): Node[] | undefined;
  moveTo(parent: Node, before?: Node | null): boolean;
  remove(remove: (node: Node) => void): boolean;
  reconcile(
    parent: Node,
    previousNodes: readonly Node[],
    nextNodes: readonly Node[],
    remove: (parent: Node, node: Node) => void,
  ): boolean;
};

/** Creates a stable range handle and registers its start/end relationship. */
export function createManagedRange(start: Node, end: Node): ManagedRange {
  registerManagedRange(start, end);

  return {
    start,
    end,
    getParent: () => getParent(start),
    collect: () => collectManagedRangeNodes(start, end),
    moveTo: (parent, before = null) => moveManagedRange(start, end, parent, before),
    remove: (remove) => removeManagedRange(start, end, remove),
    reconcile: (parent, previousNodes, nextNodes, remove) =>
      reconcileManagedRangeNodes(parent, start, end, previousNodes, nextNodes, remove),
  };
}
