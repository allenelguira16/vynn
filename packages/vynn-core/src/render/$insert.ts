import type { JSX } from "../jsx-runtime";

import {
  claimHydrationText,
  isHydrationClaimActive,
  synchronizeHydrationText,
} from "../client/hydration-runtime";
import { $claimTemplateAnchor } from "./$template";
import { withHeadElementCreation } from "./head-element-context";

import { $renderEffect } from "../reactivity/effect";
import { getOwner, getOwnerCleanups } from "../life-cycle/owner";
import { removeRenderedNode } from "./$nodes";
import { hasRawHTMLContent } from "./$attr";
import { getChildDOMNamespace, getCurrentDOMNamespace, withDOMNamespace } from "./namespace";
import {
  createSSRText,
  resolveNode,
  resolveSSRChild,
  SSR_ELEMENT,
  SSR_FRAGMENT,
  SSR_TEXT,
  type SSR_NODE,
} from "./resolve-node";

function getSSRTextContent(node: SSR_NODE): string {
  if (node instanceof SSR_TEXT) return node.value;
  if (node instanceof SSR_ELEMENT || node instanceof SSR_FRAGMENT) {
    return node.children.map(getSSRTextContent).join("");
  }
  return "";
}

/**
 * Inserts missing nodes around hydrated nodes without moving nodes that are
 * already in their correct parent.
 */
function insertInitialNodes(
  parent: Node,
  nodes: Node[],
  before: Node | null,
): void {
  let previous: Node | null = null;

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];

    if (node.parentNode === parent) {
      previous = node;
      continue;
    }

    let anchor: Node | null = null;

    if (previous?.parentNode === parent) {
      anchor = previous.nextSibling;
    } else {
      for (let j = i + 1; j < nodes.length; j++) {
        if (nodes[j].parentNode === parent) {
          anchor = nodes[j];
          break;
        }
      }

      if (anchor === null && before?.parentNode === parent) {
        anchor = before;
      }
    }

    parent.insertBefore(node, anchor);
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
export type InsertParent = Element | DocumentFragment | SSR_ELEMENT | SSR_FRAGMENT;

