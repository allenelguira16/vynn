import type { ServerRenderedLazyRange } from "../client/hydration-runtime";
import type { JSX } from "../jsx-runtime";


import { $renderEffectInternal } from "@vynn/reactivity";
import {
  createOwner,
  getOwner,
  getOwnerCleanups,
  runWithOwner,
  type Owner,
} from "@vynn/reactivity";
import {
  disposeNodeOwners,
  hasRegisteredOwnerNode,
  registerOwnerNode,
  unregisterOwnerNodeAssociation,
  removeManagedNode,
} from "./$cmpnt.util";
import { getCurrentDOMNamespace, withDOMNamespace } from "./namespace";
import { getRenderHostOrUndefined } from "../host";
import { resolveNode, resolveSSRChild } from "./resolve-node";

function getRenderNodeParent(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.nativeDOM) return operations.parent(node) as Node | null;
  if (operations?.isNode(node)) return operations.parent(node) as Node | null;
  return node.parentNode;
}

function getRenderNodeNextSibling(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.nativeDOM) return operations.nextSibling(node) as Node | null;
  if (operations?.isNode(node)) return operations.nextSibling(node) as Node | null;
  return node.nextSibling;
}

function insertRenderNode(parent: Node, child: Node, before: Node | null): void {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.nativeDOM) {
    operations.insertBefore(parent, child, before);
    return;
  }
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

// Associates each region's start marker with its end marker.
// This allows an outer region to clean up nodes inserted later by nested regions.
const rangeEndByStart = new WeakMap<Node, Node>();

export function $nodes(
  child: () => JSX.Element,
  existingRange?: ServerRenderedLazyRange,
  rangeOwner?: Owner,
): JSX.Element {
  const namespace = getCurrentDOMNamespace();
  const renderChild = () => withDOMNamespace(namespace, child);

  if (import.meta.env.SSR) {
    return resolveSSRChild(renderChild) as unknown as JSX.Element;
  }

  const hostNodes = getRenderHostOrUndefined()?.nodes;
  const createTextNode = (value: string): Node =>
    (hostNodes?.createText(value) ?? document.createTextNode(value)) as Node;
  const getParent = getRenderNodeParent;
  const getNextSibling = getRenderNodeNextSibling;
  const insertBefore = insertRenderNode;

  const start = existingRange?.start ?? createTextNode("");
  const end = existingRange?.end ?? createTextNode("");

  const owner = rangeOwner ?? createOwner(getOwner(), { identity: false });

  rangeEndByStart.set(start, end);
  registerOwnerNode(start, owner, false);
  registerOwnerNode(end, owner, false);

  // Preserve the server-rendered contents if the initial client render suspends.
  let nodes: Node[] = existingRange?.nodes ?? [];
  for (const node of nodes) {
    if (!hasRegisteredOwnerNode(node)) registerOwnerNode(node, owner, false);
  }

  let revision = 0;

  runWithOwner(owner, () =>
    $renderEffectInternal(() => {
      // Resolve first. If NotReadyError occurs, preserve the current DOM.
      const nextNodes = resolveNode(renderChild);
      const previousNodes = nodes;

      for (const node of nextNodes) {
        if (!hasRegisteredOwnerNode(node)) registerOwnerNode(node, owner);
      }

      nodes = nextNodes;

      // Invalidate DOM commits queued by older successful evaluations.
      const currentRevision = ++revision;

      const commit = () => {
        if (owner.disposed || currentRevision !== revision) {
          return;
        }

        const parent = getParent(end);

        if (!parent || getParent(start) !== parent) {
          return;
        }

        const nextSet = new Set(nextNodes);

        // Remove obsolete nodes through their lifecycle scope. Nested range
        // Owners remove their complete ranges when their start anchor is disposed.
        for (const node of previousNodes) {
          if (nextSet.has(node) || getParent(node) !== parent) continue;
          removeRenderedNode(parent, node, owner);
        }

        // Walk the live range and keep nodes that are already in the right order in place.
        // This is important during hydration: moving claimed SSR nodes can cause visible jitter.
        let cursor: Node | null = getNextSibling(start);

        for (const node of nextNodes) {
          if (node === cursor) {
            cursor = getNextSibling(cursor);
            continue;
          }

          insertBefore(parent, node, cursor && cursor !== end ? cursor : end);
        }

        // Snapshot leftovers before disposal. A component or nested range
        // finalizer may remove several siblings, so a live nextSibling cursor
        // could otherwise jump into a detached subtree and miss later nodes.
        const leftovers: Node[] = [];
        while (cursor && cursor !== end) {
          leftovers.push(cursor);
          cursor = getNextSibling(cursor);
        }

        for (const node of leftovers) {
          if (getParent(node) === parent) removeRenderedNode(parent, node, owner);
        }
      };

      if (getParent(end)) {
        commit();
      } else {
        // Initial evaluation can happen before the parent inserts the markers.
        queueMicrotask(commit);
      }
    }),
  );

  // Child Owners are disposed before this finalizer. Remove the live range
  // from its start, keeping cleanup robust when nested ranges remove siblings.
  getOwnerCleanups(owner).push(() => {
    const parent = getParent(start);

    if (parent && getParent(end) === parent) {
      let child = getNextSibling(start);
      while (child && child !== end) {
        const next = getNextSibling(child);
        removeManagedNode(child, { scopeOwner: owner, disposeOwners: false });
        child = next;
      }

      removeManagedNode(start, { scopeOwner: owner, disposeOwners: false });
      removeManagedNode(end, { scopeOwner: owner, disposeOwners: false });
    } else {
      removeManagedNode(start, { scopeOwner: owner, disposeOwners: false });
      removeManagedNode(end, { scopeOwner: owner, disposeOwners: false });
    }

    // Range-owned nodes use forward-only associations. Remove detached nodes
    // too, since removeManagedNode only sees nodes with a live parent.
    unregisterOwnerNodeAssociation(start, owner);
    unregisterOwnerNodeAssociation(end, owner);
    for (const node of nodes) unregisterOwnerNodeAssociation(node, owner);

    // Range-owned nodes use forward-only associations. Remove detached nodes
    // too, since removeManagedNode only sees nodes with a live parent.
    unregisterOwnerNodeAssociation(start, owner);
    unregisterOwnerNodeAssociation(end, owner);
    for (const node of nodes) unregisterOwnerNodeAssociation(node, owner);
  });

  return [start, ...nodes, end];
}

/**
 * Removes a rendered node and, when it starts a managed $nodes region, the
 * complete range. The containing scope stays alive while child scopes are disposed.
 */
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
/**
 * Replaces a rendered node without leaving behind the rest of a nested
 * $nodes range. The insertion anchor is captured after the complete range.
 */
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
