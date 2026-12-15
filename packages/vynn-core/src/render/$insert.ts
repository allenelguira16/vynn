import type { JSX } from "../jsx-runtime";

import {
  claimHydrationText,
  isHydrationClaimActive,
  isHydrating,
  synchronizeHydrationText,
} from "../client/hydration-runtime";
import { $claimTemplateAnchor, $claimTemplateText } from "./$template";
import {
  getRenderSlotMetadata,
  readRenderSlotAccessor,
  resolveRenderSlotValue,
} from "./render-slot";
import { withTitleText } from "./title-text-context";

import { $renderEffect } from "../reactivity/effect";
import { createStateValue, type State } from "../reactivity/state";
import { NotReadyError } from "../reactivity/async/not-ready-error";
import {
  createOwner,
  disposeOwner,
  getOwner,
  addOwnerCleanup,
  runWithOwner,
  type Owner,
} from "../life-cycle/owner";
import { reconcileRenderedNodes, removeRenderedNode } from "./node-range";
import { hasRawHTMLContent } from "./$attr";
import { registerNodeCleanup, unregisterNodeCleanup } from "./$cmpnt.util";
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

/** Static arrays can be resolved directly without a nested render computation. */
function hasDeferredChildren(value: unknown): boolean {
  if (typeof value === "function") return true;
  if (!Array.isArray(value)) return false;

  for (const child of value) {
    if (hasDeferredChildren(child)) return true;
  }

  return false;
}

function isPrimitiveChild(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    value === false ||
    typeof value === "string" ||
    typeof value === "number"
  );
}

/**
 * A render generation is disposed by its slot cleanup, not by the parent's
 * child traversal. Keep its parent pointer for context inheritance while
 * removing it from the parent's structural child list.
 */
