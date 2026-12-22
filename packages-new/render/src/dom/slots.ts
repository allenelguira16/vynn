import { getOwner, getOwnerCleanups } from "@vynn-new/reactivity";
import {
  clearHydrationRemainder,
  createHydrationCursorForRange,
  getHydrationCursor,
  withHydrationCursor
} from "../hydration/cursor.js";
import { appendValue, isNode, resolveDeferredRenderValue, toText, type RenderValue } from "./nodes.js";
import {
  clearDOMRangeContents,
  createDOMRange,
  createDOMRangeFromAnchor,
  disposeDOMRange,
  type DOMRange
} from "./range.js";

export interface ContentSlot {
  readonly range: DOMRange;
  set(value: RenderValue | (() => RenderValue)): void;
  dispose(): void;
}

function createSlotForRange(range: DOMRange): ContentSlot {
  let textNode: Text | null = null;
  let currentNode: Node | null = null;
  let disposed = false;

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    textNode = null;
    currentNode = null;
    disposeDOMRange(range);
  };

  const set = (input: RenderValue | (() => RenderValue)): void => {
    if (disposed) return;
    const parent = range.start.parentNode;
    if (!parent || parent !== range.end.parentNode) return;

    const isGetter = typeof input === "function";
    const activeCursor = getHydrationCursor();
    const getValue = (): RenderValue => resolveDeferredRenderValue(
      isGetter ? (input as () => RenderValue)() : input as RenderValue,
      parent,
      range.end
    );

    let value: RenderValue;
    if (isGetter && activeCursor) {
      const cursor = createHydrationCursorForRange(range.start, range.end);
      value = withHydrationCursor(cursor, getValue);

      // Adopt primitive SSR text after evaluating the getter under its range
      // cursor. Deferred children may claim nested markers during evaluation.
      const existing = range.start.nextSibling;
      const hasSingleText =
        existing !== null &&
        existing !== range.end &&
        existing.nodeType === 3 &&
        existing.nextSibling === range.end;
      const primitive =
        value == null ||
        typeof value === "boolean" ||
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "bigint";

      if (hasSingleText && primitive) {
        const next = toText(value);
        textNode = existing as Text;
        currentNode = null;
        if (textNode.data !== next) textNode.data = next;
        return;
      }

      clearHydrationRemainder(cursor);
    } else {
      value = getValue();
    }

    // Appending a DocumentFragment consumes it. Component children getters
    // intentionally cache that fragment, so a later unrelated binding update
    // can return the same now-empty object. Re-inserting it would clear the
    // live DOM and append nothing; identical Node values are therefore no-ops.
    if (isNode(value) && value === currentNode) return;

    const primitive =
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "bigint";

    if (primitive) {
      const next = toText(value);
      if (textNode && textNode.parentNode === parent) {
        if (textNode.data !== next) textNode.data = next;
        return;
      }

      clearDOMRangeContents(range);
      currentNode = null;
      const document = parent.ownerDocument ?? (parent.nodeType === 9 ? parent as Document : globalThis.document);
      textNode = document.createTextNode(next);
      parent.insertBefore(textNode, range.end);
      return;
    }

    clearDOMRangeContents(range);
    textNode = null;
    appendValue(parent, value, range.end);
    currentNode = isNode(value) ? value : null;
  };

  const owner = getOwner();
  if (owner) getOwnerCleanups(owner).push(dispose);
  return { range, set, dispose };
}

export function createContentSlot(parent: Node, before: Node | null = null): ContentSlot {
  return createSlotForRange(createDOMRange(parent, before));
}

export function createContentSlotFromAnchor(anchor: Comment): ContentSlot {
  if (!anchor.parentNode) throw new Error("[Vynn] Content slot anchor is detached.");
  return createSlotForRange(createDOMRangeFromAnchor(anchor));
}

export function createTextSlot(parent: Node, initialValue: unknown = ""): Text {
  const document = parent.ownerDocument ?? (parent.nodeType === 9 ? parent as Document : globalThis.document);
  const node = document.createTextNode(toText(initialValue));
  parent.appendChild(node);
  return node;
}

export function setText(node: Text, value: unknown): void {
  const next = toText(value);
  if (node.data !== next) node.data = next;
}
