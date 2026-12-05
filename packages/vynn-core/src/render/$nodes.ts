import type { ServerRenderedLazyRange } from "../client/hydration-runtime";
import type { JSX } from "../jsx-runtime";


import { $renderEffect } from "../reactivity/effect";
import { getCurrentDOMNamespace, withDOMNamespace } from "./namespace";
import { resolveNode, resolveSSRChild } from "./resolve-node";

// Associates each region's start marker with its end marker.
// This allows an outer region to clean up nodes inserted later by nested regions.
const rangeEndByStart = new WeakMap<Node, Node>();
const explicitTextNodes = new WeakSet<Node>();

/**
 * Flattens nested JSX arrays and coalesces adjacent primitive text values.
 * Explicit DOM Text nodes remain boundaries, while strings and numbers from
 * a compiled fragment run become one primitive value before DOM allocation.
 */
function normalizeTextSequences(value: JSX.Element): JSX.Element {
  if (!Array.isArray(value)) {
    if (
      typeof Node !== "undefined" &&
      value instanceof Node &&
      value.nodeType === 3
    ) {
      explicitTextNodes.add(value);
    }
    return value;
  }

  const normalized: JSX.Element[] = [];
  let text = "";
  let hasText = false;

  const flushText = (): void => {
    if (!hasText) return;
    normalized.push(text);
    text = "";
    hasText = false;
  };

  const append = (child: JSX.Element): void => {
    if (child === null || child === undefined || child === false) return;

    if (Array.isArray(child)) {
      for (const nested of child) append(nested);
      return;
    }

    if (typeof child === "function") {
      append((child as () => JSX.Element)());
      return;
    }

    if (typeof child === "string" || typeof child === "number") {
      text += String(child);
      hasText = true;
      return;
    }

    if (
      typeof Node !== "undefined" &&
      child instanceof Node &&
      child.nodeType === 3
    ) {
      explicitTextNodes.add(child);
    }

    flushText();
    normalized.push(child);
  };

  for (const child of value) append(child);
  flushText();

  if (normalized.length === 0) return [];
  if (normalized.length === 1) return normalized[0]!;
  return normalized;
}

export function $nodes(
  child: () => JSX.Element,
  existingRange?: ServerRenderedLazyRange,
): JSX.Element {
  const namespace = getCurrentDOMNamespace();
  const renderChild = () => withDOMNamespace(namespace, child);

  if (import.meta.env.SSR) {
    return resolveSSRChild(() =>
      normalizeTextSequences(renderChild()),
    ) as unknown as JSX.Element;
  }

  const start = existingRange?.start ?? document.createTextNode("");
  const end = existingRange?.end ?? document.createTextNode("");

  rangeEndByStart.set(start, end);

  // Preserve the server-rendered contents if the initial client render suspends.
  let nodes: Node[] = existingRange?.nodes ?? [];
  let revision = 0;

  $renderEffect(() => {
    // Resolve first. If NotReadyError occurs, preserve the current DOM.
    const nextNodes = resolveNode(() =>
      normalizeTextSequences(renderChild()),
    );
    const previousNodes = nodes;

    // Primitive values are materialized as fresh Text nodes by resolveNode.
    // Reuse the previous node at a stable position so a text-only fragment
    // updates its data instead of allocating and replacing a Text node.
    const sharedLength = Math.min(previousNodes.length, nextNodes.length);
    for (let index = 0; index < sharedLength; index++) {
      const previous = previousNodes[index]!;
      const next = nextNodes[index]!;

      if (
        previous.nodeType === 3 &&
        next.nodeType === 3 &&
        !explicitTextNodes.has(previous) &&
        !explicitTextNodes.has(next)
      ) {
        (previous as Text).data = (next as Text).data;
        nextNodes[index] = previous;
      }
    }

    nodes = nextNodes;

    // Invalidate DOM commits queued by older successful evaluations.
    const currentRevision = ++revision;

    const commit = () => {
      if (currentRevision !== revision) {
        return;
      }

      const parent = end.parentNode;

      if (!parent || start.parentNode !== parent) {
        return;
      }

      const nextSet = new Set(nextNodes);

      // Remove obsolete nodes, including the complete live ranges
      // of nested $nodes regions that were inserted asynchronously.
      for (const node of previousNodes) {
        if (nextSet.has(node) || node.parentNode !== parent) {
          continue;
        }

        const rangeEnd = rangeEndByStart.get(node);

        if (rangeEnd && rangeEnd.parentNode === parent) {
          // Confirm that the end marker is reachable from the start.
          let cursor: Node | null = node;

          while (cursor && cursor !== rangeEnd) {
            cursor = cursor.nextSibling;
          }

          if (cursor === rangeEnd) {
            // Remove the live range, not just the originally tracked nodes.
            let current: Node | null = node;

            while (current) {
              const next: Node | null = current.nextSibling;
              parent.removeChild(current);

              if (current === rangeEnd) {
                break;
              }

              current = next;
            }

            continue;
          }
        }

        // Ordinary node, or a range whose markers are no longer together.
        if (node.parentNode === parent) {
          parent.removeChild(node);
        }
      }

      // Walk the live range and keep nodes that are already in the right order in place.
      // This is important during hydration: moving claimed SSR nodes can cause visible jitter.
      let cursor: Node | null = start.nextSibling;

      for (const node of nextNodes) {
        if (node === cursor) {
          cursor = cursor.nextSibling;
          continue;
        }

        parent.insertBefore(node, cursor && cursor !== end ? cursor : end);
      }

      // Remove any untracked leftovers still inside this region.
      while (cursor && cursor !== end) {
        const next: Node | null = cursor.nextSibling;
        parent.removeChild(cursor);
        cursor = next;
      }
    };

    if (end.parentNode) {
      commit();
    } else {
      // Initial evaluation can happen before the parent inserts the markers.
      queueMicrotask(commit);
    }
  });

  return [start, ...nodes, end];
}

/**
 * Removes a rendered node and, when it is the start of a managed $nodes
 * region, the complete live range owned by that region.
 *
 * $insert uses this when its owner is disposed so asynchronously inserted
 * descendants inside nested $nodes regions cannot be left behind.
 */
export function removeRenderedNode(parent: Node, node: Node): void {
  if (node.parentNode !== parent) return;

  const rangeEnd = rangeEndByStart.get(node);

  if (rangeEnd && rangeEnd.parentNode === parent) {
    let cursor: Node | null = node;

    while (cursor && cursor !== rangeEnd) {
      cursor = cursor.nextSibling;
    }

    if (cursor === rangeEnd) {
      let current: Node | null = node;

      while (current) {
        const next: Node | null = current.nextSibling;
        parent.removeChild(current);

        if (current === rangeEnd) break;
        current = next;
      }

      return;
    }
  }

  parent.removeChild(node);
}
