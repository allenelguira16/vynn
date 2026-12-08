type HydrationCursor = {
  elementIndex: number;
  textIndex: number;
};

type HydrationQueues = {
  elements: Element[];
  texts: Text[];
  elementIndex: number;
  textIndex: number;
  markerPositions: WeakMap<Comment, HydrationCursor>;
  slotNodes: WeakMap<Comment, Node[]>;
  disabled: boolean;
};

let queues: HydrationQueues | undefined;
let hydrationDepth = 0;

function createQueues(): HydrationQueues {
  return {
    elements: [],
    texts: [],
    elementIndex: 0,
    textIndex: 0,
    markerPositions: new WeakMap(),
    slotNodes: new WeakMap(),
    disabled: false
  };
}

function isComment(node: Node): node is Comment {
  return node.nodeType === Node.COMMENT_NODE;
}

function isText(node: Node): node is Text {
  return node.nodeType === Node.TEXT_NODE;
}

function collectNodesFrom(nodes: readonly Node[]): HydrationQueues {
  const result = createQueues();

  const visit = (node: Node): void => {
    if (isComment(node)) {
      if (node.data === "$0") {
        const empty = document.createTextNode("");
        node.parentNode?.replaceChild(empty, node);
        result.texts.push(empty);
      } else if (node.data === "/") {
        node.parentNode?.removeChild(node);
      } else if (node.data.startsWith("$v")) {
        result.markerPositions.set(node, {
          elementIndex: result.elements.length,
          textIndex: result.texts.length
        });
      }
      return;
    }

    if (isText(node)) {
      result.texts.push(node);
      return;
    }

    if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) {
      return;
    }

    if (node.nodeType === Node.ELEMENT_NODE) {
      const element = node as Element;

      if (element.hasAttribute("data-vynn-raw-html")) {
        element.removeAttribute("data-vynn-raw-html");
        result.elements.push(element);
        return;
      }

      if (
        element.parentElement?.localName === "head" &&
        (element.localName === "title" || element.localName === "meta" || element.localName === "link")
      ) {
        return;
      }

      result.elements.push(element);
    }

    let child = node.firstChild;
    while (child) {
      const next = child.nextSibling;
      visit(child);
      child = next;
    }
  };

  for (const node of nodes) visit(node);
  return result;
}

function withQueues<T>(next: HydrationQueues, callback: () => T): T {
  const previous = queues;
  queues = next;
  hydrationDepth++;

  try {
    return callback();
  } finally {
    hydrationDepth--;
    queues = previous;
  }
}

export function withHydration<T>(root: Node, callback: () => T): T {
  return withQueues(collectNodesFrom(Array.from(root.childNodes)), callback);
}

export function withHydrationNodes<T>(nodes: readonly Node[], callback: () => T): T {
  return withQueues(collectNodesFrom(nodes), callback);
}

export function isHydrationClaimActive(): boolean {
  return hydrationDepth > 0 && !queues?.disabled;
}

export function isHydrating(): boolean {
  return hydrationDepth > 0 && !queues?.disabled;
}

export function claimHydrationElement<T extends Element>(): T | undefined {
  if (!queues || hydrationDepth === 0 || queues.disabled) return undefined;
  return queues.elements[queues.elementIndex++] as T | undefined;
}

export function claimHydrationText(): Text | undefined {
  if (!queues || hydrationDepth === 0 || queues.disabled) return undefined;
  return queues.texts[queues.textIndex++];
}

export function skipHydrationToMarker(marker: Comment): boolean {
  if (!queues || hydrationDepth === 0 || queues.disabled) return false;
  const position = queues.markerPositions.get(marker);
  if (!position) return false;

  queues.elementIndex = position.elementIndex;
  queues.textIndex = position.textIndex;
  return true;
}

export function registerHydrationSlot(marker: Comment, nodes: Node[]): void {
  if (!queues?.disabled) queues?.slotNodes.set(marker, nodes);
}

export function disableHydrationClaims(): void {
  if (!queues) return;
  queues.disabled = true;
  queues.elementIndex = queues.elements.length;
  queues.textIndex = queues.texts.length;
}

export function getHydrationSlotNodes(marker: Comment): Node[] | undefined {
  return queues?.disabled ? undefined : queues?.slotNodes.get(marker);
}

export function clearHydrationSlot(marker: Comment): void {
  queues?.slotNodes.delete(marker);
}

export function isHydrationElementCompatible(
  node: Element | undefined,
  expectedTag: string,
  expectedNamespace: string
): boolean {
  return !!node &&
    node.localName === expectedTag.toLowerCase() &&
    node.namespaceURI === expectedNamespace;
}

export function synchronizeHydrationText(
  node: Text | undefined,
  expectedText: string
): node is Text {
  if (!node) return false;
  if (node.data !== expectedText) node.data = expectedText;
  return true;
}

export function diagnoseHydrationAttribute(
  _element: Element,
  _name: string,
  _expectedValue: string | null
): void {}
