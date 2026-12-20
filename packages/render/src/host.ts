import {
  getOwnerContext,
  getOwnerContextMap,
  runWithOwner,
  type Owner,
} from "@vynn/reactivity";

/** Opaque node value owned by the active rendering platform. */
export type RenderNode = object;
export type RenderElement = RenderNode;
export type RenderNodeKind = "element" | "text" | "comment" | "fragment" | "other";

export interface RenderNodeOperations {
  isNode(value: unknown): value is RenderNode;
  kind(node: RenderNode): RenderNodeKind;
  createElement(tagName: string, namespace?: string): RenderElement;
  createText(value: string): RenderNode;
  createComment(value: string): RenderNode;
  createFragment?(): RenderNode;
  parent(node: RenderNode): RenderNode | null;
  firstChild(node: RenderNode): RenderNode | null;
  nextSibling(node: RenderNode): RenderNode | null;
  previousSibling(node: RenderNode): RenderNode | null;
  insertBefore(parent: RenderNode, child: RenderNode, before: RenderNode | null): void;
  remove(node: RenderNode): void;
  text(node: RenderNode): string;
  setText(node: RenderNode, value: string): void;
  elementName(element: RenderElement): string;
  namespace(node: RenderNode): string | null;
}

/**
 * Platform boundary for shared rendering algorithms.
 *
 * Node operations are required. Platform-specific capabilities such as browser
 * events are optional, so server hosts do not need to emulate DOM-only behavior.
 */
export interface RenderEventOperations {
  add(
    element: RenderElement,
    eventName: string,
    listener: EventListener,
    capture?: boolean,
  ): void;
  remove(
    element: RenderElement,
    eventName: string,
    listener: EventListener,
    capture?: boolean,
  ): void;
}

export interface RenderAttributeOperations {
  get(element: RenderElement, name: string): string | null;
  entries(element: RenderElement): Array<[string, string]>;
  set(
    element: RenderElement,
    name: string,
    value: string,
    namespace?: string | null,
  ): void;
  remove(
    element: RenderElement,
    name: string,
    namespace?: string | null,
  ): void;
  setProperty(element: RenderElement, name: string, value: unknown): void;
  toggle(element: RenderElement, name: string, enabled: boolean): void;
  setHTML(element: RenderElement, value: string | null): void;
  getHTML(element: RenderElement): string;
  hasChildren(element: RenderElement): boolean;
  /** Whether this element currently contains framework-assigned raw HTML. */
  hasRawHTML(element: RenderElement): boolean;
}

export interface RenderTemplateOperations {
  /** Parses a single-root HTML/SVG fragment into a platform-owned fragment node. */
  parseFragment(markup: string, namespace: string): RenderNode;
  /** Parses a complete HTML document and returns its document element. */
  parseDocument(markup: string): RenderElement;
  /** Deep-clones a platform-owned template or document node. */
  clone(node: RenderNode): RenderNode;
}

export interface RenderHost {
  readonly platform: "client" | "server";
  readonly nodes: RenderNodeOperations;
  /** True when node operations wrap native browser DOM nodes. */
  readonly nativeDOM?: boolean;
  /** Platform-specific HTML parsing and template cloning. Server hosts omit this. */
  readonly templates?: RenderTemplateOperations;
  /** Attribute and property mutations supported by both platform renderers. */
  readonly attributes?: RenderAttributeOperations;
  /** Browser event support. Server hosts intentionally omit this capability. */
  readonly events?: RenderEventOperations;
}

const RENDER_HOST_CONTEXT = Symbol("vynn.render.host");

/**
 * Binds one platform host to a render root Owner. The binding is stored on the
 * Owner itself, so nested Owners inherit it and independent roots stay isolated.
 */
export function withRenderHost<Value>(
  owner: Owner,
  host: RenderHost,
  callback: () => Value,
): Value {
  if (owner.disposed || owner.disposing) {
    throw new Error("[vynn/render]: Cannot install a host on a disposed or disposing Owner.");
  }

  const context = getOwnerContextMap(owner);
  const previous = context.get(RENDER_HOST_CONTEXT) as RenderHost | undefined;
  if (previous !== undefined && previous !== host) {
    throw new Error("[vynn/render]: A render root Owner cannot be rebound to a different host.");
  }

  context.set(RENDER_HOST_CONTEXT, host);
  return runWithOwner(owner, callback);
}

/** Returns the host inherited by the currently executing Owner. */
export function getRenderHost(): RenderHost {
  const host = getOwnerContext<RenderHost>(RENDER_HOST_CONTEXT);
  if (!host) {
    throw new Error("[vynn/render]: No RenderHost is installed for the active Owner.");
  }
  return host;
}

/** Returns the active host when rendering is running inside an installed root. */
export function getRenderHostOrUndefined(): RenderHost | undefined {
  return getOwnerContext<RenderHost>(RENDER_HOST_CONTEXT);
}

/** Adds a listener through the active host, retaining the legacy DOM fallback. */
export function addRenderEventListener(
  element: Element,
  eventName: string,
  listener: EventListener,
  capture = false,
): void {
  const events = getRenderHostOrUndefined()?.events;
  if (events) events.add(element, eventName, listener, capture);
  else element.addEventListener(eventName, listener, capture);
}

/** Removes a listener through the active host, retaining the legacy DOM fallback. */
export function removeRenderEventListener(
  element: Element,
  eventName: string,
  listener: EventListener,
  capture = false,
): void {
  const events = getRenderHostOrUndefined()?.events;
  if (events) events.remove(element, eventName, listener, capture);
  else element.removeEventListener(eventName, listener, capture);
}
