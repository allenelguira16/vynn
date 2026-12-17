import {
  createOwner,
  disposeOwner,
  getOwner,
  onDestroy,
  runWithOwner,
  type Owner,
} from "@vynn/reactivity";
import type {
  InitialAsyncContent,
  RenderElement,
  RenderHost,
  RenderNode,
} from "@vynn/render";
import type {
  HydrationRenderScope,
  RenderHydrationOperations,
} from "@vynn/render/internal";
import {
  enterAsyncBoundary,
  NotReadyError,
  reportOwnerError,
  type ResourceRuntimeAdapter,
} from "@vynn/reactivity/internal";
import { HTML_NAMESPACE, SVG_NAMESPACE } from "./namespace";

const XLINK_NAMESPACE = "http://www.w3.org/1999/xlink";
const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";
const XMLNS_NAMESPACE = "http://www.w3.org/2000/xmlns/";

export type DOMRenderSession = {
  readonly host: RenderHost;
  commit(): void;
  beginHydration(root: RenderNode): void;
  finishHydration(): void;
  dispose(): void;
};

export type DOMRenderHostOptions = {
  document?: Document;
  resourceValues?: Record<string, unknown>;
};

type HydrationCursor = {
  parent: Node;
  next: Node | null;
  end: Node | null;
};

type HydrationBoundary = {
  id: string;
  hydrating: boolean;
};

type HydrationScopeHandle = {
  cursor: HydrationCursor;
  boundary?: HydrationBoundary;
  released: boolean;
};

type AfterHydrationTask = {
  callback: () => void;
  owner: Owner | null;
  placement: "current" | "after";
  boundary?: HydrationBoundary;
};

function collectLazyHydrationBoundaries(root: Node): Map<string, HydrationBoundary> {
  const boundaries = new Map<string, HydrationBoundary>();
  const visit = (node: Node): void => {
    if (node.nodeType === 8) {
      const value = (node as Comment).data;
      const prefix = "vynn:lazy:start:";
      if (value.startsWith(prefix)) {
        const id = value.slice(prefix.length);
        if (id.length > 0) boundaries.set(id, { id, hydrating: true });
      }
    }

    for (let child = node.firstChild; child; child = child.nextSibling) {
      visit(child);
    }
  };

  visit(root);
  return boundaries;
}

function asNode(value: RenderNode): Node {
  return value as Node;
}

function asElement(value: RenderElement): Element {
  return value as Element;
}

function templateAnchorMarker(id: string): string {
  if (id.startsWith("start-")) return "$vs" + id.slice("start-".length);
  return id.startsWith("s") ? "$v~" + id : "$v" + id;
}

function isCompilerAnchor(node: Node): node is Comment {
  if (node.nodeType !== 8) return false;
  return /^\$(?:v(?:~|s)?[A-Za-z0-9_-]+)$/.test((node as Comment).data);
}

// SSR inserts this separator between adjacent text chunks so the HTML parser
// preserves their individual Text nodes. It has no client-side representation.
function isTextSeparatorMarker(node: Node): boolean {
  return node.nodeType === 8 && (node as Comment).data === "/";
}

function isFormStateAttribute(element: Element, attributeName: string): boolean {
  const name = attributeName.toLowerCase();
  switch (element.localName) {
    case "input":
      return name === "value" || name === "checked";
    case "textarea":
    case "select":
      return name === "value";
    case "option":
      return name === "value" || name === "selected";
    default:
      return false;
  }
}

function parseTemplateRoot(
  documentRef: Document,
  markup: string,
  namespace: string,
): Element {
  if (namespace === SVG_NAMESPACE) {
    const wrapper = documentRef.createElementNS(SVG_NAMESPACE, "svg");
    wrapper.innerHTML = markup;
    const root = wrapper.firstElementChild;
    if (!root) {
      throw new Error("[vynn/client]: Compiled SVG template must contain a root element.");
    }
    return root;
  }

  // Fragment parsing intentionally ignores document wrapper tags. A Document
  // hydration template needs the complete html/head/body hierarchy instead.
  if (/^\s*<html(?:\s|>)/i.test(markup)) {
    const Parser = documentRef.defaultView?.DOMParser ?? globalThis.DOMParser;
    if (!Parser) {
      throw new Error("[vynn/client]: DOMParser is required for an <html> hydration template.");
    }
    const parsed = new Parser().parseFromString(markup, "text/html");
    return documentRef.importNode(parsed.documentElement, true) as Element;
  }

  // A component may return a table row (or cell) as its root even though
  // that fragment is only valid once inserted into a table section. Parse it
  // in the correct HTML context so hydration sees the same nested DOM shape
  // that the browser parses in the final document.
  const tableRoot = /^\\s*<(tr|td|th)(?:\\s|>)/i.exec(markup)?.[1]?.toLowerCase();
  if (tableRoot) {
    const template = documentRef.createElement("template");
    const wrappedMarkup = tableRoot === "tr"
      ? "<table><tbody>" + markup + "</tbody></table>"
      : "<table><tbody><tr>" + markup + "</tr></tbody></table>";
    template.innerHTML = wrappedMarkup;
    const row = template.content.querySelector("table > tbody > tr");
    const root = tableRoot === "tr" ? row : row?.firstElementChild;
    if (!root) {
      throw new Error("[vynn/client]: Compiled table template must contain a valid root element.");
    }
    return root;
  }

  const template = documentRef.createElement("template");
  template.innerHTML = markup;
  const root = template.content.firstElementChild;
  if (!root) {
    throw new Error("[vynn/client]: Compiled HTML template must contain a root element.");
  }
  return root;
}

const templateCache = new WeakMap<Document, Map<string, Element>>();

function getTemplateCache(documentRef: Document): Map<string, Element> {
  let cache = templateCache.get(documentRef);
  if (!cache) {
    cache = new Map();
    templateCache.set(documentRef, cache);
  }
  return cache;
}

function isCompatibleElement(expected: Element, actual: Node): actual is Element {
  return actual.nodeType === 1 &&
    (actual as Element).localName === expected.localName &&
    (actual as Element).namespaceURI === expected.namespaceURI;
}

function findNextNode(
  cursor: Node | null,
  end: Node | null,
  predicate: (node: Node) => boolean,
): Node | undefined {
  let current = cursor;
  while (current && current !== end) {
    if (isTextSeparatorMarker(current)) {
      current = current.nextSibling;
      continue;
    }
    if (predicate(current)) return current;
    current = current.nextSibling;
  }
  return undefined;
}

