import { disposeOwner, getOwnerCleanups, type Owner } from "@vynn/reactivity";
import { getRenderHostOrUndefined } from "../host";

function getManagedNodeParent(node: Node): Node | null {
  const host = getRenderHostOrUndefined();
  const operations = host?.nativeDOM ? undefined : host?.nodes;
  if (operations?.isNode(node)) return operations.parent(node) as Node | null;
  return node.parentNode;
}

function getManagedNodeFirstChild(node: Node): Node | null {
  const host = getRenderHostOrUndefined();
  const operations = host?.nativeDOM ? undefined : host?.nodes;
  if (operations?.isNode(node)) return operations.firstChild(node) as Node | null;
  return node.firstChild;
}

function getManagedNodeNextSibling(node: Node): Node | null {
  const host = getRenderHostOrUndefined();
  const operations = host?.nativeDOM ? undefined : host?.nodes;
  if (operations?.isNode(node)) return operations.nextSibling(node) as Node | null;
  return node.nextSibling;
}

function getManagedNodeKind(node: Node): string {
  const host = getRenderHostOrUndefined();
  const operations = host?.nativeDOM ? undefined : host?.nodes;
  if (operations?.isNode(node)) return operations.kind(node);
  switch (node.nodeType) {
    case Node.ELEMENT_NODE: return "element";
    case Node.TEXT_NODE: return "text";
    case Node.COMMENT_NODE: return "comment";
    case Node.DOCUMENT_FRAGMENT_NODE: return "fragment";
    default: return "other";
  }
}

function removeManagedDOMNode(node: Node): void {
  const host = getRenderHostOrUndefined();
  const operations = host?.nativeDOM ? undefined : host?.nodes;
  if (operations?.isNode(node)) {
    operations.remove(node);
    return;
  }
  node.parentNode?.removeChild(node);
}

/**
 * Associates renderer anchors and managed slot ranges with their owning scopes.
 *
 * Renderer operations use these associations to dispose nested Owners
 * synchronously. External DOM removal does not implicitly unmount an app.
 */
export const rootNodes = new WeakMap<Node, Owner>();
type OwnerAssociation = Owner | Owner[];
type NodeAssociation = Node | Node[];

const nodeOwners = new WeakMap<Node, OwnerAssociation>();
const ownerNodes = new WeakMap<Owner, NodeAssociation>();
type NodeCleanupEntry = (() => void) | (() => void)[];

const nodeCleanups = new WeakMap<Node, NodeCleanupEntry>();
const childOwnerScopes = new WeakMap<Element, Set<Owner>>();

// Stable $for rows dispose their entire Owner subtree before the parent range
// effect removes the returned root nodes. Remember that completed lifecycle
// teardown so the later DOM removal does not walk the same subtree again.
const ownersWithPreDisposedNodes = new WeakSet<Owner>();
const ownersWithElidableSlotCleanup = new WeakSet<Owner>();
const nodesWithDisposedScopes = new WeakSet<Node>();

/**
 * Mark all root nodes registered to this Owner as lifecycle-disposed on teardown.
 */
export function markOwnerNodesForFastRemoval(
  owner: Owner,
  elideSlotCleanup = false,
): void {
  if (owner.disposed) return;
  ownersWithPreDisposedNodes.add(owner);
  if (elideSlotCleanup) ownersWithElidableSlotCleanup.add(owner);
}

/** Whether scalar slots can rely on their row Owner instead of node cleanup entries. */
export function isOwnerSlotCleanupElidable(owner: Owner): boolean {
  return ownersWithElidableSlotCleanup.has(owner);
}

/**
 * Registers an Owner for a DOM anchor or host node.
 *
 * rootNodes retains the first Owner for managed scope lookups. nodeOwners
 * tracks every scope associated with the same Node.
 */
