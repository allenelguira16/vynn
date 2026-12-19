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
  unregisterOwnerNodeAssociation,
} from "./$cmpnt.util";
import { removeRenderedNode } from "./$nodes";
import { hasRawHTMLContent } from "./$attr";
import { HTML_NAMESPACE, getChildDOMNamespace, withDOMNamespace } from "./namespace";
import { getRenderHostOrUndefined } from "../host";
import {
  createSSRText,
  resolveNode,
  resolveSSRChild,
  SSR_ELEMENT,
  SSR_TEXT,
  type SSR_NODE,
} from "./resolve-node";

function getNodeParent(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.nativeDOM) return operations.parent(node) as Node | null;
  if (operations?.isNode(node)) return operations.parent(node) as Node | null;
  return node.parentNode;
}

function getNodeFirstChild(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.nativeDOM) return operations.firstChild(node) as Node | null;
  if (operations?.isNode(node)) return operations.firstChild(node) as Node | null;
  return node.firstChild;
}

function getNodeNextSibling(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.nativeDOM) return operations.nextSibling(node) as Node | null;
  if (operations?.isNode(node)) return operations.nextSibling(node) as Node | null;
  return node.nextSibling;
}

function insertNodeBefore(parent: Node, node: Node, before: Node | null): void {
  const operations = getRenderHostOrUndefined()?.nodes;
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

function createTextNode(value: string): Text {
  const operations = getRenderHostOrUndefined()?.nodes;
  return (operations ? operations.createText(value) : document.createTextNode(value)) as Text;
}

function createCommentNode(value: string): Comment {
  const operations = getRenderHostOrUndefined()?.nodes;
  return (operations ? operations.createComment(value) : document.createComment(value)) as Comment;
}

const SLOT_OUTPUT_NODES = Symbol("vynn.slot.output-nodes");
const SLOT_RENDER_OWNER = Symbol("vynn.slot.render-owner");

type SlotRenderComputation = ReturnType<typeof $renderEffectHandle> & {
  [SLOT_OUTPUT_NODES]?: Node | Node[];
  [SLOT_RENDER_OWNER]?: Owner;
};

function registerSlotOutputNodes(owner: SlotRenderComputation, nodes: Node | Node[]): void {
  owner[SLOT_OUTPUT_NODES] = nodes;
  if (Array.isArray(nodes)) {
    for (const node of nodes) registerOwnerNode(node, owner, false);
  } else {
    registerOwnerNode(nodes, owner, false);
  }
}

function unregisterSlotOutputNodes(owner: SlotRenderComputation): void {
  const nodes = owner[SLOT_OUTPUT_NODES];
  if (!nodes) return;

  if (Array.isArray(nodes)) {
    for (const node of nodes) unregisterOwnerNodeAssociation(node, owner);
  } else {
    unregisterOwnerNodeAssociation(nodes, owner);
  }

  delete owner[SLOT_OUTPUT_NODES];
}

function disposeSlotRenderComputation(owner: ReturnType<typeof $renderEffectHandle>): void {
  const computation = owner as SlotRenderComputation;
  const nodes = computation[SLOT_OUTPUT_NODES];
  const renderOwner = computation[SLOT_RENDER_OWNER];

  unregisterSlotOutputNodes(computation);
  delete computation[SLOT_RENDER_OWNER];

  const errors: unknown[] = [];
  if (renderOwner) {
    try {
      disposeOwner(renderOwner);
    } catch (error) {
      errors.push(error);
    }
  }

  if (nodes) {
    const outputNodes = Array.isArray(nodes) ? nodes : [nodes];
    for (const node of outputNodes) {
      const parent = getNodeParent(node);
      if (!parent) continue;
      try {
        removeRenderedNode(parent, node, owner.parent ?? undefined);
      } catch (error) {
        errors.push(error);
      }
    }
  }

  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    throw new AggregateError(errors, "[Vynn] Multiple dynamic slot finalizers failed.");
  }
}

