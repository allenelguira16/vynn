import type { JSX } from "../jsx-runtime";

import {
  claimHydrationText,
  isHydrationClaimActive,
  isHydrating,
  synchronizeHydrationText,
} from "../client/hydration-runtime";
import { $claimTemplateAnchor } from "./$template";
import { withTitleText } from "./title-text-context";

import { $renderEffectHandle } from "@vynn/reactivity";
import {
  createOwner,
  disposeOwner,
  getOwner,
  runWithOwner,
  setOwnerFinalizer,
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
import { getRenderHostOrUndefined, type RenderNodeOperations } from "../host";
import {
  createSSRText,
  resolveNode,
  resolveSSRChild,
  SSR_ELEMENT,
  SSR_TEXT,
  type SSR_NODE,
} from "./resolve-node";

// Reuse node-to-index storage between updates instead of allocating a Set for
// every dynamic node-array reconciliation. A WeakMap supports opaque host nodes
// without mutating platform-owned objects.
const nodeIndices = new WeakMap<Node, number>();

type InsertRenderComputation = Owner & {
  dispose(): void;
  element?: Element;
  child?: (() => JSX.Element) | JSX.Element;
  ownsScopeOwner?: boolean;
  requiresRenderOwner?: true;
  slotAnchor?: Node | null;
  slotStartAnchor?: Node;
  canReleaseTerminalSlotAnchor?: true;
  renderOwner?: Owner;
  oldNodes?: Node[];
  oldText?: Text;
  rendered?: boolean;
};

/** Shared slot finalizer; the computation itself is the node cleanup entry. */
function finalizeInsertRenderEffect(owner: Owner): void {
  const computation = owner as InsertRenderComputation;
  const cleanupTarget = computation.slotAnchor ?? computation.element;
  if (cleanupTarget) unregisterNodeCleanup(cleanupTarget, computation);

  const currentRenderOwner = computation.renderOwner;
  computation.renderOwner = undefined;

  const element = computation.element;
  const scopeOwner = computation.parent ?? undefined;
  const errors: unknown[] = [];

  if (currentRenderOwner) {
    try {
      disposeOwner(currentRenderOwner);
    } catch (error) {
      errors.push(error);
    }
  }

  try {
    if (element) {
      for (const node of computation.oldNodes ?? []) {
        removeRenderedNode(element, node, scopeOwner);
      }

      if (computation.oldText) {
        removeRenderedNode(element, computation.oldText, scopeOwner);
      }
    }

    computation.oldNodes = undefined;
    computation.oldText = undefined;
  } catch (error) {
    errors.push(error);
  }

  if (computation.ownsScopeOwner && scopeOwner && !scopeOwner.disposed) {
    try {
      disposeOwner(scopeOwner);
    } catch (error) {
      errors.push(error);
    }
  }

  computation.element = undefined;
  computation.child = undefined;
  computation.cleanupTarget = undefined;
  computation.slotAnchor = undefined;
  computation.slotStartAnchor = undefined;
  delete computation.ownsScopeOwner;
  delete computation.requiresRenderOwner;
  delete computation.canReleaseTerminalSlotAnchor;

  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    throw new AggregateError(errors, "[Vynn] Multiple dynamic slot cleanups failed.");
  }
}


function getNodeParent(
  node: Node,
  operations: RenderNodeOperations | undefined = getRenderHostOrUndefined()?.nodes,
): Node | null {
  if (operations?.nativeDOM) return operations.parent(node) as Node | null;
  if (operations?.isNode(node)) return operations.parent(node) as Node | null;
  return node.parentNode;
}

function getNodeFirstChild(
  node: Node,
  operations: RenderNodeOperations | undefined = getRenderHostOrUndefined()?.nodes,
): Node | null {
  if (operations?.nativeDOM) return operations.firstChild(node) as Node | null;
  if (operations?.isNode(node)) return operations.firstChild(node) as Node | null;
  return node.firstChild;
}

function getNodeNextSibling(
  node: Node,
  operations: RenderNodeOperations | undefined = getRenderHostOrUndefined()?.nodes,
): Node | null {
  if (operations?.nativeDOM) return operations.nextSibling(node) as Node | null;
  if (operations?.isNode(node)) return operations.nextSibling(node) as Node | null;
  return node.nextSibling;
}

function insertNodeBefore(
  parent: Node, node: Node, before: Node | null,
  operations: RenderNodeOperations | undefined = getRenderHostOrUndefined()?.nodes,
): void {
  if (operations?.nativeDOM) {
    operations.insertBefore(parent, node, before);
    return;
  }
  if (
    operations?.isNode(parent) &&
    operations.isNode(node) &&
    (before === null || operations.isNode(before))
  ) {
    operations.insertBefore(parent, node, before);
    return;
  }
  parent.insertBefore(node, before);
}