export function registerOwnerNode(node: Node, owner: Owner): void {
  if (owner.disposed) return;

  // A reused DOM node starts a fresh lifecycle association.
  nodesWithDisposedScopes.delete(node);

  const registeredNodes = ownerNodes.get(owner);

  if (!registeredNodes) {
    // Keep the common single-node case allocation-free. Rows with several
    // nodes use a compact array rather than allocating a Set per Owner.
    ownerNodes.set(owner, node);

    // Release reverse references when this Owner is disposed. This matters
    // when a renderer reuses a DOM node for a later list row or branch.
    getOwnerCleanups(owner).push(() => {
      const markDisposedNodes = ownersWithPreDisposedNodes.delete(owner);
      ownersWithElidableSlotCleanup.delete(owner);

      while (true) {
        const currentNodes = ownerNodes.get(owner);
        let node: Node | undefined;

        if (Array.isArray(currentNodes)) {
          node = currentNodes[currentNodes.length - 1];
          if (!node) break;
        } else if (currentNodes) {
          node = currentNodes;
        } else {
          break;
        }

        unregisterOwnerNode(node, owner);

        // A shared node may still belong to another live Owner. Only mark it
        // when this was the final owner association on the node.
        if (markDisposedNodes && !nodeOwners.has(node)) {
          nodesWithDisposedScopes.add(node);
        }
      }

      ownerNodes.delete(owner);
    });
  } else if (Array.isArray(registeredNodes)) {
    if (registeredNodes.includes(node)) return;
    registeredNodes.push(node);
  } else {
    if (registeredNodes === node) return;
    ownerNodes.set(owner, [registeredNodes, node]);
  }

  const registeredOwners = nodeOwners.get(node);

  if (!registeredOwners) {
    nodeOwners.set(node, owner);
  } else if (Array.isArray(registeredOwners)) {
    if (!registeredOwners.includes(owner)) registeredOwners.push(owner);
  } else if (registeredOwners !== owner) {
    nodeOwners.set(node, [registeredOwners, owner]);
  }

  if (!rootNodes.has(node)) rootNodes.set(node, owner);
}

/**
 * Registers a renderer child scope against its host element without adding a
 * synthetic DOM marker. Raw-HTML replacement can then dispose the slot even
 * when the slot currently renders no nodes.
 */
export function registerChildOwnerScope(element: Element, owner: Owner): void {
  if (owner.disposed) return;

  let scopes = childOwnerScopes.get(element);
  if (!scopes) {
    scopes = new Set<Owner>();
    childOwnerScopes.set(element, scopes);
  }

  scopes.add(owner);
  getOwnerCleanups(owner).push(() => {
    scopes!.delete(owner);
    if (scopes!.size === 0) childOwnerScopes.delete(element);
  });
}

/** Returns whether the element currently has a live renderer child scope. */
export function hasChildOwnerScopes(element: Element): boolean {
  if (
    (childOwnerScopes.get(element)?.size ?? 0) > 0 ||
    nodeCleanups.has(element)
  ) {
    return true;
  }

  let found = false;
  visitNodeTree(element, (node) => {
    if (node === element) return;

    if (
      nodeOwners.has(node) ||
      nodeCleanups.has(node) ||
      (getManagedNodeKind(node) === "element" &&
        (childOwnerScopes.get(node as Element)?.size ?? 0) > 0)
    ) {
      found = true;
    }
  });

  return found;
}

/** Disposes renderer child scopes and slot effects registered under an element. */
export function disposeChildOwnerScopes(element: Element): void {
  const scopes = new Set(childOwnerScopes.get(element) ?? []);
  const cleanups = new Set<() => void>();
  collectNodeCleanups(element, cleanups);

  if (scopes.size === 0 && cleanups.size === 0) return;
  disposeNodeScopes(scopes, cleanups);
}

/**
 * Returns whether a node is registered to the supplied owner or one of its
 * descendants.
 */
export function hasRegisteredOwnerNodeInScope(node: Node, scopeOwner: Owner): boolean {
  const owners = nodeOwners.get(node);
  if (!owners) return false;

  const isInScope = (owner: Owner): boolean => {
    let current: Owner | null = owner;

    while (current) {
      if (current === scopeOwner) return true;
      current = current.parent;
    }

    return false;
  };

  if (Array.isArray(owners)) {
    for (const owner of owners) {
      if (isInScope(owner)) return true;
    }
    return false;
  }

  return isInScope(owners);
}

/**
 * Returns whether a node has an owner association outside a previous render
 * generation. Stable structural scopes, such as keyed rows, retain ownership
 * when a parent render generation is replaced.
 */
