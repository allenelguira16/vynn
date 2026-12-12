import type { JSX } from "../jsx-runtime";

import {
  claimHydrationText,
  isHydrationClaimActive,
  isHydrating,
  synchronizeHydrationText,
} from "../client/hydration-runtime";
import { $claimTemplateAnchor } from "./$template";
import { withTitleText } from "./title-text-context";

import { $renderEffect } from "../reactivity/effect";
import {
  createOwner,
  disposeOwner,
  getOwner,
  getOwnerCleanups,
  runWithOwner,
  type Owner,
} from "../life-cycle/owner";
import {
  hasRegisteredOwnerNodeInScope,
  hasRegisteredOwnerNodeOutsideScope,
  registerNodeCleanup,
  registerOwnerNode,
  unregisterNodeCleanup,
} from "./$cmpnt.util";
import { removeRenderedNode, replaceRenderedNode } from "./$nodes";
import { hasRawHTMLContent } from "./$attr";
import { getChildDOMNamespace, withDOMNamespace } from "./namespace";
import {
  createSSRText,
  resolveNode,
  resolveSSRChild,
  SSR_ELEMENT,
  SSR_TEXT,
  type SSR_NODE,
} from "./resolve-node";

function getSSRTextContent(node: SSR_NODE): string {
  if (node instanceof SSR_TEXT) return node.value;
  if (node instanceof SSR_ELEMENT) {
    return node.children.map(getSSRTextContent).join("");
  }
  return "";
}

/**
 * Inserts missing nodes around hydrated nodes without moving nodes that are
 * already in their correct parent.
 */
function insertInitialNodes<E extends Element>(
  element: E,
  nodes: Node[],
  before: Node | null,
): void {
  let previous: Node | null = null;

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];

    if (node.parentNode === element) {
      previous = node;
      continue;
    }

    let anchor: Node | null = null;

    if (previous?.parentNode === element) {
      anchor = previous.nextSibling;
    } else {
      for (let j = i + 1; j < nodes.length; j++) {
        if (nodes[j].parentNode === element) {
          anchor = nodes[j];
          break;
        }
      }

      if (anchor === null && before?.parentNode === element) {
        anchor = before;
      }
    }

    element.insertBefore(node, anchor);
    previous = node;
  }
}

/**
 * Inserts reactive content into an element.
 *
 * On the server, children are resolved directly and deferred async nodes
 * are preserved in the SSR tree.
 *
 * On the client, children are synchronized reactively.
 */