function createTextNode(
  value: string,
  operations: RenderNodeOperations | undefined = getRenderHostOrUndefined()?.nodes,
): Text {
  return (operations ? operations.createText(value) : document.createTextNode(value)) as Text;
}

function setTextNode(
  node: Text, value: string,
  operations: RenderNodeOperations | undefined = getRenderHostOrUndefined()?.nodes,
): void {
  if (operations?.nativeDOM) operations.setText(node, value);
  else if (operations?.isNode(node)) operations.setText(node, value);
  else node.data = value;
}

function getNodeText(
  node: Node,
  operations: RenderNodeOperations | undefined = getRenderHostOrUndefined()?.nodes,
): string {
  if (operations?.nativeDOM) return operations.text(node);
  if (operations?.isNode(node)) return operations.text(node);
  return node.textContent ?? "";
}

function getElementName(
  node: Node,
  operations: RenderNodeOperations | undefined = getRenderHostOrUndefined()?.nodes,
): string {
  if (operations?.nativeDOM) return operations.elementName(node);
  if (operations?.isNode(node)) return operations.elementName(node);
  return (node as Element).localName;
}

function getElementNamespace(
  node: Node,
  operations: RenderNodeOperations | undefined = getRenderHostOrUndefined()?.nodes,
): string | null {
  if (operations?.nativeDOM) return operations.namespace(node);
  if (operations?.isNode(node)) return operations.namespace(node);
  return (node as Element).namespaceURI;
}

function isTextNode(
  node: Node,
  operations: RenderNodeOperations | undefined = getRenderHostOrUndefined()?.nodes,
): node is Text {
  if (operations?.nativeDOM) return operations.kind(node) === "text";
  if (operations?.isNode(node)) return operations.kind(node) === "text";
  return node.nodeType === Node.TEXT_NODE;
}

