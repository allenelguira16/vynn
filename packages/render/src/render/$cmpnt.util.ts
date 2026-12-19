import { disposeOwner, getOwnerCleanups, type Owner } from "@vynn/reactivity";
import { getRenderHostOrUndefined } from "../host";

function getManagedNodeParent(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.nativeDOM) return operations.parent(node) as Node | null;
  if (operations?.isNode(node)) return operations.parent(node) as Node | null;
  return node.parentNode;
}

function getManagedNodeFirstChild(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.nativeDOM) return operations.firstChild(node) as Node | null;
  if (operations?.isNode(node)) return operations.firstChild(node) as Node | null;
  return node.firstChild;
}

function getManagedNodeNextSibling(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.nativeDOM) return operations.nextSibling(node) as Node | null;
  if (operations?.isNode(node)) return operations.nextSibling(node) as Node | null;
  return node.nextSibling;
}

function getManagedNodeKind(node: Node): string {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.nativeDOM) return operations.kind(node);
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
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.nativeDOM) {
    operations.remove(node);
    return;
  }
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
type OwnerAssociation = Set<Owner>;
type NodeAssociation = Node | Set<Node>;

const nodeOwners = new WeakMap<Node, OwnerAssociation>();
const ownerNodes = new WeakMap<Owner, NodeAssociation>();
type NodeCleanupEntry = (() => void) | Set<() => void>;

const nodeCleanups = new WeakMap<Node, NodeCleanupEntry>();
const childOwnerScopes = new WeakMap<Element, Set<Owner>>();

/**
 * Registers an Owner for a DOM anchor or host node.
 *
 * rootNodes retains the first Owner for managed scope lookups. nodeOwners
 * tracks every scope associated with the same Node.
 */
export function registerOwnerNode(
  node: Node,
  owner: Owner,
  trackReverse = true,
): void {
  if (owner.disposed) return;

  const registeredNodes = trackReverse ? ownerNodes.get(owner) : undefined;

  if (trackReverse && !registeredNodes) {
    // The common case is one root node per component Owner. Store that
    // association directly and promote to a Set only when a second node
    // is registered.
    ownerNodes.set(owner, node);

    // Release reverse references when this Owner is disposed. This matters
    // when a renderer reuses a DOM node for a later list row or branch.
    getOwnerCleanups(owner).push(() => {
      const currentNodes = ownerNodes.get(owner);

      if (currentNodes instanceof Set) {
        for (const registeredNode of currentNodes) {
          unregisterOwnerNode(registeredNode, owner);
        }
      } else if (currentNodes) {
        unregisterOwnerNode(currentNodes, owner);
      }

      ownerNodes.delete(owner);
    });
  } else if (trackReverse && registeredNodes instanceof Set) {
    if (registeredNodes.has(node)) return;
    registeredNodes.add(node);
  } else if (trackReverse && registeredNodes === node) {
    return;
  } else if (trackReverse && registeredNodes) {
    ownerNodes.set(owner, new Set<Node>([registeredNodes as Node, node]));
  }

  const primaryOwner = rootNodes.get(node);
  const sharedOwners = nodeOwners.get(node);

  if (sharedOwners) {
    sharedOwners.add(owner);
  } else if (!primaryOwner) {
    rootNodes.set(node, owner);
  } else if (primaryOwner !== owner) {
    // Most nodes have exactly one Owner. Keep that common association only in
    // rootNodes and allocate the secondary Set only when a node is shared.
    nodeOwners.set(node, new Set([primaryOwner, owner]));
  }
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
      rootNodes.has(node) ||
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
  collectNodeScopes(element, undefined, cleanups);

  if (scopes.size === 0 && cleanups.size === 0) return;
  disposeNodeScopes(scopes, cleanups);
}

/**
 * Returns whether a node is registered to the supplied owner or one of its
 * descendants.
 */
export function hasRegisteredOwnerNodeInScope(node: Node, scopeOwner: Owner): boolean {
  const sharedOwners = nodeOwners.get(node);
  const primaryOwner = rootNodes.get(node);
  if (!sharedOwners && !primaryOwner) return false;

  const isInScope = (owner: Owner): boolean => {
    let current: Owner | null = owner;

    while (current) {
      if (current === scopeOwner) return true;
      current = current.parent;
    }

    return false;
  };

  if (sharedOwners) {
    for (const owner of sharedOwners) {
      if (isInScope(owner)) return true;
    }
    return false;
  }

  return isInScope(primaryOwner!);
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
  const sharedOwners = nodeOwners.get(node);
  const primaryOwner = rootNodes.get(node);
  if (!sharedOwners && !primaryOwner) return false;
  if (!scopeOwner) return true;

  const isOutsideScope = (owner: Owner): boolean => {
    let current: Owner | null = owner;

    while (current) {
      if (current === scopeOwner) return false;
      current = current.parent;
    }

    return true;
  };

  if (sharedOwners) {
    for (const owner of sharedOwners) {
      if (isOutsideScope(owner)) return true;
    }
    return false;
  }

  return isOutsideScope(primaryOwner!);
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
    nodeCleanups.set(node, new Set([current, cleanup]));
  } else {
    current.add(cleanup);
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

  if (typeof current === "function" || !current.delete(cleanup)) return;

  if (current.size === 0) {
    nodeCleanups.delete(node);
  } else if (current.size === 1) {
    nodeCleanups.set(node, current.values().next().value!);
  }
}