export function $insert<E extends InsertParent>(
  element: E,
  child: (() => JSX.Element) | JSX.Element,
  slotId: string,
): Node;
export function $insert<E extends InsertParent>(
  element: E,
  child: (() => JSX.Element) | JSX.Element,
  before?: Node | null,
): void | (() => void);
export function $insert<E extends InsertParent>(
  element: E,
  child: (() => JSX.Element) | JSX.Element,
  before: Node | string | null = null,
): void | (() => void) | Node {

  if (import.meta.env.SSR) {
    const parent = element as unknown as SSR_ELEMENT | SSR_FRAGMENT;

    if (parent instanceof SSR_ELEMENT && parent.innerHTML !== undefined) {
      throw new Error("[vynn]: An element cannot have both the `html` prop and children.");
    }

    const renderChild = typeof child === "function" ? child : () => child;

    const childNamespace = parent instanceof SSR_ELEMENT
      ? getChildDOMNamespace(parent.namespaceURI, parent.type)
      : parent.namespaceURI;
    const nodes = resolveSSRChild(() => withDOMNamespace(childNamespace, renderChild));

    // A title is RCDATA: comment anchors are serialized as visible text there.
    // Dynamic title content is therefore compiled as one complete text value.
    if (parent instanceof SSR_ELEMENT && parent.type === "title" && typeof before !== "string") {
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

  const parent = element as Element | DocumentFragment;
  if (parent instanceof Element && hasRawHTMLContent(parent)) {
    throw new Error("[vynn]: An element cannot have both the `html` prop and children.");
  }

  const isTitle = parent instanceof Element && parent.localName === "title";
  const slotStartAnchor =
    typeof before === "string" && isTitle
      ? ($claimTemplateAnchor(parent, "start-" + before) as Node)
      : null;
  const slotAnchor =
    typeof before === "string"
      ? ($claimTemplateAnchor(parent, before) as Node)
      : before;
  // Primitive text bindings use a single retained Text reference. The
  // generic Node[] path is created only when a child actually renders a
  // fragment, element, or component.
  let oldNodes: Node[] | undefined;
  let oldText: Text | undefined;
  let rendered = false;

  const owner = getOwner();
  const dispose = $renderEffect(() => {
    const initialHydration = !rendered && isHydrationClaimActive();
    const target = slotAnchor?.parentNode ?? parent;
    const childNamespace = parent instanceof Element
      ? getChildDOMNamespace(parent.namespaceURI, parent.localName)
      : getCurrentDOMNamespace();
    const renderChild = typeof child === "function" ? child : () => child;

    if (isTitle) {
      const newNodes = withDOMNamespace(childNamespace, () =>
        withHeadElementCreation(() => resolveNode(renderChild, false)),
      );

      // Keep the complete title as one text node. HTML parses <title> as
      // RCDATA, so compiler comment markers would become visible characters.
      const initialTitleNodes: Node[] = [];

      if (initialHydration) {
        if (
          slotStartAnchor?.parentNode === target &&
          slotAnchor?.parentNode === target
        ) {
          let current = slotStartAnchor.nextSibling;
          while (current && current !== slotAnchor) {
            initialTitleNodes.push(current);
            current = current.nextSibling;
          }
        } else {
          let current = target.firstChild;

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

        if (text.parentNode !== target) {
          target.insertBefore(
            text,
            slotAnchor?.parentNode === target ? slotAnchor : null,
          );
        }

        retained.push(text);
      }

      const retainedSet = new Set(retained);
      for (const node of [...(oldNodes ?? []), ...initialTitleNodes]) {
        if (!retainedSet.has(node) && node.parentNode === target) {
          target.removeChild(node);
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

      text.data = resolved.textValue;

      // Retire a previous non-scalar child before switching to this Text node.
      for (const node of oldNodes ?? []) {
        if (node !== text && node.parentNode === target) {
          target.removeChild(node);
        }
      }
      oldNodes = undefined;

      if (text.parentNode !== target) {
        const reference = slotAnchor?.parentNode === target ? slotAnchor : null;
        target.insertBefore(text, reference);
      }

      oldText = text;
      rendered = true;
      return;
    }

    const newNodes = resolved.nodes;
    const articleNode = newNodes.find(
      (node): node is Element => node instanceof Element && node.localName === "article",
    );
    if (articleNode) {
      console.log("INSERT_ARTICLE_TARGET", {
        parent: parent.nodeName,
        parentConnected: parent.isConnected,
        slotAnchor: slotAnchor?.nodeName,
        slotParent: slotAnchor?.parentNode?.nodeName,
        slotParentConnected: slotAnchor?.parentNode?.isConnected,
        target: target.nodeName,
        targetConnected: target.isConnected,
        articleParentBefore: articleNode.parentNode?.nodeName,
        claimActive: isHydrationClaimActive(),
        initialHydration,
        previousNodes: oldNodes?.map((node) => node.nodeName),
      });
    }
    const previousNodes = oldNodes ?? (oldText ? [oldText] : []);

    if (previousNodes.length === 0) {
      if (initialHydration) {
        insertInitialNodes(target, newNodes, slotAnchor?.parentNode === target ? slotAnchor : null);
      } else {
        // Preserve the original CSR insertion behavior. In CSR, nested
        // render effects may already have inserted nodes that need positioning.
        const reference = slotAnchor?.parentNode === target ? slotAnchor : null;
        for (const node of newNodes) {
          target.insertBefore(node, reference);
        }
      }
    } else {
      const nextSet = new Set(newNodes);

      // A child owner (for example, the outgoing route owner) may already
      // have removed its nodes before this parent slot is reconciled.
      // Retire only obsolete nodes that are still inside this slot's target.
      for (const node of previousNodes) {
        if (!nextSet.has(node) && node.parentNode === target) {
          removeRenderedNode(target, node);
        }
      }

      // Reconcile from right to left so already-mounted nodes retain their
      // identity and missing/replaced nodes can be inserted before the next
      // node in the slot. This avoids replaceChild() on detached old nodes.
      let reference = slotAnchor?.parentNode === target ? slotAnchor : null;

      for (let i = newNodes.length - 1; i >= 0; i--) {
        const node = newNodes[i];

        if (node.parentNode !== target || node.nextSibling !== reference) {
          target.insertBefore(node, reference);
        }

        reference = node;
      }
    }

    oldNodes = newNodes;
    oldText = undefined;
    rendered = true;
  });

  let disposed = false;

  const cleanup = () => {
    if (disposed) return;
    disposed = true;

    if (owner?.cleanups) {
      const index = owner.cleanups.indexOf(cleanup);
      if (index !== -1) owner.cleanups.splice(index, 1);
    }

    try {
      dispose();
    } finally {
      for (const node of oldNodes ?? []) {
        if (node.parentNode) removeRenderedNode(node.parentNode, node);
      }

      if (oldText?.parentNode) {
        removeRenderedNode(oldText.parentNode, oldText);
      }

      oldNodes = undefined;
      oldText = undefined;
    }
  };

  if (owner) {
    getOwnerCleanups(owner).push(cleanup);
  }

  return typeof before === "string" ? slotAnchor! : cleanup;
}