function getSSRTextContent(node: SSR_NODE): string {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) {
    const kind = operations.kind(node);
    if (kind === "text") return operations.text(node);

    if (kind === "element" || kind === "fragment") {
      let value = "";
      let child = operations.firstChild(node);

      while (child) {
        value += getSSRTextContent(child as SSR_NODE);
        child = operations.nextSibling(child);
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
 * Inserts missing nodes around hydrated nodes without moving nodes that are
 * already in their correct parent.
 */
function insertInitialNodes<E extends Element>(
  element: E,
  nodes: Node[],
  before: Node | null,
  operations: RenderNodeOperations | undefined = getRenderHostOrUndefined()?.nodes,
): void {
  let previous: Node | null = null;

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];

    if (getNodeParent(node, operations) === element) {
      previous = node;
      continue;
    }

    let anchor: Node | null = null;

    if (previous && getNodeParent(previous, operations) === element) {
      anchor = getNodeNextSibling(previous, operations);
    } else {
      for (let j = i + 1; j < nodes.length; j++) {
        if (getNodeParent(nodes[j]!, operations) === element) {
          anchor = nodes[j];
          break;
        }
      }

      if (anchor === null && before && getNodeParent(before, operations) === element) {
        anchor = before;
      }
    }

    insertNodeBefore(element, node, anchor, operations);
    previous = node;
  }
}

/**
 * Reconciles a previous flat node range with its next value.
 *
 * This uses Solid-inspired prefix/suffix, append, swap-back, rotation, and
 * index-stamped diff paths. Indexes live in a WeakMap rather than on host nodes,
 * so native DOM and opaque render-host implementations share the same path.
 */
function reconcileNodeArrays(
  element: Element,
  previousNodes: Node[],
  newNodes: Node[],
  slotAnchor: Node | null,
  scopeOwner: Owner,
  operations: RenderNodeOperations | undefined,
): void {
  const nodeCount = newNodes.length;
  let aStart = 0;
  let aEnd = previousNodes.length;
  let bStart = 0;
  let bEnd = nodeCount;
  let stamped = false;

  const live = (node: Node | null | undefined): node is Node =>
    node != null && getNodeParent(node, operations) === element;
  const boundary = live(slotAnchor) ? slotAnchor : null;
  const last = previousNodes[aEnd - 1];
  const after = live(last) ? getNodeNextSibling(last, operations) : boundary;

  const referenceAt = (index: number): Node | null => {
    while (index < nodeCount && !live(newNodes[index])) index++;
    return index < nodeCount ? newNodes[index]! : live(after) ? after : boundary;
  };

  const fallback = (): void => {
    for (let i = 0; i < nodeCount; i++) nodeIndices.set(newNodes[i]!, i);

    let lastLive: Node | undefined;
    for (let i = previousNodes.length - 1; i >= 0; i--) {
      if (live(previousNodes[i])) {
        lastLive = previousNodes[i]!;
        break;
      }
    }

    let reference = boundary ?? (lastLive ? getNodeNextSibling(lastLive, operations) : null);
    for (let i = nodeCount - 1; i >= 0; i--) {
      const next = newNodes[i]!;
      if (live(next) && getNodeNextSibling(next, operations) === reference) {
        reference = next;
      } else {
        insertNodeBefore(element, next, reference, operations);
        reference = next;
      }
    }

    for (const previous of previousNodes) {
      const index = nodeIndices.get(previous);
      if ((index === undefined || newNodes[index] !== previous) && live(previous)) {
        removeRenderedNode(element, previous, scopeOwner);
      }
    }
  };

  // Keep an unchanged prefix only while its DOM adjacency remains intact.
  while (aStart < aEnd && bStart < bEnd) {
    const previous = previousNodes[aStart]!;
    if (previous !== newNodes[bStart]) break;
    const expected = aStart + 1 < aEnd ? previousNodes[aStart + 1]! : after;
    if (!live(previous) || getNodeNextSibling(previous, operations) !== expected) {
      fallback();
      return;
    }
    aStart++;
    bStart++;
  }

  // A suffix is stable only when its right boundary is known. For an
  // unanchored slot followed by another slot, let the general diff handle it.
  let suffixReference: Node | null | undefined = boundary ?? (after === null ? null : undefined);
  while (suffixReference !== undefined && aStart < aEnd && bStart < bEnd) {
    const previous = previousNodes[aEnd - 1]!;
    if (previous !== newNodes[bEnd - 1]) break;
    if (!live(previous) || getNodeNextSibling(previous, operations) !== suffixReference) {
      fallback();
      return;
    }
    aEnd--;
    bEnd--;
    suffixReference = previous;
  }

  if (aStart === aEnd && bStart === bEnd) return;

  const getIndex = (node: Node): number | undefined => {
    if (!stamped) {
      for (let i = bStart; i < bEnd; i++) nodeIndices.set(newNodes[i]!, i);
      stamped = true;
    }
    const index = nodeIndices.get(node);
    return index !== undefined && newNodes[index] === node ? index : undefined;
  };

  while (aStart < aEnd || bStart < bEnd) {
    const current = previousNodes[aStart];

    if (current === newNodes[bStart] && live(current)) {
      aStart++;
      bStart++;
      continue;
    }

    if (suffixReference !== undefined) {
      let nextReference: Node | null =
        aEnd < previousNodes.length ? previousNodes[aEnd]! : suffixReference;
      while (aEnd > aStart && bEnd > bStart) {
        const previous = previousNodes[aEnd - 1]!;
        if (
          previous !== newNodes[bEnd - 1] ||
          !live(previous) ||
          getNodeNextSibling(previous, operations) !== nextReference
        ) break;
        aEnd--;
        bEnd--;
        nextReference = previous;
      }
    }

    if (aEnd === aStart) {
      const reference = referenceAt(bEnd);
      while (bStart < bEnd) {
        insertNodeBefore(element, newNodes[bStart++]!, reference, operations);
      }
    } else if (!live(current)) {
      aStart++;
    } else if (
      bStart < bEnd &&
      newNodes[bStart] === previousNodes[aEnd - 1] &&
      (current === newNodes[bEnd - 1] ||
        (!stamped &&
          current === newNodes[bStart + 1] &&
          previousNodes[aStart + 1] === newNodes[bStart + 2]))
    ) {
      // Reverse / swap-back: move the old tail toward the front in one pass.
      do {
        insertNodeBefore(element, previousNodes[--aEnd]!, current, operations);
        bStart++;
      } while (
        aStart < aEnd - 1 &&
        bStart < bEnd &&
        current === newNodes[bEnd - 1] &&
        newNodes[bStart] === previousNodes[aEnd - 1]
      );
    } else if (
      bStart < bEnd &&
      current === newNodes[bEnd - 1] &&
      previousNodes[aStart + 1] !== newNodes[bEnd - 2] &&
      live(newNodes[bStart]) &&
      live(previousNodes[aEnd - 1])
    ) {
      // Rotate the front node behind the remaining range.
      insertNodeBefore(element, current, referenceAt(bEnd), operations);
      aStart++;
      bEnd--;
    } else {
      const index = getIndex(current);
      if (index === undefined) {
        // A removed range start disposes its whole nested Owner range.
        removeRenderedNode(element, current, scopeOwner);
        aStart++;
      } else if (bStart < index && index < bEnd) {
        let cursor = aStart;
        let sequence = 1;
        while (
          ++cursor < aEnd &&
          cursor < bEnd &&
          previousNodes[cursor] === newNodes[index + sequence]
        ) sequence++;

        if (sequence > index - bStart) {
          while (bStart < index) {
            insertNodeBefore(element, newNodes[bStart++]!, current, operations);
          }
        } else {
          insertNodeBefore(element, newNodes[bStart++]!, current, operations);
          aStart++;
        }
      } else {
        aStart++;
      }
    }
  }
}

/**
 * Shared render callback for dynamic insert slots. Per-slot data is copied
 * onto the computation before its first execution, avoiding a retained
 * callback closure for every compiled child binding.
 */
function renderInsertEffect(computation: InsertRenderComputation): void {
  const element = computation.element!;
  const child = computation.child!;
  const scopeOwner = computation.parent!;
  const requiresRenderOwner = computation.requiresRenderOwner === true;
  let slotAnchor = computation.slotAnchor ?? null;
  const slotStartAnchor = computation.slotStartAnchor ?? null;
  const canReleaseTerminalSlotAnchor = computation.canReleaseTerminalSlotAnchor === true;

  const previousRenderOwner = computation.renderOwner;
  const currentRenderOwner = requiresRenderOwner
    ? createOwner(scopeOwner, { identity: false })
    : undefined;

  const render = () => {
      const operations = getRenderHostOrUndefined()?.nodes;
      const initialHydration = !computation.rendered && isHydrating();

      const childNamespace = getChildDOMNamespace(
        getElementNamespace(element, operations) ?? HTML_NAMESPACE,
        getElementName(element, operations),
      );
      const renderChild = typeof child === "function" ? child : () => child;

      if (getElementName(element, operations) === "title") {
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
            slotStartAnchor && getNodeParent(slotStartAnchor, operations) === element &&
            slotAnchor && getNodeParent(slotAnchor, operations) === element
          ) {
            let current = getNodeNextSibling(slotStartAnchor, operations);
            while (current && current !== slotAnchor) {
              initialTitleNodes.push(current);
              current = getNodeNextSibling(current, operations);
            }
          } else {
            let current = getNodeFirstChild(element, operations);

            while (current) {
              initialTitleNodes.push(current);
              current = getNodeNextSibling(current, operations);
            }
          }
        }

        const textValue = newNodes.map(node => getNodeText(node, operations)).join("");
        const existingText =
          computation.oldText ??
          computation.oldNodes?.find(node => isTextNode(node, operations)) ??
          initialTitleNodes.find(node => isTextNode(node, operations));
        const retained: Node[] = [];

        if (textValue.length > 0) {
          const text = existingText ?? createTextNode(textValue, operations);
          setTextNode(text, textValue, operations);

          if (getNodeParent(text, operations) !== element) {
            insertNodeBefore(
              element,
              text,
              slotAnchor && getNodeParent(slotAnchor, operations) === element ? slotAnchor : null,
              operations,
            );
          }

          retained.push(text);
        }

        const retainedSet = new Set(retained);
        for (const node of [...(computation.oldNodes ?? []), ...initialTitleNodes]) {
          if (!retainedSet.has(node) && getNodeParent(node, operations) === element) {
            removeRenderedNode(element, node, scopeOwner);
          }
        }

        computation.oldText = retained[0] && isTextNode(retained[0], operations) ? retained[0] : undefined;
        computation.oldNodes = retained;
        computation.rendered = true;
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
        let text = computation.oldText;

        if (!text) {
          if (resolved.claimText) {
            const hydrating = isHydrationClaimActive();
            const claimed = claimHydrationText();

            if (claimed && (!hydrating || synchronizeHydrationText(claimed, resolved.textValue))) {
              text = claimed;
            }
          }

          text ??= createTextNode(resolved.textValue, operations);
        }

        setTextNode(text, resolved.textValue, operations);
        if (
          currentRenderOwner &&
          !slotAnchor &&
          !hasRegisteredOwnerNodeInScope(text, currentRenderOwner) &&
          !hasRegisteredOwnerNodeOutsideScope(text, previousRenderOwner)
        ) {
          registerOwnerNode(text, currentRenderOwner);
        }

        // Retire a previous non-scalar child before switching to this Text node.
        for (const node of computation.oldNodes ?? []) {
          if (node !== text && getNodeParent(node, operations) === element) {
            removeRenderedNode(element, node, scopeOwner);
          }
        }
        computation.oldNodes = undefined;

        if (getNodeParent(text, operations) !== element) {
          const reference = slotAnchor && getNodeParent(slotAnchor, operations) === element ? slotAnchor : null;
          insertNodeBefore(element, text, reference, operations);
        }

        computation.oldText = text;
        computation.rendered = true;
        if (
          canReleaseTerminalSlotAnchor &&
          slotAnchor &&
          getNodeParent(slotAnchor, operations) === element &&
          getNodeNextSibling(slotAnchor, operations) === null
        ) {
          const terminalAnchor = slotAnchor;
          slotAnchor = null;
          computation.slotAnchor = null;
          unregisterNodeCleanup(terminalAnchor, computation);
          registerNodeCleanup(element, computation);
          removeRenderedNode(element, terminalAnchor, scopeOwner);
        }
        return;
      }

      const newNodes = resolved.nodes;
      const previousNodes = computation.oldNodes ?? (computation.oldText ? [computation.oldText] : []);

      if (previousNodes.length === 0) {
        if (initialHydration) {
          insertInitialNodes(element, newNodes, slotAnchor, operations);
        } else {
          // Preserve the original CSR insertion behavior. In CSR, nested
          // render effects may already have inserted nodes that need positioning.
          const reference = slotAnchor && getNodeParent(slotAnchor, operations) === element ? slotAnchor : null;
          for (const node of newNodes) {
            insertNodeBefore(element, node, reference, operations);
          }
        }
      } else {
        reconcileNodeArrays(
          element,
          previousNodes,
          newNodes,
          slotAnchor,
          scopeOwner,
          operations,
        );
      }

      computation.oldNodes = newNodes;
      computation.oldText = undefined;
      computation.rendered = true;
      if (
        canReleaseTerminalSlotAnchor &&
        slotAnchor &&
        getNodeParent(slotAnchor, operations) === element &&
        getNodeNextSibling(slotAnchor, operations) === null
      ) {
        const terminalAnchor = slotAnchor;
        slotAnchor = null;
        computation.slotAnchor = null;
        unregisterNodeCleanup(terminalAnchor, computation);
        registerNodeCleanup(element, computation);
        removeRenderedNode(element, terminalAnchor, scopeOwner);
      }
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

  computation.renderOwner = currentRenderOwner;
  if (previousRenderOwner) disposeOwner(previousRenderOwner);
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
  returnStop?: boolean,
): Node;
export function $insert<E extends Element>(
  element: E,
  child: (() => JSX.Element) | JSX.Element,
  before?: Node | null,
  requiresRenderOwner?: boolean,
  returnStop?: boolean,
): void | (() => void);
export function $insert<E extends Element>(
  element: E,
  child: (() => JSX.Element) | JSX.Element,
  before: Node | string | null = null,
  requiresRenderOwner = true,
  returnStop = true,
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
  // A trailing dynamic slot has no following sibling to protect. Its marker
  // can be removed after the first successful render, using the parent end as
  // the implicit right boundary instead. Keep internal markers for adjacent
  // slots and all <title> markers.
  const canReleaseTerminalSlotAnchor =
    typeof before === "string" && getElementName(element) !== "title";
  // Primitive text bindings use a single retained Text reference. The
  // generic Node[] path is created only when a child actually renders a
  // fragment, element, or component.
  const parentOwner = getOwner();
  const ownsScopeOwner = !parentOwner;
  const scopeOwner = parentOwner ?? createOwner(undefined, { identity: false });

  const renderEffect = runWithOwner(scopeOwner, () =>
    $renderEffectHandle(renderInsertEffect, {
      element,
      child,
      ...(requiresRenderOwner ? { requiresRenderOwner: true as const } : {}),
      ...(slotAnchor ? { slotAnchor } : {}),
      ...(slotStartAnchor ? { slotStartAnchor } : {}),
      ...(canReleaseTerminalSlotAnchor ? { canReleaseTerminalSlotAnchor: true as const } : {}),
    }),
  ) as InsertRenderComputation;

  renderEffect.element = element;
  if (ownsScopeOwner) renderEffect.ownsScopeOwner = true;

  setOwnerFinalizer(renderEffect, finalizeInsertRenderEffect);
  registerNodeCleanup(renderEffect.slotAnchor ?? element, renderEffect);

  return typeof before === "string"
    ? providedSlotAnchor!
    : returnStop
      ? () => renderEffect.dispose()
      : undefined;
}
