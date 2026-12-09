import { $renderEffect } from "../reactivity/effect";
import { getOwner, hasOwnerChildren, registerCleanup } from "../life-cycle/owner";
import { disposeNodeOwner } from "./component";
import { getRenderedRangeEnd, moveRenderedRangeBefore } from "./range";
import { beginDOMCommit, endDOMCommit } from "./commit";
import { getChildDOMNamespace, withDOMNamespace } from "./namespace";
import { $claimTemplateAnchor } from "./template";
import {
  claimHydrationText,
  clearHydrationSlot,
  getHydrationSlotNodes,
  isHydrating,
  synchronizeHydrationText,
  withHydrationNodes
} from "../client/hydration-runtime";
import { resolveSSRChild, SSR_ELEMENT, SSR_TEXT } from "../server/nodes";
import type { SSR_NODE } from "../server/nodes";

type ChildAccessor = () => unknown;
type RenderAnchor = Node | SSR_NODE | string | null;

function getSSRTextContent(node: SSR_NODE): string {
  if (node instanceof SSR_TEXT) return node.value;
  if (node instanceof SSR_ELEMENT) return node.children.map(getSSRTextContent).join("");
  return "";
}

function isNode(value: unknown): value is Node {
  return value !== null &&
    typeof value === "object" &&
    typeof (value as Node).nodeType === "number";
}

function resolveAnchor(parent: Node, anchor?: Node | string | null): Node | null {
  if (!anchor) return null;
  if (typeof anchor !== "string") return anchor.parentNode === parent ? anchor : null;

  for (const child of Array.from(parent.childNodes)) {
    if (child.nodeType === 8 && (child.nodeValue ?? "").includes(anchor)) return child;
  }

  return null;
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
    for (const child of value) collectNodes(child, previous, document, output, cursor);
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

  if (typeof value === "string" || typeof value === "number" || typeof value === "bigint") {
    const text = String(value);
    const existing = previous[cursor.value];
    const node = existing?.nodeType === 3
      ? existing as Text
      : document.createTextNode("");

    if (node.data !== text) node.data = text;
    output.push(node);
    cursor.value++;
  }
}

function hasSameNodeOrder(
  parent: Node,
  previous: Node[],
  next: Node[],
  anchor: Node | null
): boolean {
  if (previous.length !== next.length) return false;

  for (let index = 0; index < previous.length; index++) {
    const node = next[index]!;
    if (
      previous[index] !== node ||
      node.parentNode !== parent ||
      node.nextSibling !== (next[index + 1] ?? anchor)
    ) {
      return false;
    }
  }

  return true;
}

