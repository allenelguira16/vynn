import {
  claimHydrationText,
  isHydrationClaimActive,
  isHydrating,
  synchronizeHydrationText,
} from "../client/hydration-runtime";
import { getErrorBoundary } from "../context/error-boundary";

import { JSX } from "../jsx-runtime";
import { getOwner, runWithOwner } from "@vynn/reactivity";
import { NotReadyError } from "@vynn/reactivity";
import { getCurrentDOMNamespace, getElementNamespace, withDOMNamespace } from "./namespace";
import { getRenderHostOrUndefined } from "../host";

/**
 * Base class for every server-rendering node.
 *
 * Node classes provide runtime identity to the SSR renderers without relying
 * on reserved string tags or structural property checks.
 */
export abstract class SSR_NODE {
  parent: SSR_ELEMENT | null = null;

  get nextSibling(): SSR_NODE | null {
    if (!this.parent) return null;

    const index = this.parent.children.indexOf(this);
    return index === -1 ? null : (this.parent.children[index + 1] ?? null);
  }

  get previousSibling(): SSR_NODE | null {
    if (!this.parent) return null;

    const index = this.parent.children.indexOf(this);
    return index <= 0 ? null : (this.parent.children[index - 1] ?? null);
  }
}

/** A server-side representation of an HTML or SVG element. */
export class SSR_ELEMENT extends SSR_NODE {
  children: SSR_NODE[] = [];
  attributes: Record<string, string> = {};

  get firstChild(): SSR_NODE | null {
    return this.children[0] ?? null;
  }

  get lastChild(): SSR_NODE | null {
    return this.children.at(-1) ?? null;
  }
  innerHTML?: string;
  namespaceURI: string;

  constructor(public type: string) {
    super();
    this.namespaceURI = getElementNamespace(type);
  }

  insertBefore(child: SSR_NODE, before: SSR_NODE | null): void {
    if (child === before) return;

    if (child.parent) {
      child.parent.removeChild(child);
    }

    if (before === null) {
      this.children.push(child);
      child.parent = this;
      return;
    }

    const index = this.children.indexOf(before);

    if (index === -1) {
      throw new Error("The reference node is not a child of this node.");
    }

    this.children.splice(index, 0, child);
    child.parent = this;
  }

  appendChild(child: SSR_NODE): void {
    this.insertBefore(child, null);
  }

  removeChild(child: SSR_NODE): void {
    const index = this.children.indexOf(child);

    if (index === -1) return;

    this.children.splice(index, 1);
    child.parent = null;
  }
}

/** A server-side text node. */
export class SSR_TEXT extends SSR_NODE {
  constructor(public value: string) {
    super();
  }
}

/** A server-side comment node. */
export class SSR_COMMENT extends SSR_NODE {
  constructor(public value: string) {
    super();
  }
}

type SSRErrorBoundaryHandler = (error: Error) => SSR_ERROR_BOUNDARY | void;

/**
 * Shared representation for SSR work that can resolve asynchronously.
 * The children callback is always executed with its captured owner and
 * DOM namespace, including when it is retried later.
 */
export abstract class SSR_PENDING extends SSR_NODE {
  readonly children: () => SSR_NODE[];
  readonly promises: Promise<unknown>[];

  protected constructor(
    children: () => SSR_NODE[],
    promises: Promise<unknown>[],
    public errorBoundary?: SSRErrorBoundaryHandler,
  ) {
    super();
    this.children = captureSSRRender(children);
    this.promises = promises;
  }
}

/** An asynchronous boundary with fallback content. */
export class SSR_ASYNC extends SSR_PENDING {
  readonly fallback: () => SSR_NODE[];

  constructor(
    fallback: () => SSR_NODE[],
    children: () => SSR_NODE[],
    promises: Promise<unknown>[],
    errorBoundary?: SSRErrorBoundaryHandler,
  ) {
    super(children, promises, errorBoundary);
    this.fallback = captureSSRRender(fallback);
  }
}

/** Deferred SSR work, optionally required to finish before rendering. */
export class SSR_DEFERRED extends SSR_PENDING {
  constructor(
    children: () => SSR_NODE[],
    promises: Promise<unknown>[],
    public blocking: boolean,
    errorBoundary?: SSRErrorBoundaryHandler,
  ) {
    super(children, promises, errorBoundary);
  }
}