export function $insert<E extends Element>(
  element: E,
  child: (() => JSX.Element) | JSX.Element,
  slotId: string,
  requiresRenderOwner?: boolean,
): Node;
export function $insert<E extends Element>(
  element: E,
  child: (() => JSX.Element) | JSX.Element,
  before?: Node | null,
  requiresRenderOwner?: boolean,
): void | (() => void);
export function $insert<E extends Element>(
  element: E,
  child: (() => JSX.Element) | JSX.Element,
  before: Node | string | null = null,
  requiresRenderOwner = true,
): void | (() => void) | Node {

  if (import.meta.env.SSR) {
    const parent = element as unknown as SSR_ELEMENT;

    if (parent.innerHTML !== undefined) {
      throw new Error("[vynn]: An element cannot have both the `html` prop and children.");
    }

    const renderChild = typeof child === "function" ? child : () => child;

    const childNamespace = getChildDOMNamespace(parent.namespaceURI, parent.type);
    const nodes = resolveSSRChild(() => withDOMNamespace(childNamespace, renderChild));

    // A title is RCDATA: comment anchors are serialized as visible text there.
    // Dynamic title content is therefore compiled as one complete text value.
    if (parent.type === "title" && typeof before !== "string") {
      const value = nodes.map(getSSRTextContent).join("");
      if (value) parent.appendChild(createSSRText(value));
      return;
    }

    const reference =
      typeof before === "string"
        ? ($claimTemplateAnchor(parent, before) as unknown as SSR_NODE)
        : (before as unknown as SSR_NODE | null);

    for (const node of nodes) {
      parent.insertBefore(node, reference);
    }

    return typeof before === "string" ? (reference as unknown as Node) : undefined;
  }

  if (hasRawHTMLContent(element)) {
    throw new Error("[vynn]: An element cannot have both the `html` prop and children.");
  }

  const slotStartAnchor =
    typeof before === "string" && element.localName === "title"
      ? ($claimTemplateAnchor(element, "start-" + before) as Node)
      : null;
  const providedSlotAnchor =
    typeof before === "string"
      ? ($claimTemplateAnchor(element, before) as Node)
      : before;
  // Give unanchored dynamic slots a concrete DOM association. The title
  // element is special: text/comment markers would alter its RCDATA contents.
  const slotAnchor = providedSlotAnchor;
  // Primitive text bindings use a single retained Text reference. The
  // generic Node[] path is created only when a child actually renders a
  // fragment, element, or component.
  let oldNodes: Node[] | undefined;
  let oldText: Text | undefined;
  let rendered = false;

  const parentOwner = getOwner();
  const ownsScopeOwner = !parentOwner;
  const scopeOwner = parentOwner ?? createOwner(undefined, { identity: false });

  let renderOwner: Owner | undefined;

  const stopRenderEffect = runWithOwner(scopeOwner, () =>
    $renderEffect(() => {
      const previousRenderOwner = renderOwner;
      const currentRenderOwner = requiresRenderOwner
        ? createOwner(scopeOwner, { identity: false })
        : undefined;

      const render = () => {
          const initialHydration = !rendered && isHydrating();

          const childNamespace = getChildDOMNamespace(element.namespaceURI, element.localName);
          const renderChild = typeof child === "function" ? child : () => child;

          if (element.localName === "title") {
            const newNodes = withDOMNamespace(childNamespace, () =>
              withTitleText(() => resolveNode(renderChild, false)),
            );
            if (currentRenderOwner && !slotAnchor) {
              for (const node of newNodes) {
                if (
                  !hasRegisteredOwnerNodeInScope(node, currentRenderOwner) &&
                  !hasRegisteredOwnerNodeOutsideScope(node, previousRenderOwner)
                ) {
                  registerOwnerNode(node, currentRenderOwner);
                }
              }
            }

            // Keep the complete title as one text node. HTML parses <title> as
            // RCDATA, so compiler comment markers would become visible characters.
            const initialTitleNodes: Node[] = [];

            if (initialHydration) {
              if (
                slotStartAnchor?.parentNode === element &&
                slotAnchor?.parentNode === element
              ) {
                let current = slotStartAnchor.nextSibling;
                while (current && current !== slotAnchor) {
                  initialTitleNodes.push(current);
                  current = current.nextSibling;
                }
              } else {
                let current = element.firstChild;

                while (current) {
                  initialTitleNodes.push(current);
                  current = current.nextSibling;
                }
              }
            }

            const textValue = newNodes.map((node) => node.textContent ?? "").join("");
            const existingText =
              oldText ??
              oldNodes?.find((node): node is Text => node.nodeType === Node.TEXT_NODE) ??
              initialTitleNodes.find((node): node is Text => node.nodeType === Node.TEXT_NODE);
            const retained: Node[] = [];

            if (textValue.length > 0) {
              const text = existingText ?? document.createTextNode(textValue);
              text.data = textValue;

              if (text.parentNode !== element) {
                element.insertBefore(
                  text,
                  slotAnchor?.parentNode === element ? slotAnchor : null,
                );
              }

              retained.push(text);
            }

            const retainedSet = new Set(retained);
            for (const node of [...(oldNodes ?? []), ...initialTitleNodes]) {
              if (!retainedSet.has(node) && node.parentNode === element) {
                removeRenderedNode(element, node, scopeOwner);
              }
            }

            oldText = retained[0] instanceof Text ? retained[0] : undefined;
            oldNodes = retained;
            rendered = true;
            return;
          }

          const resolved = withDOMNamespace(childNamespace, () => {
            const value = renderChild();

            // Match resolveElement's primitive semantics, but avoid creating a
            // temporary Text node and singleton Node[] for the common text case.
            if (
              value === null ||
              value === undefined ||
              value === false ||
              typeof value === "string" ||
              typeof value === "number"
            ) {
              return {
                kind: "text" as const,
                textValue:
                  typeof value === "string" || typeof value === "number"
                    ? String(value)
                    : "",
                claimText: typeof value === "string" || typeof value === "number",
              };
            }

            return { kind: "nodes" as const, nodes: resolveNode(() => value) };
          });

          if (resolved.kind === "nodes" && currentRenderOwner && !slotAnchor) {
            for (const node of resolved.nodes) {
              if (
                !hasRegisteredOwnerNodeInScope(node, currentRenderOwner) &&
                !hasRegisteredOwnerNodeOutsideScope(node, previousRenderOwner)
              ) {
                registerOwnerNode(node, currentRenderOwner);
              }
            }
          }

          if (resolved.kind === "text") {
            let text = oldText;

            if (!text) {
              if (resolved.claimText) {
                const hydrating = isHydrationClaimActive();
                const claimed = claimHydrationText();

                if (claimed && (!hydrating || synchronizeHydrationText(claimed, resolved.textValue))) {
                  text = claimed;
                }
              }

              text ??= document.createTextNode(resolved.textValue);
            }

            if (
              element.localName === "td" &&
              element.parentElement?.firstElementChild?.textContent === "501"
            ) {
              console.log("[insert-debug:row-501-commit]", {
                textValue: resolved.textValue,
                oldText: oldText?.data,
                oldTextAttached: oldText?.parentNode === element,
                elementConnected: element.isConnected,
                rootNodeName: element.getRootNode().nodeName,
                tableContainsCell: !!element.closest("table")?.contains(element),
                tableRowCount: element.closest("table")?.querySelectorAll("tbody > tr").length,
                tdTextAfterWrite: element.textContent,
                textConnected: text.isConnected,
              });
            }
            if (
              element.localName === "td" &&
              element.parentElement?.firstElementChild?.textContent === "501"
            ) {
              element.setAttribute("data-debug-row-501-binding", "true");
            }
            text.data = resolved.textValue;
            if (
              element.localName === "td" &&
              element.parentElement?.firstElementChild?.textContent === "501" &&
              resolved.textValue === "502"
            ) {
              console.log("[insert-debug:row-501-after-write]", {
                elementHTML: element.outerHTML,
                rowHTML: element.parentElement?.outerHTML,
                tableContainsCell: !!element.closest("table")?.contains(element),
                rootNodeName: element.getRootNode().nodeName,
              });
            }
            if (
              currentRenderOwner &&
              !slotAnchor &&
              !hasRegisteredOwnerNodeInScope(text, currentRenderOwner) &&
              !hasRegisteredOwnerNodeOutsideScope(text, previousRenderOwner)
            ) {
              registerOwnerNode(text, currentRenderOwner);
            }

            // Retire a previous non-scalar child before switching to this Text node.
            for (const node of oldNodes ?? []) {
              if (node !== text && node.parentNode === element) {
                removeRenderedNode(element, node, scopeOwner);
              }
            }
            oldNodes = undefined;

            if (text.parentNode !== element) {
              const reference = slotAnchor?.parentNode === element ? slotAnchor : null;
              element.insertBefore(text, reference);
            }

            oldText = text;
            rendered = true;
            return;
          }

          const newNodes = resolved.nodes;
          const previousNodes = oldNodes ?? (oldText ? [oldText] : []);

          if (previousNodes.length === 0) {
            if (initialHydration) {
              insertInitialNodes(element, newNodes, slotAnchor);
            } else {
              // Preserve the original CSR insertion behavior. In CSR, nested
              // render effects may already have inserted nodes that need positioning.
              const reference = slotAnchor?.parentNode === element ? slotAnchor : null;
              for (const node of newNodes) {
                element.insertBefore(node, reference);
              }
            }
          } else {
            const length = Math.min(previousNodes.length, newNodes.length);

            // Replace existing nodes. Reused nodes are moved without disposing
            // their Owners; removed ranges are disposed as complete units.
            const nextSet = new Set(newNodes);

            for (let i = 0; i < length; i++) {
              const previousNode = previousNodes[i]!;
              const nextNode = newNodes[i]!;

              if (previousNode === nextNode) continue;

              if (nextSet.has(previousNode)) {
                element.replaceChild(nextNode, previousNode);
              } else {
                replaceRenderedNode(element, previousNode, nextNode, scopeOwner);
              }
            }

            const reference = slotAnchor?.parentNode === element ? slotAnchor : null;

            // Add new nodes immediately before the caller's anchor, when provided.
            for (let i = length; i < newNodes.length; i++) {
              element.insertBefore(newNodes[i], reference);
            }

            // Remove nodes and complete nested ranges that no longer exist.
            for (let i = newNodes.length; i < previousNodes.length; i++) {
              const previousNode = previousNodes[i]!;

              if (previousNode.parentNode === element) {
                removeRenderedNode(element, previousNode, scopeOwner);
              }
            }
          }

          oldNodes = newNodes;
          oldText = undefined;
          rendered = true;
      };

      try {
        if (currentRenderOwner) {
          runWithOwner(currentRenderOwner, render);
        } else {
          render();
        }
      } catch (error) {
        if (currentRenderOwner) disposeOwner(currentRenderOwner);
        throw error;
      }

      renderOwner = currentRenderOwner;
      if (previousRenderOwner) disposeOwner(previousRenderOwner);
    }),
  );

  let disposed = false;
  const cleanupTarget = slotAnchor ?? element;

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    unregisterNodeCleanup(cleanupTarget, cleanup);

    const cleanups = scopeOwner.cleanups;
    if (cleanups) {
      const index = cleanups.indexOf(cleanup);
      if (index !== -1) cleanups.splice(index, 1);
    }

    const currentRenderOwner = renderOwner;
    renderOwner = undefined;

    const errors: unknown[] = [];
    try {
      stopRenderEffect();
    } catch (error) {
      errors.push(error);
    }

    if (currentRenderOwner) {
      try {
        disposeOwner(currentRenderOwner);
      } catch (error) {
        errors.push(error);
      }
    }

    try {
      for (const node of oldNodes ?? []) {
        removeRenderedNode(element, node, scopeOwner);
      }

      if (oldText) {
        removeRenderedNode(element, oldText, scopeOwner);
      }

      oldNodes = undefined;
      oldText = undefined;
    } catch (error) {
      errors.push(error);
    }

    if (ownsScopeOwner && !scopeOwner.disposed) {
      try {
        disposeOwner(scopeOwner);
      } catch (error) {
        errors.push(error);
      }
    }

    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) {
      throw new AggregateError(errors, "[Vynn] Multiple dynamic slot cleanups failed.");
    }
  };

  getOwnerCleanups(scopeOwner).push(cleanup);
  registerNodeCleanup(cleanupTarget, cleanup);

  return typeof before === "string" ? slotAnchor! : cleanup;
}
