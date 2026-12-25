import {
  claimHydrationText,
  isHydrationClaimActive,
  synchronizeHydrationText,
  type ServerRenderedLazyRange,
} from "../client/hydration-runtime";
import type { JSX } from "../jsx-runtime";

import {
  $renderEffectInternal,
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
  removeManagedNode,
} from "./$cmpnt.util";
import { getCurrentDOMNamespace, withDOMNamespace } from "./namespace";
import {
  collectManagedRangeNodes,
  createManagedRange,
  getManagedRangeEnd,
} from "../dom/managed-range";
import {
  createRenderText,
  getRenderNodeKind,
  getRenderNodeNextSibling,
  getRenderNodeParent,
  isRenderNode,
  insertRenderNodeBefore as insertRenderNode,
  isRenderTextNode,
  setRenderText,
} from "../dom/node-operations";
import { resolveNode, resolveSSRChild } from "./resolve-node";

export function $region(
  child: () => JSX.Element,
  existingRange?: ServerRenderedLazyRange,
  rangeOwner?: Owner,
): JSX.Element {
  const namespace = getCurrentDOMNamespace();
  const renderChild = () => withDOMNamespace(namespace, child);

  if (import.meta.env.SSR) {
    return resolveSSRChild(renderChild) as unknown as JSX.Element;
  }

  const createTextNode = createRenderText;
  const getParent = getRenderNodeParent;
  const getNextSibling = getRenderNodeNextSibling;

  const start = existingRange?.start ?? createTextNode("");
  const end = existingRange?.end ?? createTextNode("");
  const range = createManagedRange(start, end);

  const owner = rangeOwner ?? createOwner(getOwner(), { identity: false });

  registerOwnerNode(start, owner);
  registerOwnerNode(end, owner);

  // Preserve the server-rendered contents if the initial client render suspends.
  let nodes: Node[] = existingRange?.nodes ?? [];
  let textNode = nodes.find(isRenderTextNode) as Text | undefined;

  for (const node of nodes) {
    if (!hasRegisteredOwnerNode(node)) registerOwnerNode(node, owner);
  }

  let revision = 0;

  const readChild = (): JSX.Element => {
    let current: unknown = renderChild();
    while (typeof current === "function") {
      current = (current as () => JSX.Element)();
    }
    return current as JSX.Element;
  };

  // Keep commit machinery stable across reactive reruns. In the scalar fast
  // path the function is not called at all unless the range shape changed.
  const commitNodes = (
    currentRevision: number,
    previousNodes: Node[],
    nextNodes: Node[],
  ): void => {
    const apply = () => {
      if (owner.disposed || currentRevision !== revision) return;

      const parent = getParent(end);
      if (!parent || getParent(start) !== parent) return;

      range.reconcile(
        parent,
        previousNodes,
        nextNodes,
        (rangeParent, node) => removeRenderedNode(rangeParent, node, owner),
      );
    };

    if (getParent(end)) {
      apply();
    } else {
      // Initial evaluation can happen before the parent inserts the markers.
      queueMicrotask(apply);
    }
  };

  runWithOwner(owner, () =>
    $renderEffectInternal(() => {
      // A render computation owns its subscriptions and cleanup, while
      // user-authored render callbacks remain scoped to the structural range
      // Owner. Re-enter that Owner so event handlers, nested rows, and context
      // providers capture the same lifecycle scope across reactive reruns.
      const value = runWithOwner(owner, readChild);
      const previousNodes = nodes;
      const currentRevision = ++revision;

      // Primitive values are common dynamic children. Keep their existing Text
      // node and update its data directly instead of allocating through
      // resolveNode() and reconciling a fresh singleton Node[] on every run.
      if (
        value === null ||
        value === undefined ||
        value === false ||
        typeof value === "string" ||
        typeof value === "number"
      ) {
        const textValue =
          typeof value === "string" || typeof value === "number"
            ? String(value)
            : "";
        let text = textNode;

        if (!text) {
          const claimText =
            typeof value === "string" || typeof value === "number";
          if (claimText) {
            const hydrating = isHydrationClaimActive();
            const claimed = claimHydrationText();

            if (claimed && (!hydrating || synchronizeHydrationText(claimed, textValue))) {
              text = claimed;
            }
          }

          text ??= createTextNode(textValue);
        }

        setRenderText(text, textValue);
        if (!hasRegisteredOwnerNode(text)) registerOwnerNode(text, owner);

        const nextNodes =
          previousNodes.length === 1 && previousNodes[0] === text
            ? previousNodes
            : [text];
        nodes = nextNodes;
        textNode = text;

        // Scalar-to-scalar updates need no range walk when the retained Text
        // is still the sole child between these boundaries.
        const parent = getParent(end);
        const isSoleTextChild =
          !!parent &&
          getParent(start) === parent &&
          getParent(text) === parent &&
          getNextSibling(start) === text &&
          getNextSibling(text) === end;

        if (!isSoleTextChild) commitNodes(currentRevision, previousNodes, nextNodes);
        return;
      }

      // A stable host node can also remain in place without going through the
      // general resolver and allocating a new singleton array on every run.
      if (isRenderNode(value) && getRenderNodeKind(value) !== "fragment") {
        if (!hasRegisteredOwnerNode(value)) registerOwnerNode(value, owner);

        const nextNodes =
          previousNodes.length === 1 && previousNodes[0] === value
            ? previousNodes
            : [value];
        nodes = nextNodes;
        textNode = undefined;

        const parent = getParent(end);
        const isSoleNodeChild =
          !!parent &&
          getParent(start) === parent &&
          getParent(value) === parent &&
          getNextSibling(start) === value &&
          getNextSibling(value) === end;

        if (!isSoleNodeChild) commitNodes(currentRevision, previousNodes, nextNodes);
        return;
      }

      const nextNodes = runWithOwner(owner, () =>
        resolveNode(() => value as JSX.Element),
      );

      for (const node of nextNodes) {
        if (!hasRegisteredOwnerNode(node)) registerOwnerNode(node, owner);
      }

      nodes = nextNodes;
      textNode = undefined;
      commitNodes(currentRevision, previousNodes, nextNodes);
    }),
  );

  // Child Owners are disposed before this finalizer. Snapshot the complete
  // live range so nested finalizers cannot invalidate a sibling traversal.
  getOwnerCleanups(owner).push(() => {
    const remove = (node: Node) =>
      removeManagedNode(node, { scopeOwner: owner, disposeOwners: false });

    if (range.remove(remove)) return;

    // Initial evaluation may have been disposed before the parent inserted
    // both boundaries. Remove the markers independently in that case.
    remove(start);
    remove(end);
  });

  return [start, ...nodes, end];
}

/**
 * Removes a rendered node and, when it starts a managed region, the
 * complete range. The containing scope stays alive while child scopes are disposed.
 */
export function removeRenderedNode(
  parent: Node,
  node: Node,
  scopeOwner?: Owner,
): void {
  if (getRenderNodeParent(node) !== parent) return;

  const rangeEnd = getManagedRangeEnd(node);
  const range = rangeEnd ? collectManagedRangeNodes(node, rangeEnd) : undefined;

  if (!range) {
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
 * managed region. The insertion anchor is captured after the complete range.
 */
export function replaceRenderedNode(
  parent: Node,
  previousNode: Node,
  nextNode: Node,
  scopeOwner?: Owner,
): void {
  if (previousNode === nextNode) return;

  const rangeEnd = getManagedRangeEnd(previousNode);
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