function createDetachedRenderOwner(parent: Owner | null): Owner {
  const owner = createOwner(parent, { identity: false });
  const children = parent?.children;

  if (children) {
    const index = children.lastIndexOf(owner);
    if (index !== -1) children.splice(index, 1);

    // Detached render generations are disposed by their slot cleanup rather
    // than the parent's child traversal. If this was the last structural
    // child, restore the accurate homogeneous-graph marker so sibling
    // computations can use the batch disposal path.
    if (!children.some((child) => !child.disposeGraph)) {
      parent!.hasLifecycleChildren = false;
    }
  }

  return owner;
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
    const nodes = resolveSSRChild(() =>
      withDOMNamespace(childNamespace, () => readRenderSlotAccessor(renderChild)),
    );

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
  const childNamespace = getChildDOMNamespace(element.namespaceURI, element.localName);

  // Compiler-emitted literal children never change. Insert their Text node
  // directly instead of allocating a render effect, Owner cleanup, and node
  // cleanup registration for content that has no reactive dependencies.
  if (
    before === null &&
    requiresRenderOwner === false &&
    element.localName !== "title" &&
    typeof child !== "function" &&
    isPrimitiveChild(child)
  ) {
    const isTextValue = typeof child === "string" || typeof child === "number";
    const textValue = isTextValue ? String(child) : "";

    // Title content is RCDATA and its empty values produce no text node.
    if (element.localName !== "title" || textValue.length > 0) {
      let text: Text | undefined;

      if (isTextValue) {
        const hydrating = isHydrationClaimActive();
        const claimed = claimHydrationText();
        if (claimed && (!hydrating || synchronizeHydrationText(claimed, textValue))) {
          text = claimed;
        }
      }

      text ??= document.createTextNode(textValue);
      if (text.parentNode !== element) {
        element.insertBefore(text, slotAnchor?.parentNode === element ? slotAnchor : null);
      }
    }

    return typeof before === "string" ? slotAnchor! : undefined;
  }

  const renderChild = typeof child === "function" ? child : () => child;
  const slotMetadata = typeof child === "function" ? getRenderSlotMetadata(child) : undefined;

  // Primitive text bindings use a single retained Text reference. The
  // generic Node[] path is created only when a child actually renders a
  // fragment, element, or component.
  let oldNodes: Node[] | undefined;
  let oldText: Text | undefined;
  let rendered = false;

  const owner = slotMetadata?.owner ?? getOwner();

  const updateValue = (
    value: JSX.Element,
    renderOwner: Owner,
    skipRemovedOwnerDisposal = false,
  ) => {    const initialHydration = !rendered && isHydrating();
    if (element.localName === "title") {
      const newNodes = withDOMNamespace(childNamespace, () =>
        withTitleText(() =>
          resolveNode(() => resolveRenderSlotValue(value) as JSX.Element, false),
        ),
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
          removeRenderedNode(element, node, renderOwner, !skipRemovedOwnerDisposal);
        }
      }

      oldText = retained[0] instanceof Text ? retained[0] : undefined;
      oldNodes = retained;
      rendered = true;
      return;
    }

    const resolved = withDOMNamespace(childNamespace, () => {
      const normalizedValue = resolveRenderSlotValue(value);

      // Match resolveElement's primitive semantics, but avoid creating a
      // temporary Text node and singleton Node[] for the common text case.
      if (
        normalizedValue === null ||
        normalizedValue === undefined ||
        normalizedValue === false ||
        typeof normalizedValue === "string" ||
        typeof normalizedValue === "number"
      ) {
        return {
          kind: "text" as const,
          textValue:
            typeof normalizedValue === "string" || typeof normalizedValue === "number"
              ? String(normalizedValue)
              : "",
          claimText:
            typeof normalizedValue === "string" || typeof normalizedValue === "number",
        };
      }

      return {
        kind: "nodes" as const,
        nodes: resolveNode(() => normalizedValue as JSX.Element),
      };
    });

    if (resolved.kind === "text") {
      const previousLast = oldNodes?.[oldNodes.length - 1];
      const inferredReference =
        previousLast?.parentNode === element ? previousLast.nextSibling : null;
      let text =
        oldText ??
        oldNodes?.find((node): node is Text => node.nodeType === Node.TEXT_NODE);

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
        if (node !== text && node.parentNode === element) {
          removeRenderedNode(element, node, renderOwner, !skipRemovedOwnerDisposal);
        }
      }
      oldNodes = undefined;

      if (text.parentNode !== element) {
        const reference =
          slotAnchor?.parentNode === element
            ? slotAnchor
            : inferredReference?.parentNode === element
              ? inferredReference
              : null;
        element.insertBefore(text, reference);
      }

      oldText = text;
      rendered = true;
      return;
    }

    const newNodes = resolved.nodes;
    const previousNodes = oldNodes ?? (oldText ? [oldText] : []);
    const previousLast = previousNodes[previousNodes.length - 1];
    const inferredReference =
      previousLast?.parentNode === element ? previousLast.nextSibling : null;
    const reference =
      slotAnchor?.parentNode === element
        ? slotAnchor
        : inferredReference?.parentNode === element
          ? inferredReference
          : null;

    if (previousNodes.length === 0 && initialHydration) {
      insertInitialNodes(element, newNodes, reference);
    } else {
      reconcileRenderedNodes(
        element,
        previousNodes,
        newNodes,
        reference,
        renderOwner,
        !skipRemovedOwnerDisposal,
      );
    }

    oldNodes = newNodes;
    oldText = undefined;
    rendered = true;
 
  };

  let branchOwner: Owner | undefined;
  let pendingOwner: Owner | undefined;
  let previousSource: JSX.Element;
  let hasPreviousSource = false;

  const render = (): void => {
    // Compiler-marked parent-owned slots commonly produce scalar text. The
    // render effect already executes in its parent Owner, so evaluate directly
    // without re-entering that same Owner. Non-primitive output is reused by
    // the ordinary path below.
    let directSource: JSX.Element | undefined;
    let hasDirectSource = false;

    if (
      owner &&
      requiresRenderOwner === false &&
      element.localName !== "title" &&
      !slotMetadata &&
      !branchOwner &&
      !pendingOwner &&
      (!hasPreviousSource || isPrimitiveChild(previousSource))
    ) {
      directSource = renderChild();
      hasDirectSource = true;

      if (isPrimitiveChild(directSource)) {
        const isTextValue =
          typeof directSource === "string" || typeof directSource === "number";
        const textValue = isTextValue ? String(directSource) : "";
        let text = oldText;

        if (!text && isTextValue) {
          const hydrating = isHydrationClaimActive();
          const claimed = claimHydrationText();
          if (claimed && (!hydrating || synchronizeHydrationText(claimed, textValue))) {
            text = claimed;
          }
        }

        text ??= document.createTextNode(textValue);
        if (text.data !== textValue) text.data = textValue;
        if (text.parentNode !== element) {
          const reference = slotAnchor?.parentNode === element ? slotAnchor : null;
          element.insertBefore(text, reference);
        }

        oldText = text;
        rendered = true;
        previousSource = directSource;
        hasPreviousSource = true;
        return;
      }
    }

    // The outer computation tracks the authored child expression. If that
    // expression returns another accessor, a nested computation consumes it
    // without rerunning the child factory when the nested value changes.
    // Primitive-to-primitive updates reuse their existing slot Owner. This
    // avoids allocating and unlinking an Owner for every signal-driven text
    // change, while structural branch changes still get an isolated Owner.
    const reuseBranchOwner =
      hasPreviousSource &&
      branchOwner &&
      !branchOwner.disposed &&
      (isPrimitiveChild(previousSource) || !requiresRenderOwner);

    let nextOwner: Owner;
    let ownsNextOwner: boolean;

    if (pendingOwner && !pendingOwner.disposed) {
      nextOwner = pendingOwner;
      ownsNextOwner = true;
    } else if (reuseBranchOwner) {
      nextOwner = branchOwner!;
      ownsNextOwner = true;
    } else if (requiresRenderOwner || !owner) {
      nextOwner = createDetachedRenderOwner(owner ?? null);
      ownsNextOwner = true;
    } else {
      // Scalar bindings need a render effect, but not another lifecycle
      // Owner for every text slot. The parent already owns this computation.
      nextOwner = owner;
      ownsNextOwner = false;
    }

    let source: JSX.Element;

    try {
      source = hasDirectSource
        ? directSource!
        : slotMetadata?.owner
          ? runWithOwner(slotMetadata.owner, renderChild)
          : nextOwner === owner
            ? renderChild()
            : runWithOwner(nextOwner, renderChild);
    } catch (error) {
      if (error instanceof NotReadyError) {
        // Pending async reads may have registered callbacks against this
        // Owner. Retain it only when this slot created an isolated Owner.
        if (ownsNextOwner) pendingOwner = nextOwner;
      } else {
        if (pendingOwner === nextOwner) pendingOwner = undefined;
        if (ownsNextOwner) disposeOwner(nextOwner);
      }
      throw error;
    }

    if (hasPreviousSource && Object.is(previousSource, source)) {
      if (ownsNextOwner && nextOwner !== branchOwner && nextOwner !== pendingOwner) {
        disposeOwner(nextOwner);
      }
      if (pendingOwner === nextOwner) pendingOwner = undefined;
      return;
    }

    // Accessor-valued props can hide deferred JSX from the static heuristic.
    // Allocate a branch Owner only when the returned value actually needs one.
    if (
      !ownsNextOwner &&
      (typeof source === "function" || (Array.isArray(source) && hasDeferredChildren(source)))
    ) {
      nextOwner = createDetachedRenderOwner(owner ?? null);
      ownsNextOwner = true;
    }

    const sourceOwner = slotMetadata?.owner ?? nextOwner;
    const skipRemovedOwnerDisposal =
      slotMetadata?.disposesRemovedOwners === true ||
      (typeof source === "function" &&
        getRenderSlotMetadata(source)?.disposesRemovedOwners === true);

    try {
      if (
        typeof source === "function" ||
        (Array.isArray(source) && hasDeferredChildren(source))
      ) {
        // Keep the authored child factory separate from resolving its output.
        // A component commonly returns an array containing deferred children.
        // If one of those children suspends, retry only this nested effect;
        // rerunning the factory would recreate the component tree and all of
        // its descendant Owners on every pending read.
        const nestedOwner = typeof source === "function"
          ? getRenderSlotMetadata(source)?.owner ?? sourceOwner
          : sourceOwner;

        runWithOwner(nextOwner, () =>
          $renderEffect(() => {
            runWithOwner(nestedOwner, () => {
              const nestedValue = typeof source === "function"
                ? readRenderSlotAccessor(source as () => JSX.Element)
                : source;
              updateValue(
                resolveRenderSlotValue(nestedValue) as JSX.Element,
                nextOwner,
                skipRemovedOwnerDisposal,
              );
            });
          }),
        );
      } else if (owner && sourceOwner === owner) {
        // The outer render effect is already running in this Owner context.
        updateValue(source, nextOwner, skipRemovedOwnerDisposal);
      } else {
        runWithOwner(sourceOwner, () =>
          updateValue(source, nextOwner, skipRemovedOwnerDisposal),
        );
      }
    } catch (error) {
      if (error instanceof NotReadyError) {
        if (ownsNextOwner) pendingOwner = nextOwner;
      } else {
        if (pendingOwner === nextOwner) pendingOwner = undefined;
        if (ownsNextOwner) disposeOwner(nextOwner);
      }
      throw error;
    }

    const previousOwner = branchOwner;
    branchOwner = ownsNextOwner ? nextOwner : undefined;
    if (pendingOwner === nextOwner) pendingOwner = undefined;
    previousSource = source;
    hasPreviousSource = true;

    if (previousOwner && previousOwner !== branchOwner) disposeOwner(previousOwner);
  };

  const dispose = owner && getOwner() !== owner
    ? runWithOwner(owner, () => $renderEffect(render))
    : $renderEffect(render);

  let disposed = false;
  const cleanupTarget = slotAnchor ?? element;

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    unregisterNodeCleanup(cleanupTarget, cleanup);

    if (owner?.cleanups) {
      const index = owner.cleanups.indexOf(cleanup);
      if (index !== -1) owner.cleanups.splice(index, 1);
    }

    try {
      // The slot render effect is attached directly to this Owner and has
      // already been disposed during the child pass before Owner cleanups run.
      // Its stop handle would only re-enter disposeOwnerInternal for an
      // already-disposed computation.
      if (owner?.disposing !== true) dispose();
    } finally {
      if (branchOwner && !branchOwner.disposed) {
        disposeOwner(branchOwner);
        branchOwner = undefined;
      }
      if (pendingOwner && !pendingOwner.disposed) {
        disposeOwner(pendingOwner);
        pendingOwner = undefined;
      }

      // Ancestor disposal already walked and disposed this slot's complete
      // Owner subtree before running cleanups. Its host DOM node is removed by
      // the parent reconciler (or root unmount), so deleting every descendant
      // node here would duplicate DOM work and repeat lifecycle discovery.
      // Keep the ordinary removal path for local slot disposal and updates.
      if (owner?.disposing !== true) {
        for (const node of oldNodes ?? []) {
          removeRenderedNode(element, node, owner ?? undefined);
        }

        if (oldText) {
          removeRenderedNode(element, oldText, owner ?? undefined);
        }
      }

      oldNodes = undefined;
      oldText = undefined;
    }
  };

  if (owner) {
    addOwnerCleanup(owner, cleanup, false);
  }
  registerNodeCleanup(cleanupTarget, cleanup);

  return typeof before === "string" ? slotAnchor! : cleanup;
}