function findHydrationMatch(
  cursor: Node | null,
  end: Node | null,
  predicate: (node: Node) => boolean,
): Node | undefined {
  let current = cursor;
  while (current && current !== end) {
    // A compiler slot owns every node before its marker. Static template
    // reconciliation must never claim nodes from the next dynamic slot.
    if (isCompilerAnchor(current)) return undefined;
    if (isTextSeparatorMarker(current)) {
      current = current.nextSibling;
      continue;
    }
    if (predicate(current)) return current;
    current = current.nextSibling;
  }
  return undefined;
}

function findHydrationCandidate(
  cursor: Node | null,
  end: Node | null,
): Node | undefined {
  let current = cursor;
  while (current && current !== end) {
    // Do not describe or reconcile nodes owned by the next dynamic slot.
    if (isCompilerAnchor(current)) return undefined;
    if (isTextSeparatorMarker(current)) {
      current = current.nextSibling;
      continue;
    }
    return current;
  }
  return undefined;
}

function describeHydrationNode(node: Node): string {
  if (node.nodeType === 1) {
    const element = node as Element;
    return `<${element.localName}> in namespace ${JSON.stringify(element.namespaceURI)}`;
  }
  if (node.nodeType === 3) return `text ${JSON.stringify(node.nodeValue ?? "")}`;
  if (node.nodeType === 8) return `comment ${JSON.stringify((node as Comment).data)}`;
  return `node type ${node.nodeType}`;
}

function describeHydrationLocation(node: Node): string {
  const segments: string[] = [];
  let current: Node | null = node;

  while (current && current.nodeType !== 9) {
    if (current.nodeType === 1) {
      const element = current as Element;
      const id = element.getAttribute("id");
      let position = 1;
      let sibling = element.previousElementSibling;
      while (sibling) {
        if (
          sibling.localName === element.localName &&
          sibling.namespaceURI === element.namespaceURI
        ) position++;
        sibling = sibling.previousElementSibling;
      }
      segments.push(
        `<${element.localName}${id ? "#" + id : ""}>:nth-of-type(${position})`,
      );
    } else if (current.nodeType === 3) {
      segments.push("#text");
    } else if (current.nodeType === 8) {
      const data = (current as Comment).data;
      segments.push(`<!--${data.slice(0, 24)}-->`);
    } else {
      segments.push(`node(${current.nodeType})`);
    }
    current = current.parentNode;
  }

  return segments.reverse().join(" > ") || "document";
}

function describeHydrationAttribute(
  name: string,
  namespace: string | null,
  value: string | null,
): string {
  const qualifiedName = namespace
    ? `${name} in namespace ${JSON.stringify(namespace)}`
    : name;
  return `${qualifiedName}=${JSON.stringify(value)}`;
}

function warnHydrationMismatch(
  kind: "element" | "text" | "attribute" | "child",
  expected: string,
  actual: string,
  node?: Node,
): void {
  const location = node ? ` at ${describeHydrationLocation(node)}` : "";
  console.warn(
    `[Vynn] Hydration mismatch${location}: expected ${kind} ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}.`,
    node,
  );
}

function removeUnexpectedNodes(
  parent: Node,
  cursor: Node | null,
  end: Node | null,
): void {
  let current = cursor;
  while (current && current !== end) {
    const next = current.nextSibling;
    if (!isTextSeparatorMarker(current)) {
      warnHydrationMismatch("child", "no additional server-rendered node", describeHydrationNode(current), current);
    }
    parent.removeChild(current);
    current = next;
  }
}

function removeUnexpectedNodesPreservingLazyRanges(
  parent: Node,
  cursor: Node | null,
  end: Node | null,
): void {
  let current = cursor;
  while (current && current !== end) {
    if (isTextSeparatorMarker(current)) {
      const next = current.nextSibling;
      parent.removeChild(current);
      current = next;
      continue;
    }

    if (current.nodeType === 8) {
      const marker = (current as Comment).data;
      const prefix = "vynn:lazy:start:";
      if (marker.startsWith(prefix)) {
        const id = marker.slice(prefix.length);
        const endMarker = "vynn:lazy:end:" + id;
        let rangeEnd = current.nextSibling;
        while (
          rangeEnd &&
          rangeEnd !== end &&
          !(rangeEnd.nodeType === 8 && (rangeEnd as Comment).data === endMarker)
        ) {
          rangeEnd = rangeEnd.nextSibling;
        }
        if (rangeEnd && rangeEnd !== end) {
          // A nested lazy instance has not resolved yet. Leave its server DOM
          // in place so that its own boundary can claim it independently.
          current = rangeEnd.nextSibling;
          continue;
        }
      }
    }

    const next = current.nextSibling;
    warnHydrationMismatch(
      "child",
      "no additional server-rendered node",
      describeHydrationNode(current),
      current,
    );
    parent.removeChild(current);
    current = next;
  }
}

function findCompilerAnchor(
  cursor: Node | null,
  marker: string,
): Comment | undefined {
  let current = cursor;
  while (current) {
    if (isCompilerAnchor(current)) {
      return (current as Comment).data === marker ? current as Comment : undefined;
    }
    current = current.nextSibling;
  }
  return undefined;
}

function hydrationAttributeKey(namespace: string | null, localName: string): string {
  return (namespace ?? "") + "\\u0000" + localName;
}

/**
 * Create the browser host for one render root. Hydration cursors and template
 * caches are scoped to this session, never shared as mutable global state.
 */