/** An SSR error boundary whose children are rendered under its captured context. */
export class SSR_ERROR_BOUNDARY extends SSR_NODE {
  readonly id: number;
  readonly children: () => SSR_NODE[];
  readonly fallback: () => SSR_NODE[];
  private resolvedChildren?: SSR_NODE[];
  error?: Error;
  readonly errorBoundary?: SSRErrorBoundaryHandler;

  constructor(
    id: number,
    fallback: () => SSR_NODE[],
    children: () => SSR_NODE[],
    error?: Error,
    errorBoundary?: SSRErrorBoundaryHandler,
  ) {
    super();
    this.id = id;
    this.fallback = captureSSRRender(fallback);
    this.children = captureSSRRender(() => this.resolvedChildren ?? children());
    this.error = error;
    this.errorBoundary = errorBoundary;
  }

  setChildren(children: SSR_NODE[]): void {
    this.resolvedChildren = children;
  }
}

/**
 * Captures the current owner and DOM namespace for work that may run after
 * the current synchronous render stack has completed.
 */
function captureSSRRender(render: () => SSR_NODE[]): () => SSR_NODE[] {
  const owner = getOwner();
  const namespace = getCurrentDOMNamespace();
  return () => runWithOwner(owner, () => withDOMNamespace(namespace, render));
}

export function createSSRErrorBoundary(
  id: number,
  fallback: () => SSR_NODE[],
  children: () => SSR_NODE[],
  error?: Error,
  errorBoundary?: SSRErrorBoundaryHandler,
): SSR_ERROR_BOUNDARY {
  return new SSR_ERROR_BOUNDARY(id, fallback, children, error, errorBoundary);
}

export function createSSRNode(type: string): SSR_ELEMENT {
  return new SSR_ELEMENT(type);
}

export function createSSRText(value: string): SSR_TEXT {
  return new SSR_TEXT(value);
}

export function createSSRComment(value: string): SSR_COMMENT {
  return new SSR_COMMENT(value);
}

export function createSSRAsync(
  fallback: () => SSR_NODE[],
  children: () => SSR_NODE[],
  promises: Promise<unknown>[],
): SSR_ASYNC {
  return new SSR_ASYNC(fallback, children, promises, getErrorBoundary());
}

export function createSSRDeferred(
  children: () => SSR_NODE[],
  promises: Promise<unknown>[],
  blocking = false,
): SSR_DEFERRED {
  return new SSR_DEFERRED(children, promises, blocking, getErrorBoundary());
}

/**
 * Resolves an SSR child expression and collects pending promises.
 *
 * If the expression suspends, returns a deferred SSR node that retries
 * the expression after the collected promises settle.
 */
export function resolveSSRChild(child: () => JSX.Element): SSR_NODE[] {
  try {
    return resolveNode(child) as unknown as SSR_NODE[];
  } catch (error) {
    if (!(error instanceof NotReadyError)) throw error;

    return [createSSRDeferred(() => resolveSSRChild(child), [error.promise])];
  }
}

/**
 * Resolves JSX into DOM nodes on the client or SSR nodes on the server.
 * The Node[] return type is retained for compatibility with existing callers.
 */
// Only resolver-created text nodes are safe to recycle by output position.
// User nodes and $nodes range boundaries can also be Text instances, but they
// carry independent identity or lifecycle semantics and must never be adopted.
const reusableTextNodes = new WeakSet<Text>();

type ResolveCursor = { index: number };

export function resolveNode(
  child: () => JSX.Element,
  claimText = true,
  previousNodes?: Node[],
  parent?: Node | null,
): Node[] {
  if (import.meta.env.SSR) {
    return resolveElementString(child()) as unknown as Node[];
  }

  const nodes: Node[] = [];
  resolveElementInto(
    child(),
    claimText,
    previousNodes,
    { index: 0 },
    previousNodes !== undefined && !isHydrating(),
    parent,
    nodes,
  );
  return nodes;
}

function createClientTextNode(value: string): Text {
  const hostNodes = getRenderHostOrUndefined()?.nodes;
  return (hostNodes
    ? hostNodes.createText(value)
    : document.createTextNode(value)) as Text;
}

function setClientTextNode(node: Text, value: string): void {
  const host = getRenderHostOrUndefined();
  if (host?.nativeDOM) {
    node.data = value;
    return;
  }

  const hostNodes = host?.nodes;
  if (hostNodes?.isNode(node)) hostNodes.setText(node, value);
  else node.data = value;
}

