import type { ServerRenderedLazyRange } from "../client/hydration-runtime";
import type { JSX } from "../jsx-runtime";


import { $renderEffect } from "../reactivity/render-effect";
import { getCurrentDOMNamespace, withDOMNamespace } from "./namespace";
import { resolveNode, resolveSSRChild } from "./resolve-node";

// Associates each region's start marker with its end marker.
// This allows an outer region to clean up nodes inserted later by nested regions.
const rangeEndByStart = new WeakMap<Node, Node>();

export function $nodes(
  child: () => JSX.Element,
  existingRange?: ServerRenderedLazyRange,
): JSX.Element {
  const namespace = getCurrentDOMNamespace();
  const renderChild = () => withDOMNamespace(namespace, child);

  if (import.meta.env.SSR) {
    return resolveSSRChild(renderChild) as unknown as JSX.Element;
  }

  const start = existingRange?.start ?? document.createTextNode("");
  const end = existingRange?.end ?? document.createTextNode("");

  rangeEndByStart.set(start, end);

  // Preserve the server-rendered contents if the initial client render suspends.
  let nodes: Node[] = existingRange?.nodes ?? [];
  let revision = 0;

  $renderEffect(() => {
    // Resolve first. If NotReadyError occurs, preserve the current DOM.
    const nextNodes = resolveNode(renderChild);
    const previousNodes = nodes;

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
