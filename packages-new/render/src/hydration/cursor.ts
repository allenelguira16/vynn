import { findHydrationRangeEnd } from "../dom/range.js";

export interface HydrationCursor {
  readonly parent: Node;
  readonly end: Node | null;
  current: Node | null;
}

export class HydrationMismatchError extends Error {
  constructor(message: string) {
    super("[Vynn hydration] " + message);
    this.name = "HydrationMismatchError";
  }
}

let activeCursor: HydrationCursor | null = null;

export function getHydrationCursor(): HydrationCursor | null {
  return activeCursor;
}

export function createHydrationCursor(
  parent: Node,
  start: Node | null = null,
  end: Node | null = null
): HydrationCursor {
  return {
    parent,
    current: start ? start.nextSibling : parent.firstChild,
    end
  };
}

export function createHydrationCursorForRange(
  start: Comment,
  end: Comment
): HydrationCursor {
  const parent = start.parentNode;
  if (!parent || parent !== end.parentNode) {
    throw new HydrationMismatchError("A dynamic range is detached or has mismatched parents.");
  }
  return createHydrationCursor(parent, start, end);
}

export function withHydrationCursor<T>(
  cursor: HydrationCursor,
  callback: () => T
): T {
  const previous = activeCursor;
  activeCursor = cursor;
  try {
    return callback();
  } finally {
    activeCursor = previous;
  }
}

function describeNode(node: Node | null): string {
  if (!node) return "end of range";
  if (node.nodeType === 1) return "<" + (node as Element).localName + ">";
  if (node.nodeType === 3) return "#text";
  if (node.nodeType === 8) return "<!--" + (node as Comment).data + "-->";
  return "node type " + node.nodeType;
}

function skipPortalContentRanges(node: Node | null, boundary: Node | null = null): Node | null {
  let current = node;
  while (
    current &&
    current !== boundary &&
    current.nodeType === 8 &&
    (current as Comment).data.startsWith("vynn:portal-content:")
  ) {
    const end = findHydrationRangeEnd(current as Comment, boundary);
    if (!end) {
      throw new HydrationMismatchError("Missing closing marker for a Portal target range.");
    }
    current = end.nextSibling;
  }
  return current;
}

function mismatch(expected: Node, actual: Node | null): never {
  throw new HydrationMismatchError(
    "Expected " + describeNode(expected) + " but found " + describeNode(actual) + "."
  );
}

function claimNode(expected: Node, actual: Node | null, boundary: Node | null): Node | null {
  if (!actual || actual === boundary) mismatch(expected, null);
  if (expected.nodeType !== actual.nodeType) mismatch(expected, actual);

  if (expected.nodeType === 8) {
    const expectedData = (expected as Comment).data;
    const actualComment = actual as Comment;
    if (expectedData !== actualComment.data) mismatch(expected, actual);

    if (expectedData.startsWith("vynn:")) {
      const end = findHydrationRangeEnd(actualComment, boundary);
      if (!end) {
        throw new HydrationMismatchError(
          "Missing closing marker for dynamic range " + expectedData + "."
        );
      }
      return end.nextSibling;
    }

    return actual.nextSibling;
  }

  if (expected.nodeType === 3) {
    if ((expected as Text).data !== (actual as Text).data) mismatch(expected, actual);
    return actual.nextSibling;
  }

  if (expected.nodeType === 1) {
    const expectedElement = expected as Element;
    const actualElement = actual as Element;

    if (
      expectedElement.namespaceURI !== actualElement.namespaceURI ||
      expectedElement.localName !== actualElement.localName
    ) mismatch(expected, actual);

    let hasRawTextBinding = false;
    for (let index = 0; index < expectedElement.attributes.length; index++) {
      const attribute = expectedElement.attributes[index]!;
      if (
        !actualElement.hasAttribute(attribute.name) ||
        actualElement.getAttribute(attribute.name) !== attribute.value
      ) {
        throw new HydrationMismatchError(
          "Static attribute " + attribute.name + " does not match on <" +
          expectedElement.localName + ">."
        );
      }
      if (attribute.name.startsWith("data-vynn-bind-raw-")) hasRawTextBinding = true;
    }

    // Attribute and spread markers are SSR transport metadata only. The
    // client bindings below resolve their values directly from compiled
    // expressions, so these temporary attributes must not survive hydration.
    for (let index = actualElement.attributes.length - 1; index >= 0; index--) {
      const name = actualElement.attributes[index]!.name;
      if (
        name.startsWith("data-vynn-bind-attr-") ||
        name.startsWith("data-vynn-bind-spread-")
      ) actualElement.removeAttribute(name);
    }

    // Dynamic content in RCDATA/raw-text elements is serialized without
    // comment anchors. The opening-tag binding makes the element opaque here;
    // the raw-content binding adopts and updates its original server text node.
    if (!hasRawTextBinding) {
      // HTMLTemplateElement descendants are parsed into .content. Treat the
      // inert fragment as the element's logical child list for claims, just
      // as childAt() does for compiler-generated binding paths.
      const expectedChildren =
        expectedElement.namespaceURI === "http://www.w3.org/1999/xhtml" &&
        expectedElement.localName === "template"
          ? (expectedElement as HTMLTemplateElement).content
          : expectedElement;
      const actualChildren =
        actualElement.namespaceURI === "http://www.w3.org/1999/xhtml" &&
        actualElement.localName === "template"
          ? (actualElement as HTMLTemplateElement).content
          : actualElement;

      let actualChild: Node | null = skipPortalContentRanges(actualChildren.firstChild);
      for (let index = 0; index < expectedChildren.childNodes.length; index++) {
        actualChild = claimNode(expectedChildren.childNodes[index]!, actualChild, null);
        actualChild = skipPortalContentRanges(actualChild);
      }
      actualChild = skipPortalContentRanges(actualChild);

      if (actualChild !== null) {
        throw new HydrationMismatchError(
          "Unexpected child node inside <" + expectedElement.localName + ">."
        );
      }
    }

    return actual.nextSibling;
  }

  mismatch(expected, actual);
}