export function hasRegisteredOwnerNodeOutsideScope(
  node: Node,
  scopeOwner: Owner | undefined,
): boolean {
  const owners = nodeOwners.get(node);
  if (!owners || (Array.isArray(owners) && owners.length === 0)) return false;
  if (!scopeOwner) return true;

  const isOutsideScope = (owner: Owner): boolean => {
    let current: Owner | null = owner;

    while (current) {
      if (current === scopeOwner) return false;
      current = current.parent;
    }

    return true;
  };

  if (Array.isArray(owners)) {
    for (const owner of owners) {
      if (isOutsideScope(owner)) return true;
    }
    return false;
  }

  return isOutsideScope(owners);
}

/**
 * Registers slot cleanup against a stable DOM anchor without allocating an
 * Owner. This is used by anchored insertions whose lifecycle is already
 * contained by the surrounding structural Owner.
 */
export function registerNodeCleanup(node: Node, cleanup: () => void): void {
  const current = nodeCleanups.get(node);

  if (!current) {
    nodeCleanups.set(node, cleanup);
  } else if (typeof current === "function") {
    if (current !== cleanup) nodeCleanups.set(node, [current, cleanup]);
  } else if (!current.includes(cleanup)) {
    current.push(cleanup);
  }
}

/** Removes a slot cleanup and releases its registry entry when empty. */
export function unregisterNodeCleanup(node: Node, cleanup: () => void): void {
  const current = nodeCleanups.get(node);
  if (!current) return;

  if (current === cleanup) {
    nodeCleanups.delete(node);
    return;
  }

  if (typeof current === "function") return;

  const cleanupIndex = current.indexOf(cleanup);
  if (cleanupIndex === -1) return;
  current.splice(cleanupIndex, 1);

  if (current.length === 0) {
    nodeCleanups.delete(node);
  } else if (current.length === 1) {
    nodeCleanups.set(node, current[0]!);
  }
}

/** Returns whether a node has a slot cleanup registered against it. */
export function hasRegisteredNodeCleanup(node: Node): boolean {
  return nodeCleanups.has(node);
}

/** Returns whether a DOM node already belongs to a more specific lifecycle scope. */
export function hasRegisteredOwnerNode(node: Node): boolean {
  return nodeOwners.has(node);
}

/** Removes one Owner association without affecting other Owners on the node. */
export function unregisterOwnerNode(node: Node, owner: Owner): void {
  const nodes = ownerNodes.get(owner);
  if (!nodes) return;

  if (Array.isArray(nodes)) {
    const nodeIndex = nodes.indexOf(node);
    if (nodeIndex === -1) return;
    nodes.splice(nodeIndex, 1);

    if (nodes.length === 0) {
      ownerNodes.delete(owner);
    } else if (nodes.length === 1) {
      ownerNodes.set(owner, nodes[0]!);
    }
  } else {
    if (nodes !== node) return;
    ownerNodes.delete(owner);
  }

  const owners = nodeOwners.get(node);
  if (!owners) return;

  if (Array.isArray(owners)) {
    const ownerIndex = owners.indexOf(owner);
    if (ownerIndex === -1) return;
    owners.splice(ownerIndex, 1);

    if (owners.length === 0) {
      nodeOwners.delete(node);
      rootNodes.delete(node);
    } else if (owners.length === 1) {
      const remainingOwner = owners[0]!;
      nodeOwners.set(node, remainingOwner);
      if (rootNodes.get(node) === owner) rootNodes.set(node, remainingOwner);
    } else if (rootNodes.get(node) === owner) {
      rootNodes.set(node, owners[0]!);
    }
  } else if (owners === owner) {
    nodeOwners.delete(node);
    rootNodes.delete(node);
  }
}

/** Returns whether a node is a registered managed scope or range marker. */
export function isRootNode(node: Node): boolean {
  return rootNodes.has(node);
}

function visitNodeTree(node: Node, callback: (node: Node) => void): void {
  const stack: Node[] = [node];

  while (stack.length > 0) {
    const current = stack.pop()!;
    callback(current);

    // Stable list rows already completed their Owner teardown. Their
    // descendants contain no remaining lifecycle work to discover.
    if (nodesWithDisposedScopes.has(current)) continue;

    let child = getManagedNodeFirstChild(current);
    while (child) {
      stack.push(child);
      child = getManagedNodeNextSibling(child);
    }
  }
}

