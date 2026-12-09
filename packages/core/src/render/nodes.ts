import type { JSX } from "../types/jsx";
import {
  createOwner,
  disposeOwner,
  getOwner,
  hasOwnerChildren,
  registerOwnerCleanup,
  runWithOwner,
  type Owner
} from "../life-cycle/owner";
import { $renderEffect } from "../reactivity/effect";
import { beginDOMCommit, endDOMCommit } from "./commit";
import { disposeNodeOwner, registerNodeOwner } from "./component";
import { resolveSSRChild } from "../server/nodes";
import {
  moveRenderedRangeBefore,
  registerRenderedRange,
  unregisterRenderedRange,
  getRenderedRangeEnd
} from "./range";

export interface RenderedLazyRange {
  start: Text;
  end: Text;
  nodes?: Node[];
}

type ChildAccessor = () => unknown;

function hasOwnerResources(owner: Owner): boolean {
  return !!owner.cleanups?.length ||
    !!owner.mounts?.length ||
    hasOwnerChildren(owner) ||
    !!owner.context?.size;
}

function isNode(value: unknown): value is Node {
  return value !== null &&
    typeof value === "object" &&
    typeof (value as Node).nodeType === "number";
}

function collectNodes(
  value: unknown,
  previous: Node[],
  document: Document,
  output: Node[],
  cursor: { value: number }
): void {
  if (value === null || value === undefined || typeof value === "boolean") return;

  if (typeof value === "function") {
    collectNodes((value as ChildAccessor)(), previous, document, output, cursor);
    return;
  }

  if (Array.isArray(value)) {
    for (const child of value) {
      collectNodes(child, previous, document, output, cursor);
    }
    return;
  }

  if (isNode(value)) {
    if (value.nodeType === 11) {
      for (const child of Array.from(value.childNodes)) {
        collectNodes(child, previous, document, output, cursor);
      }
      return;
    }

    output.push(value);
    cursor.value++;
    return;
  }

  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "bigint"
  ) {
    const text = String(value);
    const oldNode = previous[cursor.value];
    const node = oldNode?.nodeType === 3
      ? oldNode as Text
      : document.createTextNode("");

    if (node.data !== text) node.data = text;
    output.push(node);
    cursor.value++;
  }
}

function hasCurrentNodeOrder(
  parent: Node,
  start: Node,
  current: Node[],
  end: Node
): boolean {
  if (
    start.parentNode !== parent ||
    end.parentNode !== parent ||
    start.nextSibling !== (current[0] ?? end)
  ) {
    return false;
  }

  for (let index = 0; index < current.length; index++) {
    const node = current[index]!;
    if (
      node.parentNode !== parent ||
      node.nextSibling !== (current[index + 1] ?? end)
    ) {
      return false;
    }
  }

  return true;
}

function hasSameNodeOrder(
  parent: Node,
  previous: Node[],
  next: Node[],
  end: Node
): boolean {
  if (previous.length !== next.length) return false;

  for (let index = 0; index < previous.length; index++) {
    const node = next[index]!;
    if (
      previous[index] !== node ||
      node.parentNode !== parent ||
      node.nextSibling !== (next[index + 1] ?? end)
    ) {
      return false;
    }
  }

  return true;
}

function reconcileRange(
  parent: Node,
  end: Node,
  previous: Node[],
  next: Node[]
): void {
  if (hasSameNodeOrder(parent, previous, next, end)) return;

  // A dynamic row commonly replaces one detached root element with another.
  // Use one DOM replacement instead of a remove followed by an insert.
  if (previous.length === 1 && next.length === 1) {
    const previousNode = previous[0]!;
    const nextNode = next[0]!;

    if (
      previousNode !== nextNode &&
      !getRenderedRangeEnd(previousNode) &&
      !getRenderedRangeEnd(nextNode) &&
      previousNode.parentNode === parent &&
      nextNode.parentNode !== parent
    ) {
      const nextSibling = previousNode.nextSibling;
      disposeNodeOwner(previousNode);

      if (previousNode.parentNode === parent) {
        parent.replaceChild(nextNode, previousNode);
      } else {
        parent.insertBefore(
          nextNode,
          nextSibling?.parentNode === parent ? nextSibling : end
        );
      }

      return;
    }
  }

  const nextSet = previous.length > 0 ? new Set(next) : undefined;

  for (const node of previous) {
    if (nextSet!.has(node)) continue;

    disposeNodeOwner(node);
    if (node.parentNode === parent) parent.removeChild(node);
  }

  let nextIndexes: Map<Node, number> | undefined;
  const findRangeEndIndex = (rangeEnd: Node, startIndex: number): number => {
    if (!nextIndexes) {
      nextIndexes = new Map();
      for (let index = 0; index < next.length; index++) {
        nextIndexes.set(next[index]!, index);
      }
    }

    const endIndex = nextIndexes.get(rangeEnd);
    return endIndex !== undefined && endIndex > startIndex ? endIndex : -1;
  };

  const covered = new Set<Node>();

  // A range is moved only when its start is reached. Mark its contents and end
  // up front so the reverse pass does not detach those nodes one by one first.
  for (let index = 0; index < next.length; index++) {
    const rangeEnd = getRenderedRangeEnd(next[index]!);
    const endIndex = rangeEnd ? findRangeEndIndex(rangeEnd, index) : -1;

    if (rangeEnd && endIndex !== -1) {
      for (let cursor = index + 1; cursor <= endIndex; cursor++) {
        covered.add(next[cursor]!);
      }
    }
  }

  let cursor: Node | null = end;

  for (let index = next.length - 1; index >= 0; index--) {
    const node = next[index]!;
    if (covered.has(node)) continue;

    const rangeEnd = getRenderedRangeEnd(node);
    const endIndex = rangeEnd ? findRangeEndIndex(rangeEnd, index) : -1;

    if (rangeEnd && endIndex !== -1) {
      const rangeNodes = next.slice(index, endIndex + 1);
      moveRenderedRangeBefore(parent, node, rangeEnd, cursor, rangeNodes);
      cursor = node;
      continue;
    }

    if (node.parentNode !== parent || node.nextSibling !== cursor) {
      parent.insertBefore(node, cursor);
    }

    cursor = node;
  }
}