/**
 * Claims the physical nodes corresponding to one compiler blueprint. Dynamic
 * marker ranges count as one logical child, and all existing server nodes
 * inside each range are moved together with the surrounding static nodes.
 */
export function claimTemplate(expected: DocumentFragment): DocumentFragment | null {
  const cursor = activeCursor;
  if (!cursor) return null;

  const first = cursor.current;
  let next = first;

  for (let index = 0; index < expected.childNodes.length; index++) {
    next = claimNode(expected.childNodes[index]!, next, cursor.end);
  }

  const document =
    cursor.parent.ownerDocument ??
    (cursor.parent.nodeType === 9 ? cursor.parent as Document : globalThis.document);
  const fragment = document.createDocumentFragment();

  let current: Node | null = first;
  while (current && current !== next && current !== cursor.end) {
    const following = current.nextSibling;
    fragment.appendChild(current);
    current = following;
  }

  if (current !== next) {
    throw new HydrationMismatchError("The claimed template exceeded its parent range.");
  }

  cursor.current = next;
  return fragment;
}

export interface ClaimedHydrationRange {
  readonly start: Comment;
  readonly end: Comment;
  readonly fragment: DocumentFragment;
}

/**
 * Claims a complete server-owned marker range from the active hydration cursor.
 * The caller can attach a reactive block to the preserved comments and return
 * the fragment as part of its component output.
 */
export function claimHydrationRange(
  cursor: HydrationCursor,
  markerPrefix: string
): ClaimedHydrationRange | null {
  const candidate = cursor.current;
  if (
    !candidate ||
    candidate === cursor.end ||
    candidate.nodeType !== 8 ||
    !(candidate as Comment).data.startsWith(markerPrefix)
  ) return null;

  const start = candidate as Comment;
  const end = findHydrationRangeEnd(start, cursor.end);
  if (!end) {
    throw new HydrationMismatchError(
      "Missing closing marker for dynamic range " + start.data + "."
    );
  }

  const document =
    cursor.parent.ownerDocument ??
    (cursor.parent.nodeType === 9 ? cursor.parent as Document : globalThis.document);
  const fragment = document.createDocumentFragment();
  let current: Node | null = start;

  while (current) {
    const nextNode: Node | null = current.nextSibling;
    fragment.appendChild(current);
    if (current === end) break;
    current = nextNode;
  }

  cursor.current = end.nextSibling;
  return { start, end, fragment };
}

export function clearHydrationRemainder(cursor: HydrationCursor): void {
  let current = cursor.current;
  while (current && current !== cursor.end) {
    const next = current.nextSibling;
    cursor.parent.removeChild(current);
    current = next;
  }
  cursor.current = cursor.end;
}