function reconcile(parent: Node, previous: Node[], next: Node[], anchor: Node | null): void {
  if (hasSameNodeOrder(parent, previous, next, anchor)) return;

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

  for (let index = 0; index < next.length; index++) {
    const rangeEnd = getRenderedRangeEnd(next[index]!);
    const endIndex = rangeEnd ? findRangeEndIndex(rangeEnd, index) : -1;

    if (rangeEnd && endIndex !== -1) {
      for (let cursor = index + 1; cursor <= endIndex; cursor++) {
        covered.add(next[cursor]!);
      }
    }
  }

  let cursor = anchor;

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

export function $insert(
  parent: SSR_ELEMENT,
  child: unknown,
  anchor?: SSR_NODE | string | null
): SSR_NODE | (() => void);
export function $insert(
  parent: Node,
  child: unknown,
  anchor?: Node | string | null
): () => void;
export function $insert(
  parent: Node | SSR_ELEMENT,
  child: unknown,
  anchor?: RenderAnchor
): SSR_NODE | (() => void) {
  const renderChild = typeof child === "function"
    ? child as ChildAccessor
    : () => child;
  if (import.meta.env.SSR) {
    const serverParent = parent as unknown as SSR_ELEMENT;

    if (serverParent.innerHTML !== undefined || serverParent.rawTextContent !== undefined) {
      throw new Error("[vynn/core] An element cannot have both raw content and children.");
    }

    const namespace = getChildDOMNamespace(serverParent.namespaceURI, serverParent.type);

    // A title is RCDATA. Comment markers would become literal text in the
    // browser, so collapse the complete dynamic title slot into one text node.
    if (serverParent.type === "title" && typeof anchor !== "string") {
      const nodes = resolveSSRChild(() => withDOMNamespace(namespace, renderChild));
      const text = nodes.map(getSSRTextContent).join("");
      if (text) serverParent.appendChild(new SSR_TEXT(text));
      return () => {};
    }

    const nodes = resolveSSRChild(() => withDOMNamespace(namespace, renderChild));
    const before = typeof anchor === "string"
      ? $claimTemplateAnchor(serverParent, anchor) as SSR_NODE
      : anchor as SSR_NODE | null | undefined;

    for (const node of nodes) serverParent.insertBefore(node, before ?? null);

    return typeof anchor === "string" ? before! : () => {};
  }

  const parentNode = parent as unknown as Node;
  const document = parentNode.ownerDocument ?? globalThis.document;
  if (!document) throw new Error("[vynn/core] $insert() requires a DOM document.");

  const before = resolveAnchor(parentNode, anchor as Node | string | null | undefined);
  const owner = getOwner();
  let current: Node[] = [];
  let rendered = false;
  let disposed = false;

  // Keep the common primitive-text update path outside the render callback so
  // each signal update does not allocate another child-evaluation closure.
  const updateChild = (
    childValue: unknown,
    initialHydration: boolean,
    allowTextClaim: boolean
  ): Node[] | undefined => {
    const isText =
      typeof childValue === "string" ||
      typeof childValue === "number" ||
      typeof childValue === "bigint";

    if (!initialHydration && isText) {
      const previous = current.length === 1 ? current[0] : undefined;

      if (current.length === 0 || previous?.nodeType === Node.TEXT_NODE) {
        const text = String(childValue);
        const node = previous
          ? previous as Text
          : document.createTextNode(text);

        if (node.data !== text) node.data = text;

        if (node.parentNode !== parentNode || node.nextSibling !== before) {
          parentNode.insertBefore(node, before);
        }

        // Retain the existing current array for stable text slots. Only the
        // initial text node (or a restored node after an empty state) needs a
        // new one-element array.
        if (!previous) current = [node];
        return undefined;
      }
    }

    const next: Node[] = [];

    if (allowTextClaim && isText) {
      const claimed = claimHydrationText();
      if (claimed && synchronizeHydrationText(claimed, String(childValue))) {
        next.push(claimed);
        return next;
      }
    }

    collectNodes(childValue, current, document, next, { value: 0 });
    return next;
  };

  const update = () => {
    const initialHydration = !rendered && isHydrating();

    // Once this insertion owns a single live Text node, a primitive value
    // update cannot create owner resources or change the node range. Patch it
    // before entering the DOM-commit lifecycle, whose only extra work here
    // would be a mount-tree flush after every row text update.
    if (
      rendered &&
      !initialHydration &&
      current.length === 1 &&
      current[0]!.nodeType === Node.TEXT_NODE
    ) {
      const childValue = renderChild();

      if (
        (
          typeof childValue === "string" ||
          typeof childValue === "number" ||
          typeof childValue === "bigint"
        ) &&
        (!owner || !hasOwnerChildren(owner))
      ) {
        const node = current[0] as Text;
        const text = String(childValue);

        if (node.data !== text) node.data = text;

        if (node.parentNode !== parentNode || node.nextSibling !== before) {
          parentNode.insertBefore(node, before);
        }

        return;
      }

      // A non-text update, or a primitive update that created an owned
      // child during evaluation, must still enter the commit lifecycle.
      // Reuse the evaluated value so accessors are never invoked twice.
      beginDOMCommit(owner);
      let committed = false;

      try {
        const next = updateChild(childValue, false, false);
        if (next) {
          reconcile(parentNode, current, next, before);
          current = next;
        }
        rendered = true;
        committed = true;
      } finally {
        endDOMCommit(committed);
      }
      return;
    }

    beginDOMCommit(owner);
    let committed = false;

    try {
      const marker = before?.nodeType === Node.COMMENT_NODE ? before as Comment : undefined;
      const slotNodes = initialHydration && marker
        ? getHydrationSlotNodes(marker)
        : undefined;

      if (slotNodes) current = [...slotNodes];

      const next = slotNodes
        ? withHydrationNodes(
            slotNodes,
            () => updateChild(renderChild(), initialHydration, false)
          )
        : updateChild(renderChild(), initialHydration, initialHydration);

      if (marker && slotNodes) clearHydrationSlot(marker);

      if (next) {
        reconcile(parentNode, current, next, before);
        current = next;
      }
      rendered = true;
      committed = true;
    } finally {
      endDOMCommit(committed);
    }
  };
  const stopEffect = $renderEffect(update);
  let unregister = () => {};

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    unregister();
    stopEffect();

    for (const node of current) {
      disposeNodeOwner(node);
      if (node.parentNode === parentNode) parentNode.removeChild(node);
    }

    current = [];
  };

  unregister = registerCleanup(dispose);
  return dispose;
}
