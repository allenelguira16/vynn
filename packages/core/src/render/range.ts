const rangeEnds = new WeakMap<Node, Node>();

export function registerRenderedRange(start: Node, end: Node): void {
  rangeEnds.set(start, end);
}

export function unregisterRenderedRange(start: Node): void {
  rangeEnds.delete(start);
}

export function getRenderedRangeEnd(start: Node): Node | undefined {
  return rangeEnds.get(start);
}

/**
 * Moves a managed range as one unit. The live DOM range is preferred over the
 * original JSX snapshot because nested render effects may have inserted nodes
 * since that snapshot was created.
 */
export function moveRenderedRangeBefore(
  parent: Node,
  start: Node,
  end: Node,
  before: Node | null,
  fallbackNodes: readonly Node[]
): void {
  const document = parent.ownerDocument ?? start.ownerDocument;
  if (!document) throw new Error("[vynn/core] A managed range requires an owner document.");

  const sourceParent = start.parentNode;

  if (sourceParent && sourceParent === end.parentNode) {
    if (sourceParent === parent && end.nextSibling === before) return;

    const fragment = document.createDocumentFragment();
    let current: Node | null = start;
    let foundEnd = false;

    while (current) {
      const next: Node | null = current.nextSibling;
      fragment.appendChild(current);

      if (current === end) {
        foundEnd = true;
        break;
      }

      current = next;
    }

    if (!foundEnd) {
      // The end marker was detached while traversing. Keep the moved prefix
      // together and fall back to the snapshot for the missing suffix.
      for (const node of fallbackNodes) {
        if (node !== start && node !== end && node.parentNode !== fragment) {
          fragment.appendChild(node);
        }
      }
      if (end.parentNode !== fragment) fragment.appendChild(end);
    }

    parent.insertBefore(fragment, before?.parentNode === parent ? before : null);
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const node of fallbackNodes) fragment.appendChild(node);
  parent.insertBefore(fragment, before?.parentNode === parent ? before : null);
}
