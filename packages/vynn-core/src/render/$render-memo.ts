import type { JSX } from "../types/jsx";
import { NotReadyError } from "../reactivity/async/not-ready-error";
import {
  isHydrationClaimActive,
  type ServerRenderedLazyRange,
} from "../client/hydration-runtime";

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
import { getCurrentDOMNamespace, withDOMNamespace } from "./namespace";
import {
  createRenderSlotAccessor,
  resolveRenderSlotValue,
} from "./render-slot";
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
  deferHydrationResolution?: boolean;
};

/**
 * Creates an accessor-backed render value without allocating a DOM range.
 * The nearest parent insertion operation owns placement and reconciliation.
 */
export function $renderMemo(
  child: () => JSX.Element,
  options: RenderMemoOptions = {},
): JSX.Element {
  const namespace = getCurrentDOMNamespace();
  const renderChild = () => withDOMNamespace(namespace, child);

  if (import.meta.env.SSR) {
    return resolveSSRChild(renderChild) as unknown as JSX.Element;
  }

  const parentOwner = options.owner === undefined ? getOwner() : options.owner;
  const retainOwner = options.retainOwner ?? false;
  const existingRange = options.existingRange;
  const value = createStateValue<JSX.Element>(
    existingRange ? [existingRange.start, ...existingRange.nodes, existingRange.end] : undefined,
  );
  let renderedOwner: Owner | undefined;
  let pendingOwner: Owner | undefined;
  let hasRenderedValue = false;
  let previousValue: JSX.Element;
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
      : pendingOwner && !pendingOwner.disposed
        ? pendingOwner
        : createOwner(parentOwner, { identity: false });
    let nextValue: JSX.Element;
    let nextNodes: Node[] | undefined;

    try {
      if (existingRange) {
        nextNodes = nextOwner
          ? runWithOwner(nextOwner, () => resolveNode(renderChild))
          : resolveNode(renderChild);
        nextValue = [
          existingRange.start,
          ...nextNodes,
          existingRange.end,
        ] as unknown as JSX.Element;
      } else if (isHydrationClaimActive() && !options.deferHydrationResolution) {
        // Consume claimed SSR nodes while the component tree is being
        // evaluated. Deferring this until the root consumer runs would reorder
        // hydration claims relative to static siblings in root fragments.
        nextValue = nextOwner
          ? runWithOwner(nextOwner, () => resolveNode(renderChild))
          : resolveNode(renderChild);
      } else {
        nextValue = nextOwner
          ? runWithOwner(nextOwner, () => resolveRenderSlotValue(renderChild()))
          : resolveRenderSlotValue(renderChild());
      }
    } catch (error) {
      if (nextOwner && !retainOwner) {
        if (error instanceof NotReadyError) {
          pendingOwner = nextOwner;
        } else {
          if (pendingOwner === nextOwner) pendingOwner = undefined;
          disposeOwner(nextOwner);
        }
      }
      throw error;
    }

    if (!retainOwner && !existingRange && hasRenderedValue && Object.is(previousValue, nextValue)) {
      // Preserve the existing render Owner when the memo result is unchanged.
      // This is important for stable Node/component references: disposing the
      // previous scope would otherwise invalidate the very value being kept.
      if (nextOwner && nextOwner !== renderedOwner) disposeOwner(nextOwner);
      if (pendingOwner === nextOwner) pendingOwner = undefined;
      return;
    }

    if (existingRange && nextNodes) {
      const { start, end } = existingRange;
      const parent = end.parentNode;

      if (parent && start.parentNode === parent) {
        reconcileRenderedNodes(parent, previousNodes, nextNodes, end, parentOwner ?? undefined);
      }

      previousNodes = nextNodes;
    }

    previousValue = nextValue;
    hasRenderedValue = true;
    value.value = nextValue;

    if (!retainOwner) {
      const previousOwner = renderedOwner;
      renderedOwner = nextOwner;
      if (pendingOwner === nextOwner) pendingOwner = undefined;
      if (previousOwner && previousOwner !== nextOwner) disposeOwner(previousOwner);
    }
  };

  if (retainOwner && parentOwner) {
    runWithOwner(parentOwner, () => $renderEffect(render));
  } else {
    $renderEffect(render);
  }

  return createRenderSlotAccessor(
    () => value.value,
    () => ({
      owner: existingRange
        ? parentOwner ?? undefined
        : retainOwner
          ? parentOwner ?? undefined
          : renderedOwner,
      trackOwner: !existingRange && !retainOwner,
    }),
  ) as unknown as JSX.Element;
}