/** Collects every Owner anchored in the supplied subtree. */
function collectNodeOwners(node: Node, owners: Set<Owner>): void {
  visitNodeTree(node, (current) => {
    const associatedOwners = nodeOwners.get(current);

    if (Array.isArray(associatedOwners)) {
      for (const owner of associatedOwners) owners.add(owner);
    } else if (associatedOwners) {
      owners.add(associatedOwners);
    }
  });
}

/** Collects slot cleanups anchored in the supplied subtree. */
function collectNodeCleanups(node: Node, cleanups: Set<() => void>): void {
  visitNodeTree(node, (current) => {
    const associatedCleanups = nodeCleanups.get(current);

    if (typeof associatedCleanups === "function") {
      cleanups.add(associatedCleanups);
    } else if (associatedCleanups) {
      for (const cleanup of associatedCleanups) cleanups.add(cleanup);
    }
  });
}

function disposeNodeScopes(owners: Set<Owner>, cleanups: Set<() => void>): void {
  const errors: unknown[] = [];

  // Stop slot effects before disposing their current render generations.
  for (const cleanup of cleanups) {
    try {
      cleanup();
    } catch (error) {
      errors.push(error);
    }
  }

  for (const owner of owners) {
    try {
      disposeOwner(owner);
    } catch (error) {
      errors.push(error);
    }
  }

  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    throw new AggregateError(errors, "[Vynn] Multiple removed node cleanups failed.");
  }
}

function isOwnerOrAncestor(owner: Owner, scopeOwner: Owner): boolean {
  let current: Owner | null = scopeOwner;

  while (current) {
    if (current === owner) return true;
    current = current.parent;
  }

  return false;
}

/**
 * Disposes all Owners anchored inside a subtree, except the given scope Owner
 * and its ancestors. Those Owners own the range or host that is being updated.
 */
export function disposeNodeOwners(node: Node, scopeOwner?: Owner): void {
  if (nodesWithDisposedScopes.delete(node)) return;

  const owners = new Set<Owner>();
  const cleanups = new Set<() => void>();
  collectNodeOwners(node, owners);
  collectNodeCleanups(node, cleanups);

  if (scopeOwner) {
    for (const owner of owners) {
      if (isOwnerOrAncestor(owner, scopeOwner)) owners.delete(owner);
    }
  }

  disposeNodeScopes(owners, cleanups);
}

/** Disposes descendant Owners while preserving an element's own scope. */
export function disposeDescendantNodeOwners(node: Node, scopeOwner?: Owner): void {
  const owners = new Set<Owner>();
  const cleanups = new Set<() => void>();
  let child = getManagedNodeFirstChild(node);

  while (child) {
    const next = getManagedNodeNextSibling(child);
    collectNodeOwners(child, owners);
    collectNodeCleanups(child, cleanups);
    child = next;
  }

  if (scopeOwner) {
    for (const owner of owners) {
      if (isOwnerOrAncestor(owner, scopeOwner)) owners.delete(owner);
    }
  }

  disposeNodeScopes(owners, cleanups);
}

export type ManagedNodeRemovalOptions = {
  /** Preserve this Owner and its ancestors while disposing nested Owners. */
  scopeOwner?: Owner;
  /** Skip Owner disposal when the caller already disposed child scopes. */
  disposeOwners?: boolean;
};

/**
 * Removes one renderer-owned DOM node after synchronously disposing nested
 * Owners. External DOM changes do not trigger lifecycle disposal; callers must
 * unmount the owning root explicitly.
 */
export function removeManagedNode(
  node: Node,
  options: ManagedNodeRemovalOptions = {},
): void {
  const parent = getManagedNodeParent(node);
  if (!parent) return;

  try {
    if (options.disposeOwners !== false) {
      disposeNodeOwners(node, options.scopeOwner);
    }
  } finally {
    // A node removed during reconciliation no longer belongs to the preserved
    // scope. Remove its reverse association so later reuse can claim a new Owner.
    let scope = options.scopeOwner ?? null;

    while (scope) {
      unregisterOwnerNode(node, scope);
      scope = scope.parent;
    }

    // A nested Owner finalizer may already have removed this node.
    if (getManagedNodeParent(node) === parent) {
      removeManagedDOMNode(node);
    }
    nodesWithDisposedScopes.delete(node);
  }
}
