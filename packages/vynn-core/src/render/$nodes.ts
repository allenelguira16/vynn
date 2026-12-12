import type { ServerRenderedLazyRange } from "../client/hydration-runtime";
import type { JSX } from "../jsx-runtime";


import { $renderEffect } from "../reactivity/effect";
import {
  createOwner,
  getOwner,
  getOwnerCleanups,
  runWithOwner,
  type Owner,
} from "../life-cycle/owner";
import {
  disposeNodeOwners,
  hasRegisteredOwnerNode,
  registerOwnerNode,
  removeManagedNode,
} from "./$cmpnt.util";
import { getCurrentDOMNamespace, withDOMNamespace } from "./namespace";
import { resolveNode, resolveSSRChild } from "./resolve-node";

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

  const start = existingRange?.start ?? document.createTextNode("");
  const end = existingRange?.end ?? document.createTextNode("");

  const owner = rangeOwner ?? createOwner(getOwner(), { identity: false });

  rangeEndByStart.set(start, end);
  registerOwnerNode(start, owner);
  registerOwnerNode(end, owner);

  // Preserve the server-rendered contents if the initial client render suspends.
  let nodes: Node[] = existingRange?.nodes ?? [];
  for (const node of nodes) {
    if (!hasRegisteredOwnerNode(node)) registerOwnerNode(node, owner);
  }

  let revision = 0;

  runWithOwner(owner, () =>
    $renderEffect(() => {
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

        const parent = end.parentNode;

        if (!parent || start.parentNode !== parent) {
          return;
        }

        const nextSet = new Set(nextNodes);

        // Remove obsolete nodes through their lifecycle scope. Nested range
        // Owners remove their complete ranges when their start anchor is disposed.
        for (const node of previousNodes) {
          if (nextSet.has(node) || node.parentNode !== parent) continue;
          removeRenderedNode(parent, node, owner);
        }

        // Walk the live range and keep nodes that are already in the right order in place.
        // This is important during hydration: moving claimed SSR nodes can cause visible jitter.
        let cursor: Node | null = start.nextSibling;

        for (let index = 0; index < nextNodes.length; index++) {
          const node = nextNodes[index]!;
          const rangeEnd = rangeEndByStart.get(node);
          let mountedRangeEnd: Node | undefined;

          if (rangeEnd?.parentNode === parent) {
            let current: Node | null = node;
            while (current && current !== rangeEnd) current = current.nextSibling;
            if (current === rangeEnd) mountedRangeEnd = rangeEnd;
          }

          if (node === cursor) {
            if (mountedRangeEnd) {
              cursor = mountedRangeEnd.nextSibling;
              while (index < nextNodes.length && nextNodes[index] !== mountedRangeEnd) {
                index++;
              }
            } else {
              cursor = cursor.nextSibling;
            }
            continue;
          }

          if (mountedRangeEnd) {
            // A keyed component row is represented by a contiguous $nodes range.
            // Move the range as a single fragment insertion instead of issuing
            // one parent.insertBefore() for every marker and rendered child.
            const fragment =
              parent.ownerDocument?.createDocumentFragment() ??
              document.createDocumentFragment();
            let current: Node | null = node;

            while (current) {
              const next: Node | null = current.nextSibling;
              fragment.appendChild(current);
              if (current === mountedRangeEnd) break;
              current = next;
            }

            parent.insertBefore(fragment, cursor && cursor !== end ? cursor : end);

            while (index < nextNodes.length && nextNodes[index] !== mountedRangeEnd) {
              index++;
            }
            continue;
          }

          parent.insertBefore(node, cursor && cursor !== end ? cursor : end);
        }

        // Snapshot leftovers before disposal. A component or nested range
        // finalizer may remove several siblings, so a live nextSibling cursor
        // could otherwise jump into a detached subtree and miss later nodes.
        const leftovers: Node[] = [];
        while (cursor && cursor !== end) {
          leftovers.push(cursor);
          cursor = cursor.nextSibling;
        }

        for (const node of leftovers) {
          if (node.parentNode === parent) removeRenderedNode(parent, node, owner);
        }
      };

      if (end.parentNode) {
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
    const parent = start.parentNode;

    if (parent && end.parentNode === parent) {
      while (start.nextSibling && start.nextSibling !== end) {
        removeManagedNode(start.nextSibling, { scopeOwner: owner, disposeOwners: false });
      }

      removeManagedNode(start, { scopeOwner: owner, disposeOwners: false });
      removeManagedNode(end, { scopeOwner: owner, disposeOwners: false });
      return;
    }

    removeManagedNode(start, { scopeOwner: owner, disposeOwners: false });
    removeManagedNode(end, { scopeOwner: owner, disposeOwners: false });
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
  const lastNode = rangeEnd?.parentNode === parent ? rangeEnd : previousNode;
  const reference = lastNode.nextSibling;

  removeRenderedNode(parent, previousNode, scopeOwner);


  parent.insertBefore(
    nextNode,
    reference?.parentNode === parent ? reference : null,
  );
}
