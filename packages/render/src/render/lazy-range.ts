import type { JSX } from "../jsx-runtime";
import type { ServerRenderedLazyRange } from "../client/hydration-runtime";

import {
  $renderEffectInternal,
  createOwner,
  getOwner,
  getOwnerCleanups,
  runWithOwner,
  type Owner,
} from "@vynn/reactivity";
import {
  hasRegisteredOwnerNode,
  registerOwnerNode,
  removeManagedNode,
} from "./$cmpnt.util";
import { getCurrentDOMNamespace, withDOMNamespace } from "./namespace";
import { getRenderHostOrUndefined } from "../host";
import { resolveNode } from "./resolve-node";

function getLazyNodeParent(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) return operations.parent(node) as Node | null;
  return node.parentNode;
}

function getLazyNodeNextSibling(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) return operations.nextSibling(node) as Node | null;
  return node.nextSibling;
}

function insertLazyNode(parent: Node, node: Node, before: Node | null): void {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (
    operations &&
    operations.isNode(parent) &&
    operations.isNode(node) &&
    (before === null || operations.isNode(before))
  ) {
    operations.insertBefore(parent, node, before);
    return;
  }
  parent.insertBefore(node, before);
}

function createLazyAnchor(): Text {
  const operations = getRenderHostOrUndefined()?.nodes;
  return (operations ? operations.createText("") : document.createTextNode("")) as Text;
}

/**
 * Creates the structural range owned by one lazy component.
 *
 * Unlike ordinary JSX child slots, a lazy component may adopt anchors and
 * already-rendered nodes produced by SSR. This specialized renderer keeps
 * that hydration contract without exposing a generic dynamic-range helper.
 */
export function createLazyRange(
  child: () => JSX.Element,
  existingRange?: ServerRenderedLazyRange,
): JSX.Element {
  const namespace = getCurrentDOMNamespace();
  const renderChild = () => withDOMNamespace(namespace, child);
  const start = existingRange?.start ?? createLazyAnchor();
  const end = existingRange?.end ?? createLazyAnchor();
  const owner = createOwner(getOwner(), { identity: false });

  registerOwnerNode(start, owner);
  registerOwnerNode(end, owner);

  let nodes: Node[] = existingRange?.nodes ?? [];
  for (const node of nodes) {
    if (!hasRegisteredOwnerNode(node)) registerOwnerNode(node, owner);
  }

  let revision = 0;

  runWithOwner(owner, () =>
    $renderEffectInternal(() => {
      // Resolve first. A suspended component must preserve its SSR nodes and
      // must not invalidate any earlier successful reconciliation.
      const nextNodes = resolveNode(renderChild);
      const previousNodes = nodes;

      for (const node of nextNodes) {
        if (!hasRegisteredOwnerNode(node)) registerOwnerNode(node, owner);
      }

      nodes = nextNodes;
      const currentRevision = ++revision;

      const commit = (): void => {
        if (owner.disposed || currentRevision !== revision) return;

        const parent = getLazyNodeParent(end);
        if (!parent || getLazyNodeParent(start) !== parent) return;

        const nextSet = new Set(nextNodes);
        for (const previousNode of previousNodes) {
          if (nextSet.has(previousNode) || getLazyNodeParent(previousNode) !== parent) continue;
          removeManagedNode(previousNode, { scopeOwner: owner });
        }

        // Keep already-claimed SSR nodes in place where possible. Moving them
        // unnecessarily during hydration can cause visible jitter.
        let cursor: Node | null = getLazyNodeNextSibling(start);
        for (const node of nextNodes) {
          if (node === cursor) {
            cursor = getLazyNodeNextSibling(cursor);
            continue;
          }

          insertLazyNode(parent, node, cursor && cursor !== end ? cursor : end);
        }

        const leftovers: Node[] = [];
        while (cursor && cursor !== end) {
          leftovers.push(cursor);
          cursor = getLazyNodeNextSibling(cursor);
        }

        for (const node of leftovers) {
          if (getLazyNodeParent(node) === parent) {
            removeManagedNode(node, { scopeOwner: owner });
          }
        }
      };

      if (getLazyNodeParent(end)) {
        commit();
      } else {
        queueMicrotask(commit);
      }
    }),
  );

  getOwnerCleanups(owner).push(() => {
    const parent = getLazyNodeParent(start);

    if (parent && getLazyNodeParent(end) === parent) {
      let childNode = getLazyNodeNextSibling(start);
      while (childNode && childNode !== end) {
        const next = getLazyNodeNextSibling(childNode);
        removeManagedNode(childNode, { scopeOwner: owner, disposeOwners: false });
        childNode = next;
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
