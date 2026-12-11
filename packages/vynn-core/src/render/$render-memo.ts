import type { JSX } from "../types/jsx";
import type { ServerRenderedLazyRange } from "../client/hydration-runtime";

import {
  createOwner,
  disposeOwner,
  getOwner,
  getOwnerCleanups,
  runWithOwner,
  type Owner,
} from "../life-cycle/owner";
import { $renderEffect } from "../reactivity/effect";
import { createStateValue } from "../reactivity/state";
import {
  hasRegisteredOwnerNode,
  registerOwnerNode,
  removeManagedNode,
} from "./$cmpnt.util";
import { resolveNode, resolveSSRChild } from "./resolve-node";
import {
  reconcileRenderedNodes,
  registerNodeRange,
  removeRenderedNode,
} from "./node-range";

export type RenderMemoOptions = {
  owner?: Owner | null;
  retainOwner?: boolean;
  existingRange?: ServerRenderedLazyRange;
};

/**
 * Creates an accessor-backed render value without allocating a DOM range.
 * The nearest parent insertion operation owns placement and reconciliation.
 */
export function $renderMemo(
  child: () => JSX.Element,
  options: RenderMemoOptions = {},
): JSX.Element {
  if (import.meta.env.SSR) {
    return resolveSSRChild(child) as unknown as JSX.Element;
  }

  const parentOwner = options.owner === undefined ? getOwner() : options.owner;
  const retainOwner = options.retainOwner ?? false;
  const existingRange = options.existingRange;
  const value = createStateValue<Node[]>(
    existingRange ? [existingRange.start, ...existingRange.nodes, existingRange.end] : [],
  );
  let renderedOwner: Owner | undefined;
  let previousNodes: Node[] = existingRange ? [...existingRange.nodes] : [];

  if (existingRange && parentOwner) {
    registerNodeRange(existingRange.start, existingRange.end);
    registerOwnerNode(existingRange.start, parentOwner);
    registerOwnerNode(existingRange.end, parentOwner);

    for (const node of existingRange.nodes) {
      if (!hasRegisteredOwnerNode(node)) registerOwnerNode(node, parentOwner);
    }

    getOwnerCleanups(parentOwner).push(() => {
      const { start, end } = existingRange;
      const parent = start.parentNode;

      if (parent && end.parentNode === parent) {
        while (start.nextSibling && start.nextSibling !== end) {
          removeRenderedNode(parent, start.nextSibling, parentOwner);
        }
      }

      removeManagedNode(start, { scopeOwner: parentOwner, disposeOwners: false });
      removeManagedNode(end, { scopeOwner: parentOwner, disposeOwners: false });
    });
  }

  const render = (): void => {
    const nextOwner = retainOwner
      ? (parentOwner ?? undefined)
      : createOwner(parentOwner, { identity: false });
    let nextNodes: Node[];

    try {
      nextNodes = nextOwner
        ? runWithOwner(nextOwner, () => resolveNode(child))
        : resolveNode(child);
    } catch (error) {
      if (nextOwner && !retainOwner) disposeOwner(nextOwner);
      throw error;
    }

    if (existingRange) {
      const { start, end } = existingRange;
      const parent = end.parentNode;

      if (parent && start.parentNode === parent) {
        reconcileRenderedNodes(parent, previousNodes, nextNodes, end, parentOwner ?? undefined);
      }

      previousNodes = nextNodes;
      value.value = [start, ...nextNodes, end];
    } else {
      value.value = nextNodes;
    }

    if (!retainOwner) {
      const previousOwner = renderedOwner;
      renderedOwner = nextOwner;
      if (previousOwner) disposeOwner(previousOwner);
    }
  };

  if (retainOwner && parentOwner) {
    runWithOwner(parentOwner, () => $renderEffect(render));
  } else {
    $renderEffect(render);
  }

  return (() => value.value) as unknown as JSX.Element;
}
