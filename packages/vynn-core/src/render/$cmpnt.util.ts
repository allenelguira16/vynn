import { disposeOwner, getOwnerCleanups, type Owner } from "../life-cycle/owner";

/**
 * Associates lifecycle markers and renderer anchors with their owning scopes.
 *
 * Renderer operations use these associations to dispose nested Owners
 * synchronously. External DOM removal does not implicitly unmount an app.
 */
export const rootNodes = new WeakMap<Node, Owner>();
const nodeOwners = new WeakMap<Node, Set<Owner>>();
const ownerNodes = new WeakMap<Owner, Set<Node>>();
const renderSlotNodeOwners = new WeakMap<Node, Set<Owner>>();
const renderSlotOwnerNodes = new WeakMap<Owner, Set<Node>>();
const renderSlotOwnerCleanups = new WeakSet<Owner>();

/**
 * Registers an Owner for a DOM anchor or host node.
 *
 * rootNodes retains the first Owner for component marker lookups. nodeOwners
 * tracks every scope associated with the same Node.
 */
export function registerOwnerNode(node: Node, owner: Owner): void {
  if (owner.disposed) return;

  let nodes = ownerNodes.get(owner);

  if (!nodes) {
    nodes = new Set<Node>();
    ownerNodes.set(owner, nodes);

    // Release reverse references when this Owner is disposed. This matters
    // when a renderer reuses a DOM node for a later list row or branch.
    getOwnerCleanups(owner).push(() => {
      for (const registeredNode of nodes!) {
        unregisterOwnerNode(registeredNode, owner);
      }

      nodes!.clear();
      ownerNodes.delete(owner);
    });
  }

  if (nodes.has(node)) return;
  nodes.add(node);

  let owners = nodeOwners.get(node);

  if (!owners) {
    owners = new Set<Owner>();
    nodeOwners.set(node, owners);
  }

  owners.add(owner);
  if (!rootNodes.has(node)) rootNodes.set(node, owner);
}

/** Returns whether a DOM node already belongs to a more specific lifecycle scope. */
export function hasRegisteredOwnerNode(node: Node): boolean {
  return nodeOwners.has(node);
}

/**
 * Associates every concrete node produced by an accessor-backed render slot
 * with its lifecycle Owner. Unlike component markers, these associations are
 * reference-counted across the complete slot output, so removing one sibling
 * cannot dispose a slot whose other siblings are still mounted.
 */
export function registerRenderSlotOwnerNodes(
  nodes: readonly Node[],
  owner: Owner,
): void {
  if (owner.disposed || nodes.length === 0) return;

  let ownedNodes = renderSlotOwnerNodes.get(owner);
  if (!ownedNodes) {
    ownedNodes = new Set<Node>();
    renderSlotOwnerNodes.set(owner, ownedNodes);

    if (!renderSlotOwnerCleanups.has(owner)) {
      renderSlotOwnerCleanups.add(owner);
      getOwnerCleanups(owner).push(() => {
        const currentNodes = renderSlotOwnerNodes.get(owner);
        if (!currentNodes) return;

        for (const node of currentNodes) {
          const owners = renderSlotNodeOwners.get(node);
          owners?.delete(owner);
          if (owners?.size === 0) renderSlotNodeOwners.delete(node);
        }

        currentNodes.clear();
        renderSlotOwnerNodes.delete(owner);
        renderSlotOwnerCleanups.delete(owner);
      });
    }
  }

  for (const node of nodes) {
    if (ownedNodes.has(node)) continue;
    ownedNodes.add(node);

    let owners = renderSlotNodeOwners.get(node);
    if (!owners) {
      owners = new Set<Owner>();
      renderSlotNodeOwners.set(node, owners);
    }

    owners.add(owner);
  }
}

