import type { JSX } from "../jsx-runtime";

import {
  claimHydrationText,
  isHydrationClaimActive,
  isHydrating,
  synchronizeHydrationText,
} from "../client/hydration-runtime";
import { $claimTemplateAnchor } from "./$template";
import { getElementChildContainer } from "./template-content";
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
  SSR_TEXT,
  type SSR_NODE,
} from "./resolve-node";

const rawTextElements = new Set([
  "script", "style", "xmp", "noembed", "noframes", "noscript",
]);

function isRawTextElement(tagName: string): boolean {
  return rawTextElements.has(tagName.toLowerCase());
}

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
function insertInitialNodes(
  element: Node,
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

function insertFragmentChild(
  roots: JSX.Element[],
  child: (() => JSX.Element) | JSX.Element,
  slotId: string,
): Node {
  const anchor = $claimTemplateAnchor(roots, slotId) as Node | SSR_NODE;
  const renderChild = typeof child === "function" ? child : () => child;
  const namespace = getCurrentDOMNamespace();

  if (import.meta.env.SSR) {
    const nodes = resolveSSRChild(() => withDOMNamespace(namespace, renderChild));
    const index = roots.indexOf(anchor as unknown as JSX.Element);
    if (index < 0) throw new Error("[vynn]: A root fragment slot anchor is not part of its template.");
    roots.splice(index, 0, ...nodes as unknown as JSX.Element[]);
    return anchor as unknown as Node;
  }

  const slotAnchor = anchor as Node;
  let oldNodes: Node[] = [];
  let rendered = false;
  const owner = getOwner();

  const dispose = $renderEffect(() => {
    const target = slotAnchor.parentNode;
    if (!target) return;

    const initialHydration = !rendered && isHydrating();
    const nextNodes = withDOMNamespace(namespace, () => resolveNode(renderChild));
    const nextSet = new Set(nextNodes);

    if (initialHydration && oldNodes.length === 0) {
      insertInitialNodes(target, nextNodes, slotAnchor);
    } else {
      for (const previous of oldNodes) {
        if (!nextSet.has(previous)) removeRenderedNode(target, previous);
      }
      let cursor: Node | null = slotAnchor;
      for (let index = nextNodes.length - 1; index >= 0; index--) {
        const node = nextNodes[index];
        if (node.parentNode === target && node.nextSibling === cursor) {
          cursor = node;
          continue;
        }
        target.insertBefore(node, cursor);
        cursor = node;
      }
    }

    for (const previous of oldNodes) {
      const previousIndex = roots.indexOf(previous as unknown as JSX.Element);
      if (previousIndex >= 0) roots.splice(previousIndex, 1);
    }
    const anchorIndex = roots.indexOf(slotAnchor as unknown as JSX.Element);
    if (anchorIndex < 0) throw new Error("[vynn]: A root fragment slot anchor is not part of its template.");
    roots.splice(anchorIndex, 0, ...nextNodes as unknown as JSX.Element[]);

    oldNodes = nextNodes;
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
      const target = slotAnchor.parentNode;
      if (target) for (const node of oldNodes) removeRenderedNode(target, node);
      for (const node of oldNodes) {
        const index = roots.indexOf(node as unknown as JSX.Element);
        if (index >= 0) roots.splice(index, 1);
      }
      oldNodes = [];
    }
  };

  if (owner) getOwnerCleanups(owner).push(cleanup);
  return slotAnchor;
}

/**
 * Inserts reactive content into an element or a root fragment slot.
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
): Node;
export function $insert(
  element: JSX.Element[],
  child: (() => JSX.Element) | JSX.Element,
  slotId: string,
): Node;
export function $insert<E extends Element>(
  element: E,
  child: (() => JSX.Element) | JSX.Element,
  before?: Node | null,
): void | (() => void);
export function $insert<E extends Element>(
  element: E | JSX.Element[],
  child: (() => JSX.Element) | JSX.Element,
  before: Node | string | null = null,
): void | (() => void) | Node {
  if (Array.isArray(element)) {
    if (typeof before !== "string") throw new Error("[vynn]: A root fragment insertion requires a template slot id.");
    return insertFragmentChild(element, child, before);
  }

  if (import.meta.env.SSR) {
    const parent = element as unknown as SSR_ELEMENT;

    if (parent.innerHTML !== undefined) {
      throw new Error("[vynn]: An element cannot have both the `html` prop and children.");
    }

    const renderChild = typeof child === "function" ? child : () => child;

    const childNamespace = getChildDOMNamespace(parent.namespaceURI, parent.type);
    const nodes = resolveSSRChild(() => withDOMNamespace(childNamespace, renderChild));

    // RAWTEXT has no usable comment or element markers. The compiler emits
    // one text-only child expression, which is kept as a single SSR text node.
    if (isRawTextElement(parent.type)) {
      if (typeof before === "string" || nodes.some((node) => !(node instanceof SSR_TEXT))) {
        throw new Error("[vynn]: Raw-text elements only support text children.");
      }
      const value = nodes.map(getSSRTextContent).join("");
      if (value) parent.appendChild(createSSRText(value));
      return;
    }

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
  const slotAnchor =
    typeof before === "string"
      ? ($claimTemplateAnchor(element, before) as Node)
      : before;
  const insertionTarget = getElementChildContainer(element);
  // Primitive text bindings use a single retained Text reference. The
  // generic Node[] path is created only when a child actually renders a
  // fragment, element, or component.
  let oldNodes: Node[] | undefined;
  let oldText: Text | undefined;
  let rendered = false;

  const owner = getOwner();
  const dispose = $renderEffect(() => {
    const initialHydration = !rendered && isHydrating();
    const childNamespace = getChildDOMNamespace(element.namespaceURI, element.localName);
    const renderChild = typeof child === "function" ? child : () => child;

    if (isRawTextElement(element.localName)) {
      if (typeof before === "string") {
        throw new Error("[vynn]: Raw-text elements cannot contain template slot anchors.");
      }

      const newNodes = withDOMNamespace(childNamespace, () => resolveNode(renderChild, false));
      if (newNodes.some((node) => node.nodeType !== Node.TEXT_NODE)) {
        throw new Error("[vynn]: Raw-text elements only support text children.");
      }

      const textValue = newNodes.map((node) => (node as Text).data).join("");
      const existingText =
        oldText ??
        oldNodes?.find((node): node is Text => node.nodeType === Node.TEXT_NODE) ??
        (initialHydration
          ? Array.from(element.childNodes).find((node): node is Text => node.nodeType === Node.TEXT_NODE)
          : undefined);
      const text = textValue.length > 0
        ? existingText ?? document.createTextNode(textValue)
        : undefined;

      for (const node of Array.from(element.childNodes)) {
        if (node !== text) element.removeChild(node);
      }

      if (text) {
        text.data = textValue;
        if (text.parentNode !== element) element.appendChild(text);
      }

      oldText = text;
      oldNodes = text ? [text] : [];
      rendered = true;
      return;
    }

    if (element.localName === "title") {
      const newNodes = withDOMNamespace(childNamespace, () =>
        withHeadElementCreation(() => resolveNode(renderChild, false)),
      );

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
          element.removeChild(node);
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
        if (node !== text && node.parentNode === insertionTarget) {
          insertionTarget.removeChild(node);
        }
      }
      oldNodes = undefined;

      if (text.parentNode !== insertionTarget) {
        const reference = slotAnchor?.parentNode === insertionTarget ? slotAnchor : null;
        insertionTarget.insertBefore(text, reference);
      }

      oldText = text;
      rendered = true;
      return;
    }

    const newNodes = resolved.nodes;
    const previousNodes = oldNodes ?? (oldText ? [oldText] : []);

    if (previousNodes.length === 0) {
      if (initialHydration) {
        insertInitialNodes(insertionTarget, newNodes, slotAnchor);
      } else {
        // Preserve the original CSR insertion behavior. In CSR, nested
        // render effects may already have inserted nodes that need positioning.
        const reference = slotAnchor?.parentNode === insertionTarget ? slotAnchor : null;
        for (const node of newNodes) {
          insertionTarget.insertBefore(node, reference);
        }
      }
    } else {
      const length = Math.min(previousNodes.length, newNodes.length);

      // Replace existing nodes.
      for (let i = 0; i < length; i++) {
        if (previousNodes[i] !== newNodes[i]) {
          insertionTarget.replaceChild(newNodes[i], previousNodes[i]);
        }
      }

      const reference = slotAnchor?.parentNode === insertionTarget ? slotAnchor : null;

      // Add new nodes immediately before the caller's anchor, when provided.
      for (let i = length; i < newNodes.length; i++) {
        insertionTarget.insertBefore(newNodes[i], reference);
      }

      // Remove nodes that no longer exist.
      for (let i = newNodes.length; i < previousNodes.length; i++) {
        if (previousNodes[i].parentNode === insertionTarget) {
          insertionTarget.removeChild(previousNodes[i]);
        }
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
        removeRenderedNode(insertionTarget, node);
      }

      if (oldText) {
        removeRenderedNode(insertionTarget, oldText);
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
