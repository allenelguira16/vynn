import { getOwner } from "@vynn/reactivity";
import {
  NotReadyError,
  withResourceRuntime,
  type ResourceRuntimeAdapter,
} from "@vynn/reactivity/internal";
import type {
  RenderElement,
  RenderHost,
  RenderNode,
} from "@vynn/render";
import { withRenderAttempt } from "@vynn/render/internal";
import { HTML_NAMESPACE, SVG_NAMESPACE } from "./namespace";

abstract class ServerNode {
  parent: ServerContainer | null = null;
}

abstract class ServerContainer extends ServerNode {
  readonly children: ServerNode[] = [];
}

class ServerElement extends ServerContainer {
  readonly attributes = new Map<string, string>();
  readonly properties = new Map<string, unknown>();
  innerHTML: string | undefined;

  constructor(
    readonly type: string,
    readonly namespaceURI: string,
  ) {
    super();
  }
}

class ServerFragment extends ServerContainer {}

class ServerText extends ServerNode {
  constructor(public value: string) {
    super();
  }
}

class ServerComment extends ServerNode {
  constructor(public value: string) {
    super();
  }
}

class ServerPending extends ServerNode {
  constructor(
    readonly promise: Promise<unknown>,
    readonly retry: () => ServerNode[],
  ) {
    super();
  }
}

class ServerAsyncBoundary extends ServerNode {
  constructor(
    readonly fallback: ServerNode[],
    readonly children: () => ServerNode[],
    readonly promises: readonly Promise<unknown>[],
    readonly renderErrorFallback?: (error: unknown) => readonly RenderNode[] | undefined,
  ) {
    super();
  }
}

export type ServerRenderHostSession = {
  readonly host: RenderHost;
  readonly modules: Set<string>;
  getResourceValues(): Readonly<Record<string, unknown>>;
};

const voidElements = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr",
]);

const rcdataElements = new Set(["textarea", "title"]);

const templateCache = new Map<string, ServerElement>();

const svgAliases: Record<string, string> = {
  xlinkActuate: "xlink:actuate",
  xlinkArcrole: "xlink:arcrole",
  xlinkHref: "xlink:href",
  xlinkRole: "xlink:role",
  xlinkShow: "xlink:show",
  xlinkTitle: "xlink:title",
  xlinkType: "xlink:type",
  xmlBase: "xml:base",
  xmlLang: "xml:lang",
  xmlSpace: "xml:space",
  xmlnsXlink: "xmlns:xlink",
};

function isContainer(node: ServerNode): node is ServerContainer {
  return node instanceof ServerElement || node instanceof ServerFragment;
}

function detach(node: ServerNode): void {
  const parent = node.parent;
  if (!parent) return;
  const index = parent.children.indexOf(node);
  if (index !== -1) parent.children.splice(index, 1);
  node.parent = null;
}

function append(parent: ServerContainer, child: ServerNode): void {
  if (child === parent) {
    throw new Error("[vynn/server]: A node cannot contain itself.");
  }
  detach(child);
  parent.children.push(child);
  child.parent = parent;
}

function insertBefore(
  parent: ServerContainer,
  child: ServerNode,
  before: ServerNode | null,
): void {
  if (child === before) return;
  detach(child);

  if (before === null) {
    parent.children.push(child);
    child.parent = parent;
    return;
  }

  const index = parent.children.indexOf(before);
  if (index === -1) {
    throw new Error("[vynn/server]: The reference node is not a child of the parent.");
  }

  parent.children.splice(index, 0, child);
  child.parent = parent;
}

function decodeEntities(value: string): string {
  return value.replace(
    /&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|#39);/gi,
    (entity, code: string) => {
      if (code[0] === "#") {
        const numeric = code[1]?.toLowerCase() === "x"
          ? Number.parseInt(code.slice(2), 16)
          : Number.parseInt(code.slice(1), 10);
        return Number.isFinite(numeric) ? String.fromCodePoint(numeric) : entity;
      }

      switch (code.toLowerCase()) {
        case "amp": return "&";
        case "lt": return "<";
        case "gt": return ">";
        case "quot": return '"';
        case "apos":
        case "#39": return "'";
        default: return entity;
      }
    },
  );
}

function childNamespace(parentNamespace: string, parentTag: string, childTag: string): string {
  if (childTag.toLowerCase() === "svg") return SVG_NAMESPACE;
  if (
    parentNamespace === SVG_NAMESPACE &&
    parentTag.toLowerCase() === "foreignobject"
  ) {
    return HTML_NAMESPACE;
  }
  return parentNamespace;
}

