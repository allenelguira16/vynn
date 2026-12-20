import type { RenderHost, RenderNode, RenderNodeKind } from "@vynn/render";

const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";

function asNode(value: RenderNode): Node {
  return value as Node;
}

function asElement(value: RenderNode): Element {
  return value as Element;
}

/** Options for the browser DOM RenderHost. */
export type DOMRenderHostOptions = {
  /** Use native Node properties and methods in renderer hot paths. */
  nativeDOM?: boolean;
};

/** Creates the DOM implementation of the shared renderer host contract. */
export function createDOMRenderHost(
  documentRef: Document,
  options: DOMRenderHostOptions = {},
): RenderHost {
  const nodes = {
    isNode(value: unknown): value is RenderNode {
      return value !== null &&
        typeof value === "object" &&
        typeof (value as Node).nodeType === "number";
    },
    kind(node: RenderNode): RenderNodeKind {
      switch (asNode(node).nodeType) {
        case 1: return "element";
        case 3: return "text";
        case 8: return "comment";
        case 11: return "fragment";
        default: return "other";
      }
    },
    createElement(tagName: string, namespace = HTML_NAMESPACE): RenderNode {
      return documentRef.createElementNS(namespace, tagName);
    },
    createText(value: string): RenderNode {
      return documentRef.createTextNode(value);
    },
    createComment(value: string): RenderNode {
      return documentRef.createComment(value);
    },
    createFragment(): RenderNode {
      return documentRef.createDocumentFragment();
    },
    parent(node: RenderNode): RenderNode | null {
      return asNode(node).parentNode;
    },
    firstChild(node: RenderNode): RenderNode | null {
      return asNode(node).firstChild;
    },
    nextSibling(node: RenderNode): RenderNode | null {
      return asNode(node).nextSibling;
    },
    previousSibling(node: RenderNode): RenderNode | null {
      return asNode(node).previousSibling;
    },
    insertBefore(parent: RenderNode, child: RenderNode, before: RenderNode | null): void {
      asNode(parent).insertBefore(asNode(child), before ? asNode(before) : null);
    },
    remove(node: RenderNode): void {
      const target = asNode(node);
      target.parentNode?.removeChild(target);
    },
    text(node: RenderNode): string {
      const target = asNode(node);
      if (target.nodeType === 3) return (target as Text).data;
      if (target.nodeType === 8) return (target as Comment).data;
      return target.textContent ?? "";
    },
    setText(node: RenderNode, value: string): void {
      const target = asNode(node);
      if (target.nodeType === 3) (target as Text).data = value;
      else if (target.nodeType === 8) (target as Comment).data = value;
      else target.textContent = value;
    },
    elementName(element: RenderNode): string {
      return asElement(element).localName;
    },
    namespace(node: RenderNode): string | null {
      return asNode(node).nodeType === 1 ? asElement(node).namespaceURI : null;
    },
  };

  const templates = {
    parseFragment(markup: string, namespace: string): RenderNode {
      const template = documentRef.createElement("template");
      template.innerHTML = namespace === "http://www.w3.org/2000/svg"
        ? "<svg>" + markup + "</svg>"
        : markup;
      return template.content;
    },
    parseDocument(markup: string): RenderNode {
      const Parser = documentRef.defaultView?.DOMParser ?? DOMParser;
      const parsed = new Parser().parseFromString(markup, "text/html");
      return parsed.documentElement;
    },
    clone(node: RenderNode): RenderNode {
      return asNode(node).cloneNode(true);
    },
  };

  const rawHTMLNodes = new WeakSet<Element>();
  const attributes = {
    get(element: RenderNode, name: string): string | null {
      return asElement(element).getAttribute(name);
    },
    entries(element: RenderNode): Array<[string, string]> {
      return Array.from(
        asElement(element).attributes,
        (attribute): [string, string] => [attribute.name, attribute.value],
      );
    },
    set(
      element: RenderNode,
      name: string,
      value: string,
      namespace: string | null = null,
    ): void {
      if (namespace) asElement(element).setAttributeNS(namespace, name, value);
      else asElement(element).setAttribute(name, value);
    },
    remove(
      element: RenderNode,
      name: string,
      namespace: string | null = null,
    ): void {
      if (namespace) {
        const separator = name.indexOf(":");
        asElement(element).removeAttributeNS(
          namespace,
          separator === -1 ? name : name.slice(separator + 1),
        );
      } else {
        asElement(element).removeAttribute(name);
      }
    },
    setProperty(element: RenderNode, name: string, value: unknown): void {
      Reflect.set(asElement(element), name, value);
    },
    toggle(element: RenderNode, name: string, enabled: boolean): void {
      asElement(element).toggleAttribute(name, enabled);
    },
    setHTML(element: RenderNode, value: string | null): void {
      const target = asElement(element);
      target.innerHTML = value ?? "";
      if (value === null) rawHTMLNodes.delete(target);
      else rawHTMLNodes.add(target);
    },
    getHTML(element: RenderNode): string {
      return asElement(element).innerHTML;
    },
    hasChildren(element: RenderNode): boolean {
      return asElement(element).firstChild !== null;
    },
    hasRawHTML(element: RenderNode): boolean {
      return rawHTMLNodes.has(asElement(element));
    },
  };

  const events = {
    add(
      element: RenderNode,
      eventName: string,
      listener: EventListener,
      capture = false,
    ): void {
      asElement(element).addEventListener(eventName, listener, capture);
    },
    remove(
      element: RenderNode,
      eventName: string,
      listener: EventListener,
      capture = false,
    ): void {
      asElement(element).removeEventListener(eventName, listener, capture);
    },
  };

  return { platform: "client", nativeDOM: options.nativeDOM === true, nodes, templates, attributes, events };
}
