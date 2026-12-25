export type ChildRegionOperations = {
  getParent(node: Node): Node | null;
  getNextSibling(node: Node): Node | null;
  insertBefore(parent: Node, node: Node, before: Node | null): void;
  remove(node: Node): void;
};

/**
 * Inserts missing nodes around already-claimed server nodes without moving
 * those that are already in their correct parent.
 */
export function insertInitialChildRegionNodes(
  parent: Node,
  nodes: readonly Node[],
  before: Node | null,
  operations: ChildRegionOperations,
): void {
  let previous: Node | null = null;

  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index]!;

    if (operations.getParent(node) === parent) {
      previous = node;
      continue;
    }

    let anchor: Node | null = null;

    if (previous && operations.getParent(previous) === parent) {
      anchor = operations.getNextSibling(previous);
    } else {
      for (let nextIndex = index + 1; nextIndex < nodes.length; nextIndex++) {
        const next = nodes[nextIndex]!;
        if (operations.getParent(next) === parent) {
          anchor = next;
          break;
        }
      }

      if (anchor === null && before && operations.getParent(before) === parent) {
        anchor = before;
      }
    }

    operations.insertBefore(parent, node, anchor);
    previous = node;
  }
}

/**
 * Reconciles the output of one host-element child slot.
 *
 * The slot's original right boundary is stable across updates. When no explicit
 * template anchor exists, that boundary is derived from the previous output.
 * Reconciliation runs from right to left so already-correct nodes are left in
 * place and reused DOM identity is preserved.
 */
export function reconcileChildRegionNodes(
  parent: Node,
  previousNodes: readonly Node[],
  nextNodes: readonly Node[],
  slotAnchor: Node | null,
  initialHydration: boolean,
  operations: ChildRegionOperations,
): void {
  if (previousNodes.length === 0) {
    if (initialHydration) {
      insertInitialChildRegionNodes(parent, nextNodes, slotAnchor, operations);
    } else {
      const reference =
        slotAnchor && operations.getParent(slotAnchor) === parent
          ? slotAnchor
          : null;

      for (const node of nextNodes) {
        operations.insertBefore(parent, node, reference);
      }
    }

    return;
  }

  let lastPreviousNode: Node | undefined;
  for (let index = previousNodes.length - 1; index >= 0; index--) {
    const candidate = previousNodes[index]!;
    if (operations.getParent(candidate) === parent) {
      lastPreviousNode = candidate;
      break;
    }
  }

  let reference =
    slotAnchor && operations.getParent(slotAnchor) === parent
      ? slotAnchor
      : lastPreviousNode
        ? operations.getNextSibling(lastPreviousNode)
        : null;

  for (let index = nextNodes.length - 1; index >= 0; index--) {
    const nextNode = nextNodes[index]!;

    if (
      operations.getParent(nextNode) === parent &&
      operations.getNextSibling(nextNode) === reference
    ) {
      reference = nextNode;
      continue;
    }

    operations.insertBefore(parent, nextNode, reference);
    reference = nextNode;
  }

  const nextSet = new Set(nextNodes);
  for (const previousNode of previousNodes) {
    if (
      !nextSet.has(previousNode) &&
      operations.getParent(previousNode) === parent
    ) {
      operations.remove(previousNode);
    }
  }
}