function parseTemplate(markup: string, namespace: string): ServerElement {
  const roots: ServerNode[] = [];
  const stack: ServerElement[] = [];
  const tokens = markup.match(/<!--[\s\S]*?-->|<[^>]+>|[^<]+/g) ?? [];

  const appendParsed = (node: ServerNode): void => {
    const parent = stack.at(-1);
    if (parent) append(parent, node);
    else roots.push(node);
  };

  for (const token of tokens) {
    const parent = stack.at(-1);
    if (
      parent &&
      parent.namespaceURI === HTML_NAMESPACE &&
      rcdataElements.has(parent.type.toLowerCase())
    ) {
      const closingTag = /^<\/\s*([^\s/>]+)\s*>$/.exec(token);
      if (closingTag?.[1]?.toLowerCase() !== parent.type.toLowerCase()) {
        if (token.length > 0) appendParsed(new ServerText(decodeEntities(token)));
        continue;
      }
    }

    if (token.startsWith("<!--")) {
      const value = token.slice(4, -3);
      if (value === "$0") appendParsed(new ServerText(""));
      else appendParsed(new ServerComment(value));
      continue;
    }

    if (token.startsWith("</")) {
      if (stack.length === 0) {
        throw new Error("[vynn/server]: Unexpected closing tag in compiled template.");
      }
      stack.pop();
      continue;
    }

    if (token.startsWith("<")) {
      const match = /^<([^\s/>]+)([\s\S]*?)\/?\s*>$/.exec(token);
      if (!match) {
        throw new Error("[vynn/server]: Invalid tag in compiled template.");
      }

      const tag = match[1]!;
      const attributeSource = match[2] ?? "";
      const parent = stack.at(-1);
      const nodeNamespace = parent
        ? childNamespace(parent.namespaceURI, parent.type, tag)
        : tag.toLowerCase() === "svg"
          ? SVG_NAMESPACE
          : namespace;
      const element = new ServerElement(tag, nodeNamespace);

      for (const attribute of attributeSource.matchAll(/([^\s=/>]+)\s*=\s*"([^"]*)"/g)) {
        element.attributes.set(attribute[1]!, decodeEntities(attribute[2]!));
      }

      appendParsed(element);
      const selfClosing =
        /\/\s*$/.test(attributeSource) || voidElements.has(tag.toLowerCase());
      if (!selfClosing) stack.push(element);
      continue;
    }

    if (token.length > 0) appendParsed(new ServerText(decodeEntities(token)));
  }

  if (stack.length > 0) {
    throw new Error("[vynn/server]: Unclosed tag in compiled template.");
  }

  const rootsWithoutWhitespace = roots.filter(node =>
    !(node instanceof ServerText && node.value.trim() === ""),
  );
  if (
    rootsWithoutWhitespace.length !== 1 ||
    !(rootsWithoutWhitespace[0] instanceof ServerElement)
  ) {
    throw new Error("[vynn/server]: A compiled template must have exactly one root element.");
  }

  return rootsWithoutWhitespace[0];
}

function cloneNode<T extends ServerNode>(node: T): T {
  let clone: ServerNode;

  if (node instanceof ServerElement) {
    const element = new ServerElement(node.type, node.namespaceURI);
    for (const [name, value] of node.attributes) element.attributes.set(name, value);
    for (const [name, value] of node.properties) element.properties.set(name, value);
    element.innerHTML = node.innerHTML;
    for (const child of node.children) append(element, cloneNode(child));
    clone = element;
  } else if (node instanceof ServerFragment) {
    const fragment = new ServerFragment();
    for (const child of node.children) append(fragment, cloneNode(child));
    clone = fragment;
  } else if (node instanceof ServerText) {
    clone = new ServerText(node.value);
  } else if (node instanceof ServerComment) {
    clone = new ServerComment(node.value);
  } else if (node instanceof ServerPending) {
    clone = new ServerPending(node.promise, node.retry);
  } else {
    throw new TypeError("[vynn/server]: Unsupported server node.");
  }

  return clone as T;
}

function anchorMarker(id: string): string {
  if (id.startsWith("start-")) return "$vs" + id.slice("start-".length);
  return id.startsWith("s") ? "$v~" + id : "$v" + id;
}

function findAnchor(parent: ServerNode, marker: string): ServerComment | undefined {
  // Compiler slot IDs are local to the template that owns the slot. Match
  // only direct children, just like the client host, so a nested component
  // with the same ID cannot steal its parent's anchor.
  if (!isContainer(parent)) return undefined;
  return parent.children.find(
    (child): child is ServerComment =>
      child instanceof ServerComment && child.value === marker,
  );
}

function normalizeRenderable(value: unknown, result: ServerNode[]): void {
  if (value === null || value === undefined || typeof value === "boolean") return;

  if (typeof value === "string" || typeof value === "number") {
    result.push(new ServerText(String(value)));
    return;
  }

  if (value instanceof ServerNode) {
    result.push(value);
    return;
  }

  if (Array.isArray(value)) {
    for (const child of value) normalizeRenderable(child, result);
    return;
  }

  if (typeof value === "function") {
    normalizeRenderable((value as () => unknown)(), result);
    return;
  }

  throw new TypeError("[vynn/server]: A render child must be a primitive, node, accessor, or array.");
}