/** Returns whether a node has a slot cleanup registered against it. */
export function hasRegisteredNodeCleanup(node: Node): boolean {
  return nodeCleanups.has(node);
}

/** Returns whether a DOM node already belongs to a more specific lifecycle scope. */
export function hasRegisteredOwnerNode(node: Node): boolean {
  return rootNodes.has(node);
}

/** Removes the forward association without changing an owner's reverse registry. */
export function unregisterOwnerNodeAssociation(node: Node, owner: Owner): void {
  const sharedOwners = nodeOwners.get(node);
  if (sharedOwners) {
    if (!sharedOwners.delete(owner)) return;

    if (sharedOwners.size === 0) {
      nodeOwners.delete(node);
      rootNodes.delete(node);
    } else if (sharedOwners.size === 1) {
      const remainingOwner = sharedOwners.values().next().value!;
      nodeOwners.delete(node);
      rootNodes.set(node, remainingOwner);
    } else if (rootNodes.get(node) === owner) {
      rootNodes.set(node, sharedOwners.values().next().value!);
    }
  } else if (rootNodes.get(node) === owner) {
    rootNodes.delete(node);
  }
}

/** Removes one Owner association without affecting other Owners on the node. */
export function unregisterOwnerNode(node: Node, owner: Owner): void {
  const nodes = ownerNodes.get(owner);

  if (nodes instanceof Set) {
    if (!nodes.delete(node)) {
      unregisterOwnerNodeAssociation(node, owner);
      return;
    }

    if (nodes.size === 0) {
      ownerNodes.delete(owner);
    } else if (nodes.size === 1) {
      ownerNodes.set(owner, nodes.values().next().value!);
    }
  } else if (nodes) {
    if (nodes !== node) {
      unregisterOwnerNodeAssociation(node, owner);
      return;
    }
    ownerNodes.delete(owner);
  }

  unregisterOwnerNodeAssociation(node, owner);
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

    let child = getManagedNodeFirstChild(current);
    while (child) {
      stack.push(child);
      child = getManagedNodeNextSibling(child);
    }
  }
}

/**
 * Collects the lifecycle scopes anchored in a subtree in one DOM walk.
 * Owners and slot cleanups stay in separate sets because cleanups must run
 * before descendant Owners are disposed.
 */
function collectNodeScopes(
  node: Node,
  owners: Set<Owner> | undefined,
  cleanups: Set<() => void> | undefined,
  includeRoot = true,
): void {
  const stack: Node[] = [node];

  while (stack.length > 0) {
    const current = stack.pop()!;

    if (includeRoot || current !== node) {
      if (owners) {
        const associatedOwners = nodeOwners.get(current);

        if (associatedOwners) {
          for (const owner of associatedOwners) owners.add(owner);
        } else {
          const associatedOwner = rootNodes.get(current);
          if (associatedOwner) owners.add(associatedOwner);
        }
      }

      if (cleanups) {
        const associatedCleanups = nodeCleanups.get(current);

        if (typeof associatedCleanups === "function") {
          cleanups.add(associatedCleanups);
        } else if (associatedCleanups) {
          for (const cleanup of associatedCleanups) cleanups.add(cleanup);
        }
      }
    }

    let child = getManagedNodeFirstChild(current);
    while (child) {
      stack.push(child);
      child = getManagedNodeNextSibling(child);
    }
  }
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
  // Text and comment nodes are leaves. When neither registry has a direct
  // association, there cannot be a managed descendant to discover, so avoid
  // allocating traversal stacks and lifecycle sets for this common cleanup.
  if (!rootNodes.has(node) && !nodeCleanups.has(node)) {
    const kind = getManagedNodeKind(node);
    if (kind === "text" || kind === "comment") return;
  }

  const owners = new Set<Owner>();
  const cleanups = new Set<() => void>();
  collectNodeScopes(node, owners, cleanups);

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
  collectNodeScopes(node, owners, cleanups, false);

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
  }
}