function removeRange(start: Node, end: Node): void {
  const parent = start.parentNode;

  if (parent && end.parentNode === parent) {
    while (start.nextSibling && start.nextSibling !== end) {
      const node = start.nextSibling;
      disposeNodeOwner(node);

      if (node.parentNode === parent) {
        parent.removeChild(node);
      }
    }

    if (start.parentNode === parent) parent.removeChild(start);
    if (end.parentNode === parent) parent.removeChild(end);
    return;
  }

  // The range may still be detached or parked in a DocumentFragment.
  const detachedParent = start.parentNode;
  if (detachedParent && end.parentNode === detachedParent) {
    while (start.nextSibling && start.nextSibling !== end) {
      const node = start.nextSibling;
      disposeNodeOwner(node);
      if (node.parentNode === detachedParent) detachedParent.removeChild(node);
    }

    detachedParent.removeChild(start);
    detachedParent.removeChild(end);
    return;
  }

  start.parentNode?.removeChild(start);
  end.parentNode?.removeChild(end);
}

export function $nodes(
  child: ChildAccessor,
  existingRange?: RenderedLazyRange,
  rangeOwner?: Owner,
  stableArray = false
): JSX.Element {
  if (import.meta.env.SSR) {
    return resolveSSRChild(child) as unknown as JSX.Element;
  }

  const document =
    existingRange?.start.ownerDocument ??
    getOwner()?.context?.get("vynn.core.document") as Document | undefined ??
    globalThis.document;

  if (!document) {
    throw new Error("[vynn/core] $nodes() requires a DOM document.");
  }

  const start = existingRange?.start ?? document.createTextNode("");
  const end = existingRange?.end ?? document.createTextNode("");
  const owner = rangeOwner ?? createOwner(getOwner());
  let current = existingRange?.nodes ? [...existingRange.nodes] : [];
  let renderedOwners: Owner[] = [];
  let previousValue: unknown;
  let hasPreviousValue = false;

  registerRenderedRange(start, end);
  registerNodeOwner(start, owner);
  registerOwnerCleanup(owner, () => {
    unregisterRenderedRange(start);
    removeRange(start, end);
  });

  const update = () => {
    beginDOMCommit(owner);
    let committed = false;

    try {
      // $for owns row instances and their lifecycle scopes directly. Its
      // stable-array path does not create dynamic children under this range,
      // so it can update without allocating a throwaway child owner each run.
      if (stableArray) {
        const value = runWithOwner(owner, child);
        const parent = end.parentNode;

        if (
          hasPreviousValue &&
          Array.isArray(value) &&
          value === previousValue &&
          parent &&
          current.length > 0 &&
          hasCurrentNodeOrder(parent, start, current, end)
        ) {
          committed = true;
          return;
        }

        const next: Node[] = [];
        collectNodes(value, current, document, next, { value: 0 });

        if (parent && start.parentNode === parent) {
          reconcileRange(parent, end, current, next);
        }

        current = next;
        previousValue = value;
        hasPreviousValue = true;
        committed = true;
        return;
      }

      const nextOwner = createOwner(owner);
      let value: unknown;

      try {
        value = runWithOwner(nextOwner, child);
        const parent = end.parentNode;

        next = [];
        collectNodes(value, current, document, next, { value: 0 });

        if (parent && start.parentNode === parent) {
          reconcileRange(parent, end, current, next);
        }
      } catch (error) {
        disposeOwner(nextOwner);
        throw error;
      }

      const nextNodes = next!;
      const nextSet = new Set(nextNodes);
      const retainsPreviousNode = current.some(node => nextSet.has(node));

      if (retainsPreviousNode) {
        if (hasOwnerResources(nextOwner)) renderedOwners.push(nextOwner);
        else disposeOwner(nextOwner);
      } else {
        const previousOwners = renderedOwners;
        renderedOwners = hasOwnerResources(nextOwner) ? [nextOwner] : [];
        if (renderedOwners.length === 0) disposeOwner(nextOwner);
        current = nextNodes;
        previousValue = value;
        hasPreviousValue = true;
        committed = true;

        for (const previousOwner of previousOwners) {
          disposeOwner(previousOwner);
        }

        return;
      }

      current = nextNodes;
      previousValue = value;
      hasPreviousValue = true;
      committed = true;
    } finally {
      endDOMCommit(committed);
    }
  };
  runWithOwner(owner, () => {
    $renderEffect(update);
  });

  return [start, ...current, end] as JSX.Element;
}

export function $text(value: string): Text {
  return document.createTextNode(value);
}
