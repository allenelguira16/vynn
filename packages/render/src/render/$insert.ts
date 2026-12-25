import type { JSX } from "../jsx-runtime";

import {
  claimHydrationText,
  isHydrationClaimActive,
  isHydrating,
  synchronizeHydrationText,
} from "../client/hydration-runtime";
import { $claimTemplateAnchor } from "./$template";
import { withTitleText } from "./title-text-context";

import { $renderEffect } from "@vynn/reactivity";
import {
  createOwner,
  disposeOwner,
  getOwner,
  getOwnerCleanups,
  runWithOwner,
  type Owner,
} from "@vynn/reactivity";
import {
  hasRegisteredOwnerNodeInScope,
  hasRegisteredOwnerNodeOutsideScope,
  registerNodeCleanup,
  registerOwnerNode,
  unregisterNodeCleanup,
} from "./$cmpnt.util";
import { removeRenderedNode } from "./$nodes";
import { hasRawHTMLContent } from "./$attr";
import { HTML_NAMESPACE, getChildDOMNamespace, withDOMNamespace } from "./namespace";
import { getRenderHostOrUndefined } from "../host";
import { reconcileChildRegionNodes, type ChildRegionOperations } from "../dom/child-region";
import {
  createRenderText as createTextNode,
  getRenderElementName as getElementName,
  getRenderElementNamespace as getElementNamespace,
  getRenderNodeFirstChild as getNodeFirstChild,
  getRenderNodeKind,
  getRenderNodeNextSibling as getNodeNextSibling,
  getRenderNodeParent as getNodeParent,
  getRenderNodeText as getNodeText,
  insertRenderNodeBefore as insertNodeBefore,
  isRenderTextNode as isTextNode,
  setRenderText as setTextNode,
} from "../dom/node-operations";
import {
  createSSRText,
  resolveNode,
  resolveSSRChild,
  SSR_ELEMENT,
  SSR_TEXT,
  type SSR_NODE,
} from "./resolve-node";