function getClientNodeParent(node: Node): Node | null {
  const host = getRenderHostOrUndefined();
  if (host?.nativeDOM) return node.parentNode;

  const hostNodes = host?.nodes;
  if (hostNodes?.isNode(node)) return hostNodes.parent(node) as Node | null;
  return node.parentNode;
}

function isNativeDOMNode(value: unknown): value is Node {
  return value !== null &&
    typeof value === "object" &&
    typeof (value as Node).nodeType === "number";
}

function getReusablePreviousText(
  previousNodes: Node[] | undefined,
  index: number,
  canReuse: boolean,
  parent: Node | null | undefined,
): Text | undefined {
  if (!canReuse) return undefined;

  const previous = previousNodes?.[index];
  if (!previous || !reusableTextNodes.has(previous as Text)) return undefined;

  const currentParent = getClientNodeParent(previous);
  // A user may have moved an old output node into another parent. Do not
  // reclaim it from there; only reuse detached nodes or nodes still in this slot.
  if (parent !== undefined && currentParent !== parent) {
    return undefined;
  }

  return previous as Text;
}

export function resolveElement(element: JSX.Element, claimText = true): Node[] {
  const nodes: Node[] = [];
  resolveElementInto(element, claimText, undefined, { index: 0 }, false, undefined, nodes);
  return nodes;
}

function resolveElementInto(
  element: JSX.Element,
  claimText: boolean,
  previousNodes: Node[] | undefined,
  cursor: ResolveCursor,
  canReusePreviousText: boolean,
  parent: Node | null | undefined,
  output: Node[],
): void {
  if (element === null || element === undefined || element === false) {
    const index = cursor.index++;
    const previous = getReusablePreviousText(previousNodes, index, canReusePreviousText, parent);

    if (previous) {
      setClientTextNode(previous, "");
      output.push(previous);
      return;
    }

    const text = createClientTextNode("");
    reusableTextNodes.add(text);
    output.push(text);
    return;
  }

  if (typeof element === "string" || typeof element === "number") {
    const value = String(element);
    const index = cursor.index++;

    if (claimText) {
      const hydrating = isHydrationClaimActive();
      const claimed = claimHydrationText();

      if (!hydrating && claimed) {
        reusableTextNodes.add(claimed);
        output.push(claimed);
        return;
      }
      if (hydrating && synchronizeHydrationText(claimed, value)) {
        reusableTextNodes.add(claimed);
        output.push(claimed);
        return;
      }
    }

    const previous = getReusablePreviousText(previousNodes, index, canReusePreviousText, parent);
    if (previous) {
      setClientTextNode(previous, value);
      output.push(previous);
      return;
    }

    const text = createClientTextNode(value);
    reusableTextNodes.add(text);
    output.push(text);
    return;
  }

  const host = getRenderHostOrUndefined();
  if (host?.nativeDOM) {
    if (isNativeDOMNode(element)) {
      cursor.index++;
      output.push(element);
      return;
    }
  } else {
    const hostNodes = host?.nodes;
    if (hostNodes?.isNode(element)) {
      cursor.index++;
      output.push(element as Node);
      return;
    }
  }

  if (isNativeDOMNode(element)) {
    cursor.index++;
    output.push(element);
    return;
  }

  if (typeof element === "function") {
    resolveElementInto(
      (element as unknown as () => JSX.Element)(),
      claimText,
      previousNodes,
      cursor,
      canReusePreviousText,
      parent,
      output,
    );
    return;
  }

  // Match Array#flatMap semantics: sparse slots produce no rendered node.
  for (let index = 0; index < element.length; index++) {
    if (!(index in element)) continue;

    resolveElementInto(
      element[index]!,
      claimText,
      previousNodes,
      cursor,
      canReusePreviousText,
      parent,
      output,
    );
  }
}

export function resolveElementString(element: JSX.Element): SSR_NODE[] {
  if (element === null || element === undefined || element === false) {
    return [];
  }

  if (typeof element === "string" || typeof element === "number") {
    const value = String(element);
    const hostNodes = getRenderHostOrUndefined()?.nodes;
    return [(hostNodes ? hostNodes.createText(value) : createSSRText(value)) as unknown as SSR_NODE];
  }

  // Resolve functions before treating other non-array values as SSR elements.
  if (typeof element === "function") {
    return resolveElementString((element as unknown as () => JSX.Element)());
  }

  if (!Array.isArray(element)) {
    return [element as unknown as SSR_ELEMENT];
  }

  return element.flatMap(resolveElementString);
}