export function createDOMRenderHost(
  options: DOMRenderHostOptions = {},
): DOMRenderSession {
  const documentRef = options.document ?? globalThis.document;
  if (!documentRef) {
    throw new Error("[vynn/client]: A DOM Document is required to create a client host.");
  }

  let currentNamespace = HTML_NAMESPACE;
  let mountCommitted = false;
  let hydrationActive = false;
  let hydrationFinished = false;
  let pendingHydrationScopeCount = 0;
  let disposed = false;
  let activeCursor: HydrationCursor | undefined;
  let rootCursor: HydrationCursor | undefined;
  let hydrationRoot: Node | undefined;
  let activeHydrationBoundary: HydrationBoundary | undefined;
  let pendingHydrationBoundaries = new Map<string, HydrationBoundary>();
  const lazyHydrationAliases = new Map<string, string>();
  // An Owner-derived ID is not guaranteed to be identical between SSR and
  // the browser. Reserve each server range for one client lazy invocation so
  // unkeyed instances can claim ranges in the same render order.
  const claimedLazyHydrationBoundaries = new Set<string>();
  const afterHydrationTasks = new Set<AfterHydrationTask>();
  const deferredLazyRangeCleanups = new Set<() => void>();

  const isHydrationCursorActive = (): boolean =>
    hydrationActive ||
    (activeCursor !== undefined && pendingHydrationScopeCount > 0) ||
    (activeHydrationBoundary?.hydrating ?? false);
  let hydrationCheckScheduled = false;

  const rawHTML = new WeakSet<Element>();
  const slotCursors = new WeakMap<Node, HydrationCursor>();
  const pendingHydrationAttributes = new WeakMap<
    Element,
    Map<string, { namespace: string | null; localName: string; name: string }>
  >();
  const pendingHydrationAttributeElements = new Set<Element>();

  const claimHydrationAttribute = (
    element: Element,
    namespace: string | null,
    localName: string,
  ): void => {
    const pending = pendingHydrationAttributes.get(element);
    if (!pending) return;

    pending.delete(hydrationAttributeKey(namespace, localName));
    if (pending.size === 0) {
      pendingHydrationAttributes.delete(element);
      pendingHydrationAttributeElements.delete(element);
    }
  };

  const deferHydrationAttributeMismatch = (
    element: Element,
    attribute: Attr,
  ): void => {
    let pending = pendingHydrationAttributes.get(element);
    if (!pending) {
      pending = new Map();
      pendingHydrationAttributes.set(element, pending);
      pendingHydrationAttributeElements.add(element);
    }

    pending.set(hydrationAttributeKey(attribute.namespaceURI, attribute.localName), {
      namespace: attribute.namespaceURI,
      localName: attribute.localName,
      name: attribute.name,
    });
  };

  const flushHydrationAttributeMismatches = (): void => {
    for (const element of pendingHydrationAttributeElements) {
      const pending = pendingHydrationAttributes.get(element);
      if (!pending) continue;

      for (const attribute of pending.values()) {
        const current = attribute.namespace
          ? element.getAttributeNodeNS(attribute.namespace, attribute.localName)
          : element.getAttributeNode(attribute.name);
        if (!current) continue;

        warnHydrationMismatch(
          "attribute",
          describeHydrationAttribute(attribute.name, attribute.namespace, null),
          describeHydrationAttribute(attribute.name, attribute.namespace, current.value),
          element,
        );
        element.removeAttributeNode(current);
      }
    }

    pendingHydrationAttributeElements.clear();
  };
  const resourceValues = options.resourceValues;
  const resources: ResourceRuntimeAdapter | undefined = resourceValues
    ? {
        mode: "client",
        read(id) {
          if (!Object.prototype.hasOwnProperty.call(resourceValues, id)) {
            return { found: false, value: undefined };
          }
          const value = resourceValues[id];
          delete resourceValues[id];
          return { found: true, value };
        },
      }
    : undefined;

  const withCursor = <T>(cursor: HydrationCursor, callback: () => T): T => {
    const previous = activeCursor;
    activeCursor = cursor;
    try {
      return callback();
    } finally {
      activeCursor = previous;
    }
  };

  const withHydrationBoundary = <T>(
    boundary: HydrationBoundary,
    callback: () => T,
  ): T => {
    const previous = activeHydrationBoundary;
    activeHydrationBoundary = boundary;
    try {
      return callback();
    } finally {
      activeHydrationBoundary = previous;
    }
  };

  const isAfterHydrationTaskPending = (task: AfterHydrationTask): boolean => {
    if (!mountCommitted || hydrationActive) return true;
    if (task.placement === "after") return pendingHydrationBoundaries.size > 0;
    return task.boundary?.hydrating ?? false;
  };

  const invokeAfterHydrationTask = (task: AfterHydrationTask): void => {
    if (task.owner?.disposed || task.owner?.disposing || disposed) return;

    try {
      if (task.owner) runWithOwner(task.owner, task.callback);
      else task.callback();
    } catch (cause) {
      queueMicrotask(() => { throw cause; });
    }
  };

  const flushReadyAfterHydrationTasks = (): void => {
    for (const task of [...afterHydrationTasks]) {
      if (task.owner?.disposed || task.owner?.disposing) {
        afterHydrationTasks.delete(task);
        continue;
      }
      if (isAfterHydrationTaskPending(task)) continue;

      afterHydrationTasks.delete(task);
      invokeAfterHydrationTask(task);
    }
  };

  const scheduleAfterHydrationCheck = (): void => {
    if (
      hydrationCheckScheduled ||
      afterHydrationTasks.size === 0 ||
      !mountCommitted ||
      hydrationActive
    ) return;

    hydrationCheckScheduled = true;
    const run = (): void => {
      hydrationCheckScheduled = false;
      flushReadyAfterHydrationTasks();
    };

    if (typeof globalThis.requestAnimationFrame === "function") {
      globalThis.requestAnimationFrame(run);
    } else {
      queueMicrotask(run);
    }
  };

  const finishDeferredHydration = (): void => {
    if (!hydrationFinished || pendingHydrationScopeCount > 0 || disposed) return;

    // A lazy range can finish its component render before a nested list or
    // managed node range has resumed from an async read. Keep its SSR anchors
    // until every first-render claim scope has either completed or disposed.
    for (const cleanup of [...deferredLazyRangeCleanups]) cleanup();
    deferredLazyRangeCleanups.clear();
    flushHydrationAttributeMismatches();

    if (rootCursor) {
      removeUnexpectedNodesPreservingLazyRanges(
        rootCursor.parent,
        rootCursor.next,
        rootCursor.end,
      );
    }

    rootCursor = undefined;
    activeCursor = undefined;
    activeHydrationBoundary = undefined;
    scheduleAfterHydrationCheck();
  };

  const captureHydrationScope = (): HydrationScopeHandle | undefined => {
    if (!isHydrationCursorActive() || !activeCursor) return undefined;
    pendingHydrationScopeCount++;
    return {
      cursor: activeCursor,
      ...(activeHydrationBoundary ? { boundary: activeHydrationBoundary } : {}),
      released: false,
    };
  };

  const withHydrationScope = <T>(
    scope: HydrationScopeHandle | undefined,
    callback: () => T,
  ): T => {
    if (!scope || scope.released) return callback();
    return withCursor(scope.cursor, () =>
      scope.boundary
        ? withHydrationBoundary(scope.boundary, callback)
        : callback(),
    );
  };

  const releaseHydrationScope = (scope: HydrationScopeHandle | undefined): void => {
    if (!scope || scope.released) return;
    scope.released = true;
    pendingHydrationScopeCount = Math.max(0, pendingHydrationScopeCount - 1);
    finishDeferredHydration();
  };

  const afterHydration = (
    callback: () => void,
    placement: "current" | "after" = "current",
  ): void => {
    const task: AfterHydrationTask = {
      callback,
      owner: getOwner(),
      placement,
      ...(placement === "current" && activeHydrationBoundary
        ? { boundary: activeHydrationBoundary }
        : {}),
    };

    if (!isAfterHydrationTaskPending(task)) {
      // Client-side navigation has no hydration barrier, but mount callbacks
      // still run after the DOM-producing render stack has completed.
      queueMicrotask(() => invokeAfterHydrationTask(task));
      return;
    }

    afterHydrationTasks.add(task);
    scheduleAfterHydrationCheck();
  };

  const hydrateExpectedChildren = (expected: Element, actual: Element): void => {
    const hasRawHTML = actual.hasAttribute("data-vynn-raw-html");
    if (hasRawHTML) {
      rawHTML.add(actual);
      actual.removeAttribute("data-vynn-raw-html");
    }

    const expectedAttributes = new Set<string>();
    for (const attribute of Array.from(expected.attributes)) {
      expectedAttributes.add(hydrationAttributeKey(attribute.namespaceURI, attribute.localName));
      const current = attribute.namespaceURI
        ? actual.getAttributeNS(attribute.namespaceURI, attribute.localName)
        : actual.getAttribute(attribute.name);
      if (current !== attribute.value) {
        warnHydrationMismatch(
          "attribute",
          describeHydrationAttribute(attribute.name, attribute.namespaceURI, attribute.value),
          describeHydrationAttribute(attribute.name, attribute.namespaceURI, current),
          actual,
        );
        if (attribute.namespaceURI) {
          actual.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value);
        } else {
          actual.setAttribute(attribute.name, attribute.value);
        }
      }
    }

    for (const attribute of Array.from(actual.attributes)) {
      if (attribute.name === "data-vynn-raw-html") continue;
      if (expectedAttributes.has(hydrationAttributeKey(attribute.namespaceURI, attribute.localName))) {
        continue;
      }
      // SSR serializes dynamic form properties as attributes. Their values
      // are applied by the client property binding after the template is
      // claimed, so do not report or erase the server's initial form state.
      if (isFormStateAttribute(actual, attribute.localName)) continue;
      // Dynamic JSX attributes are emitted by SSR but are absent from the
      // static template string. Give the client binding a chance to claim them
      // before treating them as genuinely stale server markup.
      deferHydrationAttributeMismatch(actual, attribute);
    }

    // Raw HTML and head resources are opaque to template reconciliation.
    // The html property effect will retain or replace raw HTML after hydration.
    if (hasRawHTML || actual.localName === "head") return;

    let cursor: Node | null = actual.firstChild;

    for (const expectedNode of Array.from(expected.childNodes)) {
      if (expectedNode.nodeType === 8 && isCompilerAnchor(expectedNode)) {
        const marker = (expectedNode as Comment).data;
        const anchor = findCompilerAnchor(cursor, marker);

        if (anchor) {
          slotCursors.set(anchor, {
            parent: actual,
            next: cursor,
            end: anchor,
          });
          cursor = anchor.nextSibling;
        } else {
          const inserted = expectedNode.cloneNode(true);
          actual.insertBefore(inserted, cursor);
          slotCursors.set(inserted, {
            parent: actual,
            next: inserted.nextSibling,
            end: inserted,
          });
          cursor = inserted.nextSibling;
        }
        continue;
      }

      const matches = (node: Node): boolean => {
        if (expectedNode.nodeType === 3) return node.nodeType === 3;
        if (expectedNode.nodeType === 1) {
          return isCompatibleElement(expectedNode as Element, node);
        }
        if (expectedNode.nodeType === 8) {
          return node.nodeType === 8 &&
            (node as Comment).data === (expectedNode as Comment).data;
        }
        return false;
      };

      const match = findHydrationMatch(cursor, null, matches);
      const candidate = match ?? findHydrationCandidate(cursor, null);
      let claimed: Node;

      if (match) {
        removeUnexpectedNodes(actual, cursor, match);
        claimed = match;
      } else {
        claimed = expectedNode.cloneNode(true);
        actual.insertBefore(claimed, cursor);
        if (expectedNode.nodeType === 1) {
          warnHydrationMismatch(
            "element",
            describeHydrationNode(expectedNode),
            candidate ? describeHydrationNode(candidate) : "no compatible server-rendered node",
            candidate ?? actual,
          );
        } else if (expectedNode.nodeType === 3) {
          warnHydrationMismatch(
            "text",
            describeHydrationNode(expectedNode),
            candidate ? describeHydrationNode(candidate) : "no server-rendered text node",
            candidate ?? actual,
          );
        }
      }

      if (expectedNode.nodeType === 3 && claimed.nodeType === 3) {
        const expectedText = expectedNode.nodeValue ?? "";
        const actualText = claimed as Text;
        if (actualText.data !== expectedText) {
          warnHydrationMismatch("text", expectedText, actualText.data, actualText);
          actualText.data = expectedText;
        }
      } else if (expectedNode.nodeType === 1 && claimed.nodeType === 1) {
        hydrateExpectedChildren(expectedNode as Element, claimed as Element);
      }

      cursor = claimed.nextSibling;
    }

    removeUnexpectedNodes(actual, cursor, null);
  };

  const hydrateTemplateRoot = (
    expected: Element,
    cursor: HydrationCursor,
  ): Element => {
    const match = findHydrationMatch(
      cursor.next,
      cursor.end,
      node => isCompatibleElement(expected, node),
    ) as Element | undefined;

    if (!match) {
      const candidate = findHydrationCandidate(cursor.next, cursor.end);
      const created = expected.cloneNode(true) as Element;
      cursor.parent.insertBefore(created, cursor.next === cursor.end ? cursor.end : cursor.next);
      warnHydrationMismatch(
        "element",
        describeHydrationNode(expected),
        candidate ? describeHydrationNode(candidate) : "no compatible server-rendered root node",
        candidate ?? cursor.parent,
      );
      hydrateExpectedChildren(expected, created);
      cursor.next = created.nextSibling;
      return created;
    }

    removeUnexpectedNodes(cursor.parent, cursor.next, match);
    hydrateExpectedChildren(expected, match);
    cursor.next = match.nextSibling;
    return match;
  };

  const createTemplateFactory = (
    markup: string,
    namespace: string,
  ): (() => Element) => {
    const cache = getTemplateCache(documentRef);
    const key = namespace + "\u0000" + markup;
    let template = cache.get(key);
    if (!template) {
      template = parseTemplateRoot(documentRef, markup, namespace);
      cache.set(key, template);
    }

    return () => {
      const expected = template!.cloneNode(true) as Element;
      if (isHydrationCursorActive() && activeCursor) {
        return hydrateTemplateRoot(expected, activeCursor);
      }
      return expected;
    };
  };

  const hydration: RenderHydrationOperations = {
    isActive() {
      return isHydrationCursorActive() && activeCursor !== undefined;
    },
    begin(root: RenderNode) {
      if (disposed) {
        throw new Error("[vynn/client]: Cannot begin hydration on a disposed host.");
      }
      const parent = asNode(root);
      hydrationActive = true;
      hydrationFinished = false;
      pendingHydrationScopeCount = 0;
      deferredLazyRangeCleanups.clear();
      hydrationRoot = parent;
      pendingHydrationBoundaries = collectLazyHydrationBoundaries(parent);
      activeHydrationBoundary = undefined;
      // Keep the document type declaration outside the authored <html> tree.
      const firstChild = parent.nodeType === 9
        ? (parent as Document).documentElement
        : parent.firstChild;
      rootCursor = {
        parent,
        next: firstChild,
        end: null,
      };
      activeCursor = rootCursor;
    },
    withSlot<T>(anchor: RenderNode, callback: () => T): T {
      if (!isHydrationCursorActive() || !activeCursor) return callback();
      const anchorNode = asNode(anchor);
      const cursor = slotCursors.get(anchorNode) ?? {
        parent: anchorNode.parentNode ?? documentRef,
        next: anchorNode.parentNode?.firstChild ?? null,
        end: anchorNode,
      };
      return withCursor(cursor, () => callback());
    },
    captureScope() {
      return captureHydrationScope();
    },
    withScope<T>(scope: HydrationRenderScope | undefined, callback: () => T): T {
      return withHydrationScope(scope as HydrationScopeHandle | undefined, callback);
    },
    releaseScope(scope: HydrationRenderScope | undefined) {
      releaseHydrationScope(scope as HydrationScopeHandle | undefined);
    },
    beginAttempt() {
      const cursor = activeCursor;
      const next = cursor?.next ?? null;
      return () => {
        if (cursor) cursor.next = next;
      };
    },
    withLazyRange<T>(id: string, callback: () => T): T {
      // Owner-derived invocation suffixes can differ between server and
      // client trees. Prefer an exact ID, then a stable module key, and finally
      // pair unkeyed ranges by their SSR render order. The reverse claim set
      // prevents a suspended invocation from stealing the same range twice.
      const isAvailable = (candidateID: string, boundary: HydrationBoundary): boolean =>
        boundary.hydrating && !claimedLazyHydrationBoundaries.has(candidateID);

      let rangeID = lazyHydrationAliases.get(id);
      if (!rangeID) {
        const exactBoundary = pendingHydrationBoundaries.get(id);
        if (exactBoundary && isAvailable(id, exactBoundary)) {
          rangeID = id;
        }
      }

      const modulePrefix = id.startsWith("module:")
        ? id.slice(0, id.lastIndexOf(":") + 1)
        : undefined;
      if (!rangeID && modulePrefix) {
        for (const [candidateID, boundary] of pendingHydrationBoundaries) {
          if (isAvailable(candidateID, boundary) && candidateID.startsWith(modulePrefix)) {
            rangeID = candidateID;
            break;
          }
        }
      }

      // Older server builds and user-created lazy() declarations may only
      // have Owner-derived IDs. Their corresponding client IDs are not stable
      // across the two Owner trees, so claim the next unclaimed SSR boundary.
      if (!rangeID) {
        for (const [candidateID, boundary] of pendingHydrationBoundaries) {
          if (isAvailable(candidateID, boundary)) {
            rangeID = candidateID;
            break;
          }
        }
      }

      if (rangeID) {
        lazyHydrationAliases.set(id, rangeID);
        claimedLazyHydrationBoundaries.add(rangeID);
      }
      const markerID = rangeID ?? id;
      const startMarker = "vynn:lazy:start:" + markerID;
      const endMarker = "vynn:lazy:end:" + markerID;
      const findComment = (root: Node, marker: string): Comment | undefined => {
        const pending: Node[] = [root];
        while (pending.length > 0) {
          const node = pending.pop()!;
          if (node.nodeType === 8 && (node as Comment).data === marker) {
            return node as Comment;
          }
          for (let child = node.lastChild; child; child = child.previousSibling) {
            pending.push(child);
          }
        }
        return undefined;
      };

      let start: Comment | undefined;
      let end: Comment | undefined;
      const searchRoots = [
        activeCursor?.parent,
        hydrationRoot,
        documentRef,
      ].filter((root, index, roots): root is Node =>
        root !== undefined && roots.indexOf(root) === index,
      );
      for (const root of searchRoots) {
        start = findComment(root, startMarker);
        if (start) break;
      }

      // Lazy ranges are emitted as sibling-bounded ranges. Searching from the
      // opening marker guarantees that the close marker belongs to the same
      // parent even when nested lazy ranges are present in descendant trees.
      let sibling = start?.nextSibling ?? null;
      while (sibling) {
        if (sibling.nodeType === 8 && (sibling as Comment).data === endMarker) {
          end = sibling as Comment;
          break;
        }
        sibling = sibling.nextSibling;
      }

      const previousCursor = activeCursor;
      const boundary = pendingHydrationBoundaries.get(markerID) ?? {
        id: markerID,
        hydrating: false,
      };

      if (start && end && start.parentNode && start.parentNode === end.parentNode) {
        const parent = start.parentNode;
        const cursor: HydrationCursor = {
          parent,
          next: start.nextSibling,
          end,
        };
        const result = withCursor(cursor, () =>
          withHydrationBoundary(boundary, callback),
        );

        const afterRange = end.nextSibling;
        if (previousCursor?.parent === parent) {
          // The enclosing cursor can move past the lazy range immediately,
          // while this range's own claim cursor remains alive for async rows.
          previousCursor.next = afterRange;
        }

        const finalizeRange = (): void => {
          if (!boundary.hydrating) return;
          removeUnexpectedNodesPreservingLazyRanges(parent, cursor.next, end);
          if (start.parentNode === parent) parent.removeChild(start);
          if (end.parentNode === parent) parent.removeChild(end);
          boundary.hydrating = false;
          pendingHydrationBoundaries.delete(markerID);
          scheduleAfterHydrationCheck();
        };

        if (pendingHydrationScopeCount > 0) {
          deferredLazyRangeCleanups.add(finalizeRange);
        } else {
          finalizeRange();
        }

        return result;
      }

      // A lazy component with no server range must render into an isolated
      // fragment. Reusing the surrounding cursor could accidentally claim a
      // same-shaped sibling that belongs to another component.
      if (hydrationActive) {
        const fragment = documentRef.createDocumentFragment();
        const cursor: HydrationCursor = {
          parent: fragment,
          next: null,
          end: null,
        };
        return withCursor(cursor, () =>
          withHydrationBoundary(boundary, callback),
        );
      }

      return withHydrationBoundary(boundary, callback);
    },
    finish() {
      // The root callback only marks the end of the synchronous pass. Pending
      // $for/$nodes attempts still own claim cursors and may resume after
      // resources settle, just as the legacy renderer kept unclaimed SSR nodes
      // until its element/text queues were exhausted.
      hydrationActive = false;
      hydrationFinished = true;
      activeCursor = undefined;
      activeHydrationBoundary = undefined;
      mountCommitted = true;
      finishDeferredHydration();
      scheduleAfterHydrationCheck();
    },
  };

  const host: RenderHost = {
    platform: "client",
    ...(resources ? { resources } : {}),
    hydration,
    async: {
      createBoundary(
        fallback,
        children,
        promises,
        fallbackOwner,
        suspense = false,
        _renderErrorFallback,
        initialContent?: InitialAsyncContent,
      ) {
        const boundaryOwner = getOwner();
        if (!boundaryOwner) {
          throw new Error("[vynn/client]: An async boundary requires an active Owner.");
        }
        if (fallbackOwner && fallbackOwner.parent !== boundaryOwner) {
          throw new Error("[vynn/client]: An async boundary fallback Owner must be a direct child of its boundary Owner.");
        }

        // Await may not resolve its children until after the root hydration
        // callback has ended (for example, when a lazy module finishes loading).
        // Keep the containing slot's claim cursor for that later render.
        let hydrationScope = initialContent ? undefined : hydration.captureScope();
        const releaseHydrationScope = (): void => {
          hydration.releaseScope(hydrationScope);
          hydrationScope = undefined;
        };

        const fragment = documentRef.createDocumentFragment();
        const start = documentRef.createComment("vynn:async:start");
        const end = documentRef.createComment("vynn:async:end");
        fragment.append(start);
        for (const node of fallback) fragment.append(asNode(node));
        fragment.append(end);

        let disposed = false;
        let generation = 0;
        let contentOwner: Owner | undefined;
        let contentNodes: RenderNode[] = [];
        let hasContent = false;
        let fallbackVisible = true;
        let initialPending = true;
        const contentParking = documentRef.createDocumentFragment();
        const fallbackParking = documentRef.createDocumentFragment();
        const pendingPromises = new Set<Promise<unknown>>();

        const clearRange = (parent: Node): void => {
          let current = start.nextSibling;
          while (current && current !== end) {
            const next = current.nextSibling;
            parent.removeChild(current);
            current = next;
          }
        };

        const parkRangeContent = (): void => {
          let current = start.nextSibling;
          while (current && current !== end) {
            const next = current.nextSibling;
            contentParking.append(current);
            current = next;
          }
        };

        const restoreParkedContent = (parent: Node): void => {
          while (contentParking.firstChild) {
            parent.insertBefore(contentParking.firstChild, end);
          }
        };

        const moveNodes = (
          nodes: readonly RenderNode[],
          target: DocumentFragment,
        ): void => {
          for (const node of nodes) target.append(asNode(node));
        };

        const showFallback = (): void => {
          if (disposed || !hasContent || fallbackVisible) return;
          const parent = end.parentNode;
          if (!parent || start.parentNode !== parent) return;

          parkRangeContent();
          for (const node of fallback) parent.insertBefore(asNode(node), end);
          fallbackVisible = true;
        };

        const restoreContent = (): void => {
          if (disposed || !hasContent || !fallbackVisible) return;
          const parent = end.parentNode;
          if (!parent || start.parentNode !== parent) return;

          moveNodes(fallback, fallbackParking);
          clearRange(parent);
          restoreParkedContent(parent);
          fallbackVisible = false;

          if (!suspense && fallbackOwner && !fallbackOwner.disposed && !fallbackOwner.disposing) {
            disposeOwner(fallbackOwner);
          }
        };

        const settlePendingPromise = (promise: Promise<unknown>): void => {
          if (disposed) return;
          pendingPromises.delete(promise);
          if (pendingPromises.size === 0 && hasContent) {
            initialPending = false;
            restoreContent();
          }
        };

        const observePendingPromise = (promise: Promise<unknown>): void => {
          if (pendingPromises.has(promise)) return;
          pendingPromises.add(promise);
          void Promise.resolve(promise).then(
            () => settlePendingPromise(promise),
            () => settlePendingPromise(promise),
          );
        };

        const handlePending = (promise: Promise<unknown>): void => {
          if (disposed || (!initialPending && !suspense) || pendingPromises.has(promise)) return;
          observePendingPromise(promise);
          showFallback();
        };

        // Keep the Owner-context handler active while the initial tree resolves.
        // Nested Await instances install their own handler and remain isolated.
        runWithOwner(boundaryOwner, () => enterAsyncBoundary(handlePending));

        const renderChildren = (): void => {
          if (disposed) return;

          const candidateOwner = createOwner(boundaryOwner);
          const pending = new Set<Promise<unknown>>();
          let nodes: RenderNode[];
          let escapedPendingRead = false;

          try {
            const resolve = () => runWithOwner(candidateOwner, () => {
              const restore = enterAsyncBoundary(promise => {
                pending.add(promise);
                handlePending(promise);
              });
              try {
                return host.resolveChildren(children);
              } finally {
                restore();
              }
            });
            nodes = hydrationScope
              ? hydration.withScope(hydrationScope, resolve)
              : resolve();
          } catch (cause) {
            if (cause instanceof NotReadyError) {
              pending.add(cause.promise);
              escapedPendingRead = true;
              handlePending(cause.promise);
              nodes = [];
            } else {
              releaseHydrationScope();
              disposeOwner(candidateOwner);
              reportOwnerError(boundaryOwner, cause);
              return;
            }
          }

          // Managed child ranges retry themselves. Keep their completed tree
          // and its Owner alive while the boundary continues showing fallback.
          if (pending.size > 0 && escapedPendingRead) {
            disposeOwner(candidateOwner);
            const currentGeneration = ++generation;
            void Promise.allSettled([...pending]).then(() => {
              if (!disposed && currentGeneration === generation) renderChildren();
            }).catch(cause => reportOwnerError(boundaryOwner, cause));
            return;
          }

          if (disposed) {
            releaseHydrationScope();
            disposeOwner(candidateOwner);
            return;
          }

          const parent = end.parentNode;
          if (!parent || start.parentNode !== parent) {
            releaseHydrationScope();
            disposeOwner(candidateOwner);
            return;
          }

          if (contentOwner && !contentOwner.disposed && !contentOwner.disposing) {
            disposeOwner(contentOwner);
          }
          contentParking.replaceChildren();

          if (pendingPromises.size > 0 && initialPending) {
            contentOwner = candidateOwner;
            contentNodes = nodes;
            hasContent = true;
            fallbackVisible = true;
            moveNodes(contentNodes, contentParking);
            releaseHydrationScope();
            return;
          }

          moveNodes(fallback, fallbackParking);
          if (!suspense && fallbackOwner && !fallbackOwner.disposed && !fallbackOwner.disposing) {
            disposeOwner(fallbackOwner);
          }

          clearRange(parent);
          for (const node of nodes) parent.insertBefore(asNode(node), end);
          contentOwner = candidateOwner;
          contentNodes = nodes;
          hasContent = true;
          fallbackVisible = false;
          initialPending = false;
          releaseHydrationScope();

          if (pendingPromises.size > 0) showFallback();
        };

        onDestroy(() => {
          disposed = true;
          generation++;
          pendingPromises.clear();
          releaseHydrationScope();

          const parent = end.parentNode;
          if (parent && start.parentNode === parent) {
            clearRange(parent);
            parent.removeChild(start);
            parent.removeChild(end);
          }

          contentParking.replaceChildren();
          fallbackParking.replaceChildren();
        });

        if (initialContent) {
          contentOwner = initialContent.owner;
          contentNodes = [...initialContent.nodes];
          hasContent = true;
          fallbackVisible = true;
          moveNodes(contentNodes, contentParking);
          for (const promise of promises) observePendingPromise(promise);
        } else if (promises.length === 0) {
          renderChildren();
        } else {
          const initialGeneration = ++generation;
          void Promise.allSettled(promises).then(() => {
            if (!disposed && initialGeneration === generation) renderChildren();
          }).catch(cause => reportOwnerError(boundaryOwner, cause));
        }

        return fragment;
      },
    },

    nodes: {
      isNode(value: unknown): value is RenderNode {
        return typeof value === "object" &&
          value !== null &&
          typeof (value as Node).nodeType === "number" &&
          typeof (value as Node).cloneNode === "function";
      },
      kind(value) {
        switch (asNode(value).nodeType) {
          case 1: return "element";
          case 3: return "text";
          case 8: return "comment";
          case 11: return "fragment";
          default: return "other";
        }
      },
      createElement(tagName, namespace) {
        const expected = documentRef.createElementNS(namespace, tagName);
        if (!isHydrationCursorActive() || !activeCursor) return expected;

        const match = findNextNode(
          activeCursor.next,
          activeCursor.end,
          node => isCompatibleElement(expected, node),
        ) as Element | undefined;
        if (match) {
          removeUnexpectedNodesPreservingLazyRanges(activeCursor.parent, activeCursor.next, match);
          activeCursor.next = match.nextSibling;
          return match;
        }

        activeCursor.parent.insertBefore(
          expected,
          activeCursor.next === activeCursor.end ? activeCursor.end : activeCursor.next,
        );
        activeCursor.next = expected.nextSibling;
        return expected;
      },
      createText(value) {
        if (isHydrationCursorActive() && activeCursor) {
          if (value === "") {
            const emptyMarker = findNextNode(
              activeCursor.next,
              activeCursor.end,
              node => node.nodeType === 8 && (node as Comment).data === "$0",
            );
            if (emptyMarker) {
              const emptyText = documentRef.createTextNode("");
              emptyMarker.parentNode?.replaceChild(emptyText, emptyMarker);
              activeCursor.next = emptyText.nextSibling;
              return emptyText;
            }
          }

          const existing = findHydrationMatch(
            activeCursor.next,
            activeCursor.end,
            node => node.nodeType === 3,
          ) as Text | undefined;

          if (existing) {
            removeUnexpectedNodes(activeCursor.parent, activeCursor.next, existing);
            if (existing.data !== value) {
              console.warn(
                "[Vynn] Hydration mismatch: expected text " +
                  JSON.stringify(value) +
                  ", received " +
                  JSON.stringify(existing.data) +
                  ".",
                existing,
              );
              existing.data = value;
            }
            activeCursor.next = existing.nextSibling;
            return existing;
          }

          const created = documentRef.createTextNode(value);
          activeCursor.parent.insertBefore(
            created,
            activeCursor.next === activeCursor.end ? activeCursor.end : activeCursor.next,
          );
          activeCursor.next = created.nextSibling;
          return created;
        }
        return documentRef.createTextNode(value);
      },
      createComment(value) {
        return documentRef.createComment(value);
      },
      createFragment() {
        return documentRef.createDocumentFragment();
      },
      parent(value) {
        return asNode(value).parentNode;
      },
      firstChild(value) {
        return asNode(value).firstChild;
      },
      nextSibling(value) {
        return asNode(value).nextSibling;
      },
      insertBefore(parent, child, before) {
        asNode(parent).insertBefore(asNode(child), before === null ? null : asNode(before));
      },
      remove(value) {
        const node = asNode(value);
        node.parentNode?.removeChild(node);
      },
      text(value) {
        return asNode(value).textContent ?? "";
      },
      commentData(value) {
        const node = asNode(value);
        return node.nodeType === 8 ? (node as Comment).data : null;
      },
      setText(value, next) {
        const node = asNode(value);
        if (node.nodeType === 3 || node.nodeType === 8) node.nodeValue = next;
        else node.textContent = next;
      },
      elementName(value) {
        return asElement(value).localName;
      },
      namespace(value) {
        const node = asNode(value);
        return node.nodeType === 1 ? (node as Element).namespaceURI : null;
      },
    },

    templates: {
      createStatic(markup, namespace) {
        return createTemplateFactory(markup, namespace);
      },
      createDynamic(markup, namespace) {
        return createTemplateFactory(markup, namespace);
      },
      child(parent) {
        const first = asElement(parent).firstChild;
        if (!first) {
          throw new Error("[vynn/client]: Compiled template has no first child.");
        }
        return first;
      },
      sibling(value, count) {
        let current: Node | null = asNode(value);
        for (let index = 0; index < count; index++) {
          current = current?.nextSibling ?? null;
        }
        if (!current) {
          throw new Error("[vynn/client]: Compiled template sibling is out of range.");
        }
        return current;
      },
      claimAnchor(parent, id) {
        const expected = templateAnchorMarker(id);
        let current = asElement(parent).firstChild;
        while (current) {
          if (current.nodeType === 8 && (current as Comment).data === expected) return current;
          current = current.nextSibling;
        }
        throw new Error(
          "[vynn/client]: Missing compiler slot anchor " + JSON.stringify(expected) + ".",
        );
      },
      finish() {},
    },

    attributes: {
      hasRawHTMLContent(element) {
        return rawHTML.has(asElement(element));
      },
      setAttribute(element, name, value) {
        const target = asElement(element);
        if (name.startsWith("xlink:")) {
          const localName = name.slice("xlink:".length);
          claimHydrationAttribute(target, XLINK_NAMESPACE, localName);
          target.setAttributeNS(XLINK_NAMESPACE, name, value);
        } else if (name.startsWith("xml:")) {
          const localName = name.slice("xml:".length);
          claimHydrationAttribute(target, XML_NAMESPACE, localName);
          target.setAttributeNS(XML_NAMESPACE, name, value);
        } else if (name === "xmlns" || name.startsWith("xmlns:")) {
          const localName = name === "xmlns" ? "xmlns" : name.slice("xmlns:".length);
          claimHydrationAttribute(target, XMLNS_NAMESPACE, localName);
          target.setAttributeNS(XMLNS_NAMESPACE, name, value);
        } else {
          const localName = target.namespaceURI === HTML_NAMESPACE ? name.toLowerCase() : name;
          claimHydrationAttribute(target, null, localName);
          target.setAttribute(name, value);
        }
      },
      removeAttribute(element, name) {
        const target = asElement(element);
        if (name.startsWith("xlink:")) {
          const localName = name.slice("xlink:".length);
          claimHydrationAttribute(target, XLINK_NAMESPACE, localName);
          target.removeAttributeNS(XLINK_NAMESPACE, localName);
        } else if (name.startsWith("xml:")) {
          const localName = name.slice("xml:".length);
          claimHydrationAttribute(target, XML_NAMESPACE, localName);
          target.removeAttributeNS(XML_NAMESPACE, localName);
        } else if (name.startsWith("xmlns:")) {
          const localName = name.slice("xmlns:".length);
          claimHydrationAttribute(target, XMLNS_NAMESPACE, localName);
          target.removeAttributeNS(XMLNS_NAMESPACE, localName);
        } else {
          const localName = target.namespaceURI === HTML_NAMESPACE ? name.toLowerCase() : name;
          claimHydrationAttribute(target, null, localName);
          target.removeAttribute(name);
        }
      },
      setProperty(element, name, value) {
        const target = asElement(element) as unknown as Record<string, unknown>;
        if (name === "innerHTML") {
          if (value === null || value === undefined) {
            rawHTML.delete(asElement(element));
            target.innerHTML = "";
          } else {
            rawHTML.add(asElement(element));
            const html = String(value);
            if (target.innerHTML !== html) target.innerHTML = html;
          }
          return;
        }
        Reflect.set(target, name, value);
      },
    },

    events: {
      listen(element, eventName, handler, capture = false) {
        const target = asElement(element);
        const listener: EventListener = event => handler(event);
        target.addEventListener(eventName, listener, capture);
        return () => target.removeEventListener(eventName, listener, capture);
      },
    },

    namespace: {
      current() {
        return currentNamespace;
      },
      element(tagName) {
        return tagName.toLowerCase() === "svg" ? SVG_NAMESPACE : currentNamespace;
      },
      child(parentNamespace, parentTag, childTag) {
        const parent = parentTag.toLowerCase();
        const child = childTag?.toLowerCase();
        if (child === "svg") return SVG_NAMESPACE;
        if (parentNamespace === SVG_NAMESPACE && parent === "foreignobject") {
          return HTML_NAMESPACE;
        }
        return parentNamespace || HTML_NAMESPACE;
      },
      with<T>(namespace: string, callback: () => T): T {
        const previous = currentNamespace;
        currentNamespace = namespace;
        try {
          return callback();
        } finally {
          currentNamespace = previous;
        }
      },
    },

    lifecycle: {
      isHydrating() {
        return hydrationActive || pendingHydrationBoundaries.size > 0;
      },
      afterHydration,
    },

    resolveChildren(callback) {
      const output: RenderNode[] = [];
      const visit = (value: unknown): void => {
        if (value === null || value === undefined || typeof value === "boolean") return;
        if (typeof value === "string" || typeof value === "number") {
          output.push(host.nodes.createText(String(value)));
          return;
        }
        if (typeof value === "function") {
          visit((value as () => unknown)());
          return;
        }
        if (Array.isArray(value)) {
          for (const child of value) visit(child);
          return;
        }
        if (host.nodes.isNode(value)) {
          output.push(value);
          return;
        }
        throw new TypeError("[vynn/client]: A rendered child must be a DOM node, primitive, accessor, or array.");
      };
      visit(callback());
      return output;
    },
  };

  return {
    host,
    commit() {
      if (disposed || mountCommitted || hydrationActive) return;
      mountCommitted = true;
      flushReadyAfterHydrationTasks();
    },
    beginHydration(root) {
      hydration.begin(root);
    },
    finishHydration() {
      hydration.finish();
    },
    dispose() {
      disposed = true;
      hydrationActive = false;
      hydrationFinished = false;
      pendingHydrationScopeCount = 0;
      deferredLazyRangeCleanups.clear();
      activeCursor = undefined;
      rootCursor = undefined;
      hydrationRoot = undefined;
      activeHydrationBoundary = undefined;
      pendingHydrationBoundaries.clear();
      lazyHydrationAliases.clear();
      claimedLazyHydrationBoundaries.clear();
      afterHydrationTasks.clear();
      pendingHydrationAttributeElements.clear();
      hydrationCheckScheduled = false;
    },
  };
}