function normalizeAttributeName(namespace: string, name: string): string {
  if (namespace === SVG_NAMESPACE) {
    const alias = svgAliases[name];
    if (alias) return alias;
    return name.replace(/[A-Z]/g, character => "-" + character.toLowerCase());
  }

  if (name === "className") return "class";
  if (name === "htmlFor") return "for";
  return namespace === HTML_NAMESPACE ? name.toLowerCase() : name;
}

/** Create a renderer host whose mutable state is isolated to one SSR request. */
export function createServerRenderHost(): ServerRenderHostSession {
  let currentNamespace = HTML_NAMESPACE;
  const resourceValues: Record<string, unknown> = Object.create(null);
  const modules = new Set<string>();

  const resources: ResourceRuntimeAdapter = {
    mode: "server",
    write(id, value) {
      resourceValues[id] = value;
    },
  };

  const host: RenderHost = {
    platform: "server",
    resources,
    async: {
      createBoundary(fallback, children, promises, _fallbackOwner, _suspense, renderErrorFallback) {
        return new ServerAsyncBoundary(
          fallback as ServerNode[],
          () => children() as ServerNode[],
          [...promises],
          renderErrorFallback,
        );
      },
    },
    server: {
      registerModule(moduleId) {
        modules.add(moduleId);
      },
    },

    nodes: {
      isNode(value): value is RenderNode {
        return value instanceof ServerNode;
      },
      kind(node) {
        if (node instanceof ServerElement) return "element";
        if (node instanceof ServerText) return "text";
        if (node instanceof ServerComment) return "comment";
        if (node instanceof ServerFragment) return "fragment";
        return "other";
      },
      createElement(tagName, namespace) {
        return new ServerElement(tagName, namespace);
      },
      createText(value) {
        return new ServerText(value);
      },
      createComment(value) {
        return new ServerComment(value);
      },
      createFragment() {
        return new ServerFragment();
      },
      parent(node) {
        return node instanceof ServerNode ? node.parent : null;
      },
      firstChild(node) {
        return node instanceof ServerContainer ? node.children[0] ?? null : null;
      },
      nextSibling(node) {
        if (!(node instanceof ServerNode) || !node.parent) return null;
        const siblings = node.parent.children;
        const index = siblings.indexOf(node);
        return index === -1 ? null : siblings[index + 1] ?? null;
      },
      insertBefore(parent, child, before) {
        if (!(parent instanceof ServerContainer) || !(child instanceof ServerNode)) {
          throw new TypeError("[vynn/server]: insertBefore() expects server nodes.");
        }
        insertBefore(parent, child, before as ServerNode | null);
      },
      remove(node) {
        if (node instanceof ServerNode) detach(node);
      },
      text(node) {
        if (node instanceof ServerText) return node.value;
        if (!(node instanceof ServerContainer)) return "";
        return node.children.map(child => host.nodes.text(child)).join("");
      },
      commentData(node) {
        return node instanceof ServerComment ? node.value : null;
      },
      setText(node, value) {
        if (node instanceof ServerText) {
          node.value = value;
          return;
        }
        if (node instanceof ServerContainer) {
          for (const child of node.children) child.parent = null;
          node.children.splice(0);
          append(node, new ServerText(value));
        }
      },
      elementName(element) {
        return element instanceof ServerElement ? element.type : "";
      },
      namespace(node) {
        return node instanceof ServerElement ? node.namespaceURI : null;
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
        const child = parent instanceof ServerElement ? parent.children[0] : undefined;
        if (!child) throw new Error("[vynn/server]: The template root has no first child.");
        return child;
      },
      sibling(node, count) {
        let current = node as ServerNode;
        const direction = count < 0 ? -1 : 1;
        for (let index = 0; index < Math.abs(count); index++) {
          const parent = current.parent;
          if (!parent) throw new Error("[vynn/server]: Cannot traverse a detached template node.");
          const position = parent.children.indexOf(current);
          const next = parent.children[position + direction];
          if (!next) throw new Error("[vynn/server]: Template sibling is out of range.");
          current = next;
        }
        return current;
      },
      claimAnchor(parent, id) {
        const anchor = parent instanceof ServerNode
          ? findAnchor(parent, anchorMarker(id))
          : undefined;
        if (!anchor) {
          throw new Error("[vynn/server]: Missing compiler slot anchor " + JSON.stringify(id) + ".");
        }
        return anchor;
      },
      finish() {},
    },

    attributes: {
      hasRawHTMLContent(element) {
        return element instanceof ServerElement && element.innerHTML !== undefined;
      },
      setAttribute(element, name, value) {
        if (!(element instanceof ServerElement)) throw new TypeError("[vynn/server]: Invalid element.");
        element.attributes.set(normalizeAttributeName(element.namespaceURI, name), value);
      },
      removeAttribute(element, name) {
        if (!(element instanceof ServerElement)) throw new TypeError("[vynn/server]: Invalid element.");
        element.attributes.delete(normalizeAttributeName(element.namespaceURI, name));
      },
      setProperty(element, name, value) {
        if (!(element instanceof ServerElement)) throw new TypeError("[vynn/server]: Invalid element.");
        if (name === "innerHTML") {
          element.innerHTML = value == null ? undefined : String(value);
          if (element.innerHTML !== undefined) {
            for (const child of element.children) child.parent = null;
            element.children.splice(0);
          }
        } else {
          element.properties.set(name, value);
        }
      },
    },

    events: {
      listen() {
        return () => {};
      },
    },

    namespace: {
      current() {
        return currentNamespace;
      },
      element(tagName) {
        return tagName.toLowerCase() === "svg" ? SVG_NAMESPACE : currentNamespace;
      },
      child(parentNamespace, parentTag, childTag = "") {
        return childNamespace(parentNamespace ?? HTML_NAMESPACE, parentTag, childTag);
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
        return false;
      },
      afterHydration() {},
    },

    resolveChildren(callback) {
      const owner = getOwner();
      const namespace = currentNamespace;

      try {
        const nodes: ServerNode[] = [];
        normalizeRenderable(callback(), nodes);
        return nodes;
      } catch (cause) {
        if (!(cause instanceof NotReadyError)) throw cause;

        const retry = (): ServerNode[] => {
          const invoke = () => withResourceRuntime(resources, () =>
            host.namespace.with(namespace, () => host.resolveChildren(callback)),
          );
          return owner
            ? withRenderAttempt(owner, invoke) as ServerNode[]
            : invoke() as ServerNode[];
        };

        return [new ServerPending(cause.promise, retry)];
      }
    },
  };

  function createTemplateFactory(markup: string, namespace: string): () => RenderElement {
    const key = namespace + "\u0000" + markup;
    let blueprint = templateCache.get(key);
    if (!blueprint) {
      blueprint = parseTemplate(markup, namespace);
      templateCache.set(key, blueprint);
    }
    return () => cloneNode(blueprint!) as RenderElement;
  }

  return {
    host,
    modules,
    getResourceValues() {
      return resourceValues;
    },
  };
}

