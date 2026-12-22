export interface DOMRange {
  readonly start: Comment;
  readonly end: Comment;
}

function getDocument(parent: Node): Document {
  return parent.ownerDocument ?? (parent.nodeType === 9 ? parent as Document : document);
}

export function createDOMRange(parent: Node, before: Node | null = null): DOMRange {
  const doc = getDocument(parent);
  const start = doc.createComment("");
  const end = doc.createComment("");
  parent.insertBefore(start, before);
  parent.insertBefore(end, before);
  return { start, end };
}

/** Finds the same-id closing marker, accounting for nested same-id ranges. */
export function findHydrationRangeEnd(
  start: Comment,
  boundary: Node | null = null
): Comment | null {
  const prefix = "vynn:";
  if (!start.data.startsWith(prefix)) return null;

  const id = start.data.slice(prefix.length);
  if (!id) return null;

  let depth = 1;
  let current = start.nextSibling;

  while (current && current !== boundary) {
    if (current.nodeType === 8) {
      const data = (current as Comment).data;
      if (data === prefix + id) {
        depth++;
      } else if (data === "/vynn:" + id) {
        depth--;
        if (depth === 0) return current as Comment;
      }
    }
    current = current.nextSibling;
  }

  return null;
}

export function createDOMRangeFromAnchor(start: Comment): DOMRange {
  const parent = start.parentNode;
  if (!parent) throw new Error("[Vynn] Cannot claim a detached render anchor.");

  const claimedEnd = findHydrationRangeEnd(start);
  if (claimedEnd) return { start, end: claimedEnd };

  const endData = start.data.startsWith("vynn:")
    ? "/vynn:" + start.data.slice("vynn:".length)
    : "";
  const end = getDocument(parent).createComment(endData);
  parent.insertBefore(end, start.nextSibling);
  return { start, end };
}

export function clearDOMRangeContents(range: DOMRange): void {
  const parent = range.start.parentNode;
  if (!parent || parent !== range.end.parentNode) return;
  let current = range.start.nextSibling;
  while (current && current !== range.end) {
    const next = current.nextSibling;
    parent.removeChild(current);
    current = next;
  }
}

/** Moves the contents of a range into a detached fragment without removing its nodes. */
export function extractDOMRangeContents(range: DOMRange): DocumentFragment {
  const fragment = range.start.ownerDocument.createDocumentFragment();
  const parent = range.start.parentNode;
  if (!parent || parent !== range.end.parentNode) return fragment;

  let current = range.start.nextSibling;
  while (current && current !== range.end) {
    const next = current.nextSibling;
    fragment.appendChild(current);
    current = next;
  }
  return fragment;
}

export function disposeDOMRange(range: DOMRange): void {
  const parent = range.start.parentNode;
  if (!parent) {
    range.end.parentNode?.removeChild(range.end);
    return;
  }

  let current: Node | null = range.start;
  while (current) {
    const next: Node | null = current.nextSibling;
    parent.removeChild(current);
    if (current === range.end) break;
    current = next;
  }
}

export function moveDOMRange(range: DOMRange, parent: Node, before: Node | null = null): void {
  const source = range.start.parentNode;
  if (!source || source !== range.end.parentNode) {
    throw new Error("[Vynn] Cannot move a detached DOM range.");
  }

  let cursor: Node | null = range.start;
  while (cursor) {
    if (cursor === before) return;
    if (cursor === range.end) break;
    cursor = cursor.nextSibling;
  }

  const fragment = getDocument(parent).createDocumentFragment();
  cursor = range.start;
  while (cursor) {
    const next: Node | null = cursor.nextSibling;
    fragment.appendChild(cursor);
    if (cursor === range.end) break;
    cursor = next;
  }
  parent.insertBefore(fragment, before);
}