export type InsertBatchSlot = readonly [
  element: Element,
  slotId: string,
  read: () => JSX.Element,
];

type InsertBatchEntry = {
  element: Element;
  anchor: Node;
  read: () => JSX.Element;
  active: boolean;
  text?: Text;
  fallbackState?: State<JSX.Element>;
  cleanup: () => void;
};

/**
 * Renders adjacent compiler-proven scalar child slots with one shared
 * computation. Complex values fall back to ordinary $insert for that slot.
 * SSR and hydration deliberately keep the sequential insertion path.
 */
type FlatInsertBatchSlots = readonly unknown[];

export function $insertBatch(slots: readonly InsertBatchSlot[]): Node[];
export function $insertBatch(
  slots: readonly InsertBatchSlot[],
  ownerManaged: false,
): Node[];
export function $insertBatch(
  slots: FlatInsertBatchSlots,
  ownerManaged: true,
): void;
export function $insertBatch(
  slots: readonly InsertBatchSlot[] | FlatInsertBatchSlots,
  ownerManaged = false,
): Node[] | void {
  // Compiler-generated batches use flat four-field records:
  // [element, slotId, getter, fallbackState]. Hand-authored/internal callers
  // using the original tuple shape remain supported.
  const flat = slots.length > 0 && !Array.isArray(slots[0]);
  if (flat && slots.length % 4 !== 0) {
    throw new Error("[vynn]: A flat scalar batch must contain four fields per slot.");
  }
  const slotCount = flat ? slots.length / 4 : slots.length;

  const insertIndividually = (): Node[] => {
    if (!flat) {
      return (slots as readonly InsertBatchSlot[]).map(([element, slotId, read]) =>
        $insert(element, read, slotId, false) as Node,
      );
    }

    const nodes: Node[] = [];
    for (let offset = 0; offset < slots.length; offset += 4) {
      const element = slots[offset] as Element;
      const slotId = slots[offset + 1] as string;
      const read = slots[offset + 2] as () => JSX.Element;
      nodes.push($insert(element, read, slotId, false) as Node);
    }
    return nodes;
  };

  const owner = getOwner();
  if (
    slotCount < 2 ||
    !owner ||
    import.meta.env.SSR ||
    isHydrating() ||
    isHydrationClaimActive()
  ) {
    return insertIndividually();
  }

  if (flat) {
    for (let offset = 0; offset < slots.length; offset += 4) {
      if (hasRawHTMLContent(slots[offset] as Element)) {
        throw new Error("[vynn]: An element cannot have both the `html` prop and children.");
      }
    }
  } else {
    for (const [element] of slots as readonly InsertBatchSlot[]) {
      if (hasRawHTMLContent(element)) {
        throw new Error("[vynn]: An element cannot have both the `html` prop and children.");
      }
    }
  }

  if (ownerManaged && flat) {
    const mutableSlots = slots as unknown[];

    // The descriptor array owns all per-slot runtime state. Replace the slot
    // ID with its retained Text anchor and the false placeholder with a
    // fallback State only when that slot first renders structural content.
    for (let offset = 0; offset < mutableSlots.length; offset += 4) {
      const element = mutableSlots[offset] as Element;
      const slotId = mutableSlots[offset + 1] as string;
      mutableSlots[offset + 1] = $claimTemplateText(element, slotId);
    }

    let disposed = false;
    let disposeEffect: (() => void) | undefined;

    const cleanup = (): void => {
      if (disposed) return;
      disposed = true;

      if (owner.cleanups) {
        const index = owner.cleanups.indexOf(cleanup);
        if (index !== -1) owner.cleanups.splice(index, 1);
      }

      if (owner.disposing !== true) disposeEffect?.();
    };

    addOwnerCleanup(owner, cleanup, false);

    const renderOwned = (): void => {
      if (disposed) return;

      for (let offset = 0; offset < mutableSlots.length; offset += 4) {
        const element = mutableSlots[offset] as Element;
        const anchor = mutableSlots[offset + 1] as Text;
        const read = mutableSlots[offset + 2] as () => JSX.Element;
        let value: JSX.Element;

        try {
          value = read();
        } catch (error) {
          if (error instanceof NotReadyError) continue;
          throw error;
        }

        const current = mutableSlots[offset + 3] as State<JSX.Element> | false;
        if (current) {
          current.value = value;
          continue;
        }

        if (!isPrimitiveChild(value)) {
          if (anchor.data !== "") anchor.data = "";

          const state = createStateValue(value);
          mutableSlots[offset + 3] = state;
          $insert(element, () => state.value, anchor, false);
          continue;
        }

        const textValue =
          typeof value === "string" || typeof value === "number"
            ? String(value)
            : "";
        if (anchor.data !== textValue) anchor.data = textValue;
      }
    };

    try {
      disposeEffect = $renderEffect(renderOwned);
    } catch (error) {
      cleanup();
      throw error;
    }

    return;
  }

  if (ownerManaged) {
    // A retained Text node doubles as the scalar value and the insertion anchor
    // for structural fallback. This removes one comment node per scalar slot.
    // SSR and hydration take the fallback path above and retain comment markers.
    const anchors = slots.map(([element, slotId]) =>
      $claimTemplateText(element, slotId),
    );
    const rendered: Array<State<JSX.Element> | undefined> =
      new Array(slots.length);
    let disposed = false;
    let disposeEffect: (() => void) | undefined;

    const cleanup = (): void => {
      if (disposed) return;
      disposed = true;

      if (owner.cleanups) {
        const index = owner.cleanups.indexOf(cleanup);
        if (index !== -1) owner.cleanups.splice(index, 1);
      }

      if (owner.disposing !== true) {
        disposeEffect?.();
      }
    };

    addOwnerCleanup(owner, cleanup, false);

    const renderOwned = (): void => {
      if (disposed) return;

      for (let index = 0; index < slots.length; index++) {
        const [element, , read] = slots[index]!;
        const anchor = anchors[index]!;
        let value: JSX.Element;

        try {
          value = read();
        } catch (error) {
          if (error instanceof NotReadyError) continue;
          throw error;
        }

        const current = rendered[index];
        if (current) {
          current.value = value;
          continue;
        }

        if (!isPrimitiveChild(value)) {
          // Clear a previously rendered scalar before reusing this Text node
          // as the insertion anchor for structural children.
          if (anchor.data !== "") anchor.data = "";

          const state = createStateValue(value);
          rendered[index] = state;
          $insert(element, () => state.value, anchor, false);
          continue;
        }

        const textValue =
          typeof value === "string" || typeof value === "number"
            ? String(value)
            : "";
        if (anchor.data !== textValue) anchor.data = textValue;
      }
    };

    try {
      disposeEffect = $renderEffect(renderOwned);
    } catch (error) {
      cleanup();
      throw error;
    }

    return;
  }
  let activeCount = slots.length;
  let disposeEffect: (() => void) | undefined;
  const entries: InsertBatchEntry[] = slots.map(([element, slotId, read]) => ({
    element,
    anchor: $claimTemplateAnchor(element, slotId) as Node,
    read,
    active: true,
    cleanup: () => {},
  }));

  for (const entry of entries) {
    const cleanup = (): void => {
      if (!entry.active) return;
      entry.active = false;
      activeCount--;

      unregisterNodeCleanup(entry.anchor, cleanup);

      if (owner.cleanups) {
        const index = owner.cleanups.indexOf(cleanup);
        if (index !== -1) owner.cleanups.splice(index, 1);
      }

      if (owner.disposing !== true && entry.text) {
        removeRenderedNode(entry.element, entry.text, owner);
      }

      entry.text = undefined;

      if (activeCount === 0 && owner.disposing !== true) {
        disposeEffect?.();
      }
    };

    entry.cleanup = cleanup;
    addOwnerCleanup(owner, cleanup, false);
    registerNodeCleanup(entry.anchor, cleanup);
  }

  const render = (): void => {
    for (const entry of entries) {
      if (!entry.active) continue;

      let value: JSX.Element;
      try {
        value = entry.read();
      } catch (error) {
        // A pending read has already subscribed this shared computation.
        // Continue so unrelated scalar slots can still update this pass.
        if (error instanceof NotReadyError) continue;
        throw error;
      }

      if (entry.fallbackState) {
        entry.fallbackState.value = value;
        continue;
      }

      if (!isPrimitiveChild(value)) {
        if (entry.text) {
          removeRenderedNode(entry.element, entry.text, owner);
          entry.text = undefined;
        }

        const state = createStateValue(value);
        entry.fallbackState = state;
        $insert(entry.element, () => state.value, entry.anchor, false);
        continue;
      }

      const textValue =
        typeof value === "string" || typeof value === "number"
          ? String(value)
          : "";

      let text = entry.text;
      if (!text) {
        text = document.createTextNode(textValue);
        entry.text = text;
      } else if (text.data !== textValue) {
        text.data = textValue;
      }

      if (text.parentNode !== entry.element) {
        const reference = entry.anchor.parentNode === entry.element
          ? entry.anchor
          : null;
        entry.element.insertBefore(text, reference);
      }
    }
  };

  try {
    disposeEffect = $renderEffect(render);
  } catch (error) {
    for (const entry of entries) entry.cleanup();
    throw error;
  }

  return entries.map((entry) => entry.anchor);
}


/**
 * Appends a compiler-created intrinsic element without a reactive render range.
 * The node is created once under the active Owner; its own bindings manage
 * their reactivity and lifecycle independently.
 */
export function $append<E extends Element>(element: E, child: Node): void {
  if (import.meta.env.SSR) {
    const parent = element as unknown as SSR_ELEMENT;
    if (parent.innerHTML !== undefined) {
      throw new Error("[vynn]: An element cannot have both the `html` prop and children.");
    }
    parent.appendChild(child as unknown as SSR_NODE);
    return;
  }

  if (hasRawHTMLContent(element)) {
    throw new Error("[vynn]: An element cannot have both the `html` prop and children.");
  }

  // During hydration the template factory may already have claimed this node
  // from the server DOM. Do not move it to the end of a parent with later
  // siblings that have not yet been visited by the compiler setup sequence.
  if (child.parentNode !== element) element.appendChild(child);
}