function getSSRTextContent(node: SSR_NODE): string {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) {
    const renderNode = node as unknown as Node;
    const kind = getRenderNodeKind(renderNode);
    if (kind === "text") return getNodeText(renderNode);

    if (kind === "element" || kind === "fragment") {
      let value = "";
      let child = getNodeFirstChild(renderNode);

      while (child) {
        value += getSSRTextContent(child as unknown as SSR_NODE);
        child = getNodeNextSibling(child);
      }

      return value;
    }

    // Comments are markers, not title text.
    return "";
  }

  if (node instanceof SSR_TEXT) return node.value;
  if (node instanceof SSR_ELEMENT) {
    return node.children.map(getSSRTextContent).join("");
  }
  return "";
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

    const attributes = getRenderHostOrUndefined()?.attributes;
    const hasRawHTML = attributes?.hasRawHTML(element) ?? parent.innerHTML !== undefined;

    if (hasRawHTML) {
      throw new Error("[vynn]: An element cannot have both the `html` prop and children.");
    }

    const renderChild = typeof child === "function" ? child : () => child;

    const operations = getRenderHostOrUndefined()?.nodes;
    const parentNamespace = operations?.isNode(parent)
      ? operations.namespace(parent) ?? parent.namespaceURI
      : parent.namespaceURI;
    const parentName = operations?.isNode(parent)
      ? operations.elementName(parent)
      : parent.type;
    const childNamespace = getChildDOMNamespace(parentNamespace, parentName);
    const nodes = resolveSSRChild(() => withDOMNamespace(childNamespace, renderChild));

    // A title is RCDATA: comment anchors are serialized as visible text there.
    // Dynamic title content is therefore compiled as one complete text value.
    if (parentName === "title" && typeof before !== "string") {
      const value = nodes.map(getSSRTextContent).join("");
      if (value) {
        const text = createSSRText(value);
        const operations = getRenderHostOrUndefined()?.nodes;
        if (operations?.isNode(parent) && operations.isNode(text)) {
          operations.insertBefore(parent, text, null);
        } else {
          parent.appendChild(text);
        }
      }
      return;
    }

    const reference =
      typeof before === "string"
        ? ($claimTemplateAnchor(parent, before) as unknown as SSR_NODE)
        : (before as unknown as SSR_NODE | null);

    for (const node of nodes) {
      const operations = getRenderHostOrUndefined()?.nodes;
      if (operations?.isNode(parent) && operations.isNode(node) && (reference === null || operations.isNode(reference))) {
        operations.insertBefore(parent, node, reference);
      } else {
        parent.insertBefore(node, reference);
      }
    }

    return typeof before === "string" ? (reference as unknown as Node) : undefined;
  }

  if (hasRawHTMLContent(element)) {
    throw new Error("[vynn]: An element cannot have both the `html` prop and children.");
  }

  const slotStartAnchor =
    typeof before === "string" && getElementName(element) === "title"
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
  // Scalar text children never reconcile node arrays, so defer this adapter
  // until a slot first renders structural nodes.
  let childRegionOperations: ChildRegionOperations | undefined;

  let renderOwner: Owner | undefined;

  const stopRenderEffect = runWithOwner(scopeOwner, () =>
    $renderEffect(() => {
      const previousRenderOwner = renderOwner;
      const currentRenderOwner = requiresRenderOwner
        ? createOwner(scopeOwner, { identity: false })
        : undefined;

      const render = () => {
          const initialHydration = !rendered && isHydrating();

          const childNamespace = getChildDOMNamespace(
            getElementNamespace(element) ?? HTML_NAMESPACE,
            getElementName(element),
          );
          const renderChild = typeof child === "function" ? child : () => child;

          if (getElementName(element) === "title") {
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

            // The title render effect may be scheduled after the root
            // hydration queues have been released. Dynamic title templates
            // serialize without children, so an existing child here is the
            // server-rendered RCDATA value even when isHydrating() is already false.
            const hasExistingTitleContent =
              !rendered && getNodeFirstChild(element) !== null;

            if (initialHydration || hasExistingTitleContent) {
              if (
                slotStartAnchor && getNodeParent(slotStartAnchor) === element &&
                slotAnchor && getNodeParent(slotAnchor) === element
              ) {
                let current = getNodeNextSibling(slotStartAnchor);
                while (current && current !== slotAnchor) {
                  initialTitleNodes.push(current);
                  current = getNodeNextSibling(current);
                }
              } else {
                let current = getNodeFirstChild(element);

                while (current) {
                  initialTitleNodes.push(current);
                  current = getNodeNextSibling(current);
                }
              }
            }

            const textValue = newNodes.map(getNodeText).join("");
            const existingText =
              oldText ??
              oldNodes?.find(isTextNode) ??
              initialTitleNodes.find(isTextNode);
            const retained: Node[] = [];

            if (textValue.length > 0) {
              const text = existingText ?? createTextNode(textValue);
              setTextNode(text, textValue);

              if (getNodeParent(text) !== element) {
                insertNodeBefore(
                  element,
                  text,
                  slotAnchor && getNodeParent(slotAnchor) === element ? slotAnchor : null,
                );
              }

              retained.push(text);
            }

            const retainedSet = new Set(retained);
            for (const node of [...(oldNodes ?? []), ...initialTitleNodes]) {
              if (!retainedSet.has(node) && getNodeParent(node) === element) {
                removeRenderedNode(element, node, scopeOwner);
              }
            }

            oldText = retained[0] && isTextNode(retained[0]) ? retained[0] : undefined;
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
            let preserveParserAdjustedText = false;

            if (!text) {
              if (resolved.claimText) {
                const hydrating = isHydrationClaimActive();
                const claimed = claimHydrationText();
                const parentTag = getElementName(element).toLowerCase();
                const parserIgnoresLeadingLineFeed =
                  getElementNamespace(element) === HTML_NAMESPACE &&
                  (parentTag === "pre" || parentTag === "listing" || parentTag === "textarea");
                const normalizedExpectedText = resolved.textValue.replace(/\r\n?/g, "\n");
                const parserDroppedLeadingLineFeed =
                  hydrating &&
                  parserIgnoresLeadingLineFeed &&
                  claimed !== undefined &&
                  normalizedExpectedText.startsWith("\n") &&
                  claimed.data === normalizedExpectedText.slice(1);

                if (
                  claimed &&
                  (
                    !hydrating ||
                    parserDroppedLeadingLineFeed ||
                    synchronizeHydrationText(claimed, resolved.textValue)
                  )
                ) {
                  text = claimed;
                  preserveParserAdjustedText = parserDroppedLeadingLineFeed;
                }
              }

              text ??= createTextNode(resolved.textValue);
            }

            // The HTML parser discards one leading line feed immediately after
            // <pre>, <listing>, or <textarea>. Keep that browser-parsed text
            // untouched during the initial claim, then apply the complete
            // reactive value normally on the next update.
            if (!preserveParserAdjustedText) {
              setTextNode(text, resolved.textValue);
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
              if (node !== text && getNodeParent(node) === element) {
                removeRenderedNode(element, node, scopeOwner);
              }
            }
            oldNodes = undefined;

            if (getNodeParent(text) !== element) {
              const reference = slotAnchor && getNodeParent(slotAnchor) === element ? slotAnchor : null;
              insertNodeBefore(element, text, reference);
            }

            oldText = text;
            rendered = true;
            return;
          }

          const newNodes = resolved.nodes;
          const previousNodes = oldNodes ?? (oldText ? [oldText] : []);

          childRegionOperations ??= {
            getParent: getNodeParent,
            getNextSibling: getNodeNextSibling,
            insertBefore: insertNodeBefore,
            remove: (node: Node) => removeRenderedNode(element, node, scopeOwner),
          };

          reconcileChildRegionNodes(
            element,
            previousNodes,
            newNodes,
            slotAnchor,
            initialHydration,
            childRegionOperations,
          );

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