/** Releases one node's slot ownership and disposes completed slot scopes. */
function disposeRenderSlotOwners(
  node: Node,
  scopeOwner?: Owner,
): void {
  const owners = renderSlotNodeOwners.get(node);
  if (!owners) return;

  const errors: unknown[] = [];

  for (const owner of [...owners]) {
    owners.delete(owner);
    const ownedNodes = renderSlotOwnerNodes.get(owner);
    ownedNodes?.delete(node);

    if (ownedNodes && ownedNodes.size > 0) continue;
    renderSlotOwnerNodes.delete(owner);

    // A nested insertion may remove one node while preserving an ancestor
    // scope. That ancestor remains owned by its own parent lifecycle.
    if (scopeOwner && isOwnerOrAncestor(owner, scopeOwner)) continue;
    if (owner.disposed) continue;

    try {
      disposeOwner(owner);
    } catch (error) {
      errors.push(error);
    }
  }

  if (owners.size === 0) renderSlotNodeOwners.delete(node);

  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    throw new AggregateError(errors, "[Vynn] Multiple render slot cleanups failed.");
  }
}

/** Removes one Owner association without affecting other Owners on the node. */
export function unregisterOwnerNode(node: Node, owner: Owner): void {
  const nodes = ownerNodes.get(owner);
  if (!nodes?.delete(node)) return;

  const owners = nodeOwners.get(node);
  if (!owners) return;

  owners.delete(owner);

  if (owners.size === 0) {
    nodeOwners.delete(node);
    rootNodes.delete(node);
  } else if (rootNodes.get(node) === owner) {
    rootNodes.set(node, owners.values().next().value!);
  }
}

/** Returns whether a node is a registered component or range marker. */
export function isRootNode(node: Node): boolean {
  return rootNodes.has(node);
}

function visitNodeTree(node: Node, callback: (node: Node) => void): void {
  const stack: Node[] = [node];

  while (stack.length > 0) {
    const current = stack.pop()!;
    callback(current);

    let child = current.firstChild;
    while (child) {
      stack.push(child);
      child = child.nextSibling;
    }
  }
}

function disposeOwners(owners: Set<Owner>): void {
  const errors: unknown[] = [];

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

/** Collects every Owner anchored in the supplied subtree. */
function collectNodeOwners(node: Node, owners: Set<Owner>): void {
  visitNodeTree(node, (current) => {
    const associatedOwners = nodeOwners.get(current);

    if (associatedOwners) {
      for (const owner of associatedOwners) owners.add(owner);
    }
  });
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
  const owners = new Set<Owner>();
  collectNodeOwners(node, owners);

  if (scopeOwner) {
    for (const owner of owners) {
      if (isOwnerOrAncestor(owner, scopeOwner)) owners.delete(owner);
    }
  }

  disposeOwners(owners);
}

/** Disposes descendant Owners while preserving an element's own scope. */
export function disposeDescendantNodeOwners(node: Node, scopeOwner?: Owner): void {
  const owners = new Set<Owner>();
  let child = node.firstChild;

  while (child) {
    collectNodeOwners(child, owners);
    child = child.nextSibling;
  }

  if (scopeOwner) {
    for (const owner of owners) {
      if (isOwnerOrAncestor(owner, scopeOwner)) owners.delete(owner);
    }
  }

  disposeOwners(owners);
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
  const parent = node.parentNode;
  if (!parent) return;

  try {
    if (options.disposeOwners !== false) {
      let failure: unknown;
      let failed = false;

      try {
        disposeNodeOwners(node, options.scopeOwner);
      } catch (error) {
        failed = true;
        failure = error;
      }

      try {
        disposeRenderSlotOwners(node, options.scopeOwner);
      } catch (error) {
        if (failed) {
          throw new AggregateError(
            [failure, error],
            "[Vynn] Node and render slot cleanup both failed.",
          );
        }
        throw error;
      }

      if (failed) throw failure;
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
    if (node.parentNode === parent) {
      parent.removeChild(node);
    }
  }
}
