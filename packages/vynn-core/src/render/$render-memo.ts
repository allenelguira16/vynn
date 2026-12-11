import type { JSX } from "../types/jsx";

import {
  createOwner,
  disposeOwner,
  getOwner,
  runWithOwner,
  type Owner,
} from "../life-cycle/owner";
import { $renderEffect } from "../reactivity/effect";
import { createStateValue } from "../reactivity/state";
import { resolveNode, resolveSSRChild } from "./resolve-node";

export type RenderMemoOptions = {
  /**
   * Existing lifecycle scope to render under. Used by keyed list rows, whose
   * item/index cells and component state must remain associated with the row.
   */
  owner?: Owner | null;
  /**
   * Reuse the supplied owner rather than creating and retiring a child Owner
   * for each successful evaluation. The caller then owns the whole subtree.
   */
  retainOwner?: boolean;
};

/**
 * Creates an accessor-backed render value without allocating a DOM range.
 *
 * The accessor is consumed by the nearest parent insertion operation. That
 * parent owns placement and reconciliation; the memo only publishes the
 * current resolved nodes and the lifecycle scope that produced them.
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
  const value = createStateValue<Node[]>([]);
  let renderedOwner: Owner | undefined;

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

    if (!retainOwner) {
      const previousOwner = renderedOwner;
      renderedOwner = nextOwner;

      // Publish first. The consuming insertion effect then sees the new output;
      // disposing the old owner retires the replaced component subtree.
      value.value = nextNodes;
      if (previousOwner) disposeOwner(previousOwner);
      return;
    }

    value.value = nextNodes;
  };

  if (retainOwner && parentOwner) {
    runWithOwner(parentOwner, () => $renderEffect(render));
  } else {
    $renderEffect(render);
  }

  return (() => value.value) as unknown as JSX.Element;
}