export function isServerElement(node: unknown): node is RenderElement {
  return node instanceof ServerElement;
}

export function getServerElementAttribute(
  element: RenderElement,
  name: string,
): string | undefined {
  return element instanceof ServerElement ? element.attributes.get(name) : undefined;
}

export type ServerPendingNodeValue = RenderNode & {
  readonly promise: Promise<unknown>;
  retry(): RenderNode[];
};
export type ServerTextNodeValue = RenderNode & { readonly value: string };
export type ServerCommentNodeValue = RenderNode & { readonly value: string };
export type ServerFragmentNodeValue = RenderNode & { readonly children: readonly RenderNode[] };
export type ServerElementNodeValue = RenderNode & {
  readonly type: string;
  readonly attributes: Map<string, string>;
  readonly children: readonly RenderNode[];
  readonly innerHTML: string | undefined;
};

export function isServerPendingNode(node: RenderNode): node is ServerPendingNodeValue {
  return node instanceof ServerPending;
}
export function isServerTextNode(node: RenderNode): node is ServerTextNodeValue {
  return node instanceof ServerText;
}
export function isServerCommentNode(node: RenderNode): node is ServerCommentNodeValue {
  return node instanceof ServerComment;
}
export function isServerFragmentNode(node: RenderNode): node is ServerFragmentNodeValue {
  return node instanceof ServerFragment;
}
export function isServerElementNode(node: RenderNode): node is ServerElementNodeValue {
  return node instanceof ServerElement;
}

export function isServerRCDATAElement(node: RenderNode): boolean {
  return node instanceof ServerElement &&
    node.namespaceURI === HTML_NAMESPACE &&
    rcdataElements.has(node.type.toLowerCase());
}


export type ServerAsyncBoundaryNodeValue = RenderNode & {
  readonly fallback: readonly RenderNode[];
  readonly children: () => RenderNode[];
  readonly promises: readonly Promise<unknown>[];
  readonly renderErrorFallback?: (error: unknown) => readonly RenderNode[] | undefined;
};
export function isServerAsyncBoundaryNode(
  node: RenderNode,
): node is ServerAsyncBoundaryNodeValue {
  return node instanceof ServerAsyncBoundary;
}