function setTextNode(node: Text, value: string): void {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.nativeDOM) operations.setText(node, value);
  else if (operations?.isNode(node)) operations.setText(node, value);
  else node.data = value;
}

function getNodeText(node: Node): string {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.nativeDOM) return operations.text(node);
  if (operations?.isNode(node)) return operations.text(node);
  return node.textContent ?? "";
}

function getElementName(node: Node): string {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.nativeDOM) return operations.elementName(node);
  if (operations?.isNode(node)) return operations.elementName(node);
  return (node as Element).localName;
}

function getElementNamespace(node: Node): string | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.nativeDOM) return operations.namespace(node);
  if (operations?.isNode(node)) return operations.namespace(node);
  return (node as Element).namespaceURI;
}

function isTextNode(node: Node): node is Text {
  const operations = getRenderHostOrUndefined()?.nodes;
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
): void {
  let previous: Node | null = null;

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];

    if (getNodeParent(node) === element) {
      previous = node;
      continue;
    }

    let anchor: Node | null = null;

    if (previous && getNodeParent(previous) === element) {
      anchor = getNodeNextSibling(previous);
    } else {
      for (let j = i + 1; j < nodes.length; j++) {
        if (getNodeParent(nodes[j]!) === element) {
          anchor = nodes[j];
          break;
        }
      }

      if (anchor === null && before && getNodeParent(before) === element) {
        anchor = before;
      }
    }

    insertNodeBefore(element, node, anchor);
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
  let slotAnchor = providedSlotAnchor;
  // A trailing dynamic slot has no following sibling to protect. Its marker
  // can be removed after the first successful render, using the parent end as
  // the implicit right boundary instead. Keep internal markers for adjacent
  // slots and all <title> markers.
  const canReleaseTerminalSlotAnchor =
    typeof before === "string" && getElementName(element) !== "title";
  // Primitive text bindings use a single retained Text reference. The
  // generic Node[] path is created only when a child actually renders a
  // fragment, element, or component.
  let oldNodes: Node[] | undefined;
  let oldText: Text | undefined;
  let rendered = false;

  const parentOwner = getOwner();
  const ownsScopeOwner = !parentOwner;
  const scopeOwner = parentOwner ?? createOwner(undefined, { identity: false });
  const useDirectNodeOwner =
    !!parentOwner &&
    typeof before === "string" &&
    !requiresRenderOwner &&
    getElementName(element) !== "title" &&
    getRenderHostOrUndefined()?.nodes.nativeDOM === true;

  let renderOwner: Owner | undefined;
  let renderEffect: ReturnType<typeof $renderEffectHandle> | undefined;

  renderEffect = runWithOwner(scopeOwner, () =>
    $renderEffectHandle(() => {
      if (useDirectNodeOwner && renderEffect) {
        unregisterSlotOutputNodes(renderEffect as SlotRenderComputation);
      }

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

            if (initialHydration) {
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

            if (!text) {
              if (resolved.claimText) {
                const hydrating = isHydrationClaimActive();
                const claimed = claimHydrationText();

                if (claimed && (!hydrating || synchronizeHydrationText(claimed, resolved.textValue))) {
                  text = claimed;
                }
              }

              text ??= createTextNode(resolved.textValue);
            }

            setTextNode(text, resolved.textValue);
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
            if (
              canReleaseTerminalSlotAnchor &&
              slotAnchor &&
              getNodeParent(slotAnchor) === element &&
              getNodeNextSibling(slotAnchor) === null
            ) {
              const terminalAnchor = slotAnchor;
              slotAnchor = null;
              removeRenderedNode(element, terminalAnchor, scopeOwner);
            }
            return;
          }

          const newNodes = resolved.nodes;
          if (
            useDirectNodeOwner &&
            newNodes.length === 0 &&
            (!slotAnchor || getNodeParent(slotAnchor) !== element)
          ) {
            // Keep an owner anchor for an empty terminal slot so later raw-HTML
            // replacement can still discover and dispose its render effect.
            slotAnchor = createCommentNode("");
            insertNodeBefore(element, slotAnchor, null);
          }

          const previousNodes = oldNodes ?? (oldText ? [oldText] : []);

          if (previousNodes.length === 0) {
            if (initialHydration) {
              insertInitialNodes(element, newNodes, slotAnchor);
            } else {
              // Preserve the original CSR insertion behavior. In CSR, nested
              // render effects may already have inserted nodes that need positioning.
              const reference = slotAnchor && getNodeParent(slotAnchor) === element ? slotAnchor : null;
              for (const node of newNodes) {
                insertNodeBefore(element, node, reference);
              }
            }
          } else {
            // Preserve the slot's original right boundary. For an unanchored
            // slot this is the sibling immediately after its previous output,
            // which keeps adjacent dynamic slots in their original order.
            let lastPreviousNode: Node | undefined;
            for (let i = previousNodes.length - 1; i >= 0; i--) {
              const candidate = previousNodes[i]!;
              if (getNodeParent(candidate) === element) {
                lastPreviousNode = candidate;
                break;
              }
            }
            let reference =
              slotAnchor && getNodeParent(slotAnchor) === element
                ? slotAnchor
                : lastPreviousNode
                  ? getNodeNextSibling(lastPreviousNode)
                  : null;

            // Reconcile from right to left. insertBefore moves an existing node
            // without replacing or destroying it, so permutations keep every
            // reused node and its lifecycle scope intact.
            for (let i = newNodes.length - 1; i >= 0; i--) {
              const nextNode = newNodes[i]!;

              if (
                getNodeParent(nextNode) === element &&
                getNodeNextSibling(nextNode) === reference
              ) {
                reference = nextNode;
                continue;
              }

              insertNodeBefore(element, nextNode, reference);
              reference = nextNode;
            }

            const nextSet = new Set(newNodes);

            // Remove nodes and complete nested ranges that no longer exist.
            for (const previousNode of previousNodes) {
              if (
                !nextSet.has(previousNode) &&
                getNodeParent(previousNode) === element
              ) {
                removeRenderedNode(element, previousNode, scopeOwner);
              }
            }
          }

          oldNodes = newNodes;
          oldText = undefined;
          rendered = true;
          if (
            canReleaseTerminalSlotAnchor &&
            newNodes.length > 0 &&
            slotAnchor &&
            getNodeParent(slotAnchor) === element &&
            getNodeNextSibling(slotAnchor) === null
          ) {
            const terminalAnchor = slotAnchor;
            slotAnchor = null;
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
        if (useDirectNodeOwner && renderEffect) {
          const previousOutput = oldText ??
            (oldNodes && oldNodes.length > 0 ? oldNodes : slotAnchor ?? providedSlotAnchor!);
          registerSlotOutputNodes(renderEffect as SlotRenderComputation, previousOutput);
        }
        throw error;
      }

      renderOwner = currentRenderOwner;
      if (previousRenderOwner) disposeOwner(previousRenderOwner);
      if (useDirectNodeOwner && renderEffect) {
        const output = oldText ??
          (oldNodes && oldNodes.length > 0 ? oldNodes : slotAnchor ?? providedSlotAnchor!);
        const computation = renderEffect as SlotRenderComputation;
        if (renderOwner) computation[SLOT_RENDER_OWNER] = renderOwner;
        else delete computation[SLOT_RENDER_OWNER];
        registerSlotOutputNodes(computation, output);
      }
    }),
  );

  if (useDirectNodeOwner) {
    const computation = renderEffect as SlotRenderComputation;
    computation.disposeCallback = disposeSlotRenderComputation;
    if (renderOwner) computation[SLOT_RENDER_OWNER] = renderOwner;
    const output = oldText ??
      (oldNodes && oldNodes.length > 0 ? oldNodes : slotAnchor ?? providedSlotAnchor!);
    registerSlotOutputNodes(computation, output);
    return providedSlotAnchor!;
  }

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
      renderEffect.dispose();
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

  return typeof before === "string" ? providedSlotAnchor! : cleanup;
}
