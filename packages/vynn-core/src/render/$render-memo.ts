import type { JSX } from "../types/jsx";

import { createOwner, disposeOwner, getOwner, runWithOwner, type Owner } from "../life-cycle/owner";
import { $renderEffect } from "../reactivity/effect";
import { createStateValue } from "../reactivity/state";
import { resolveNode, resolveSSRChild } from "./resolve-node";

/**
 * Creates an accessor-backed render value without allocating a DOM range.
 *
 * The memo owns the component subtree produced by its getter. Re-evaluation
 * builds the next subtree under a fresh transparent Owner, then retires the
 * previous Owner only after the new value has been produced successfully.
 * The eventual parent insertion operation owns DOM placement and reconciliation.
 */
export function $renderMemo(child: () => JSX.Element): JSX.Element {
  if (import.meta.env.SSR) {
    return resolveSSRChild(child) as unknown as JSX.Element;
  }

  const parentOwner = getOwner();
  const value = createStateValue<Node[]>([]);
  let renderedOwner: Owner | undefined;

  $renderEffect(() => {
    const nextOwner = createOwner(parentOwner, { identity: false });
    let nextNodes: Node[];

    try {
      nextNodes = runWithOwner(nextOwner, () => resolveNode(child));
    } catch (error) {
      disposeOwner(nextOwner);
      throw error;
    }

    const previousOwner = renderedOwner;
    renderedOwner = nextOwner;

    // Publishing the next node value invalidates the parent insertion
    // computation. The previous subtree remains available until resolution
    // succeeds, so a suspended update does not destroy currently rendered UI.
    value.value = nextNodes;

    if (previousOwner) disposeOwner(previousOwner);
  });

  return (() => value.value) as unknown as JSX.Element;
}
