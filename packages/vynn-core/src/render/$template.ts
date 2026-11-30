import { EMPTY_TEXT_SSR_MARKER } from "../const";
import {
  getChildDOMNamespace,
  getElementNamespace,
  HTML_NAMESPACE,
  SVG_NAMESPACE,
  withDOMNamespace,
} from "./namespace";
import {
  getTemplateAnchorId,
  getTemplateAnchorMarker,
  normalizeTemplateTextAnchors,
} from "./$template-markers";
import {
  createSSRComment,
  createSSRNode,
  createSSRText,
  SSR_COMMENT,
  SSR_ELEMENT,
  type SSR_NODE,
} from "./resolve-node";

type TemplateDescriptorPosition = {
  index?: number;
  parent?: TemplateElementDescriptor;
};

type TemplateElementDescriptor = TemplateDescriptorPosition & {
  kind: "element";
  tag: string;
  attributes: Array<[string, string]>;
  children: TemplateNodeDescriptor[];
};

type TemplateTextDescriptor = TemplateDescriptorPosition & {
  kind: "text";
  value: string;
};

type TemplateAnchorDescriptor = TemplateDescriptorPosition & {
  kind: "anchor";
  id: string;
};

type TemplateNodeDescriptor =
  | TemplateElementDescriptor
  | TemplateTextDescriptor
  | TemplateAnchorDescriptor;

type TemplateData = {
  descriptor?: TemplateElementDescriptor;
  template?: HTMLTemplateElement;
  documentRoot?: Element;
  simpleTag?: string;
};

type StaticTemplateData = {
  descriptor?: TemplateElementDescriptor;
  template?: HTMLTemplateElement;
  documentRoot?: Element;
  simpleTag?: string;
};

const templateDataCache = new Map<string, TemplateData>();
const staticTemplateDataCache = new Map<string, StaticTemplateData>();

type StaticTemplateHydrator = (root: Element) => Element;

export type DynamicTemplateHydrationRuntime = {
  hydrate: (root: Element, namespace: string, data: object) => Element;
  getChild: (parent: Element) => Node | undefined;
  getSibling: (node: Node, count: number) => Node | undefined;
  resolveNode: (node: Node) => Node;
  resolveAnchor: (parent: Element, id: string) => Node | undefined;
  finish: (root: Element) => void;
};

let staticTemplateHydrator: StaticTemplateHydrator | undefined;
let dynamicTemplateHydrator: DynamicTemplateHydrationRuntime["hydrate"] | undefined;
let dynamicTemplateChildResolver: DynamicTemplateHydrationRuntime["getChild"] | undefined;
let dynamicTemplateSiblingResolver: DynamicTemplateHydrationRuntime["getSibling"] | undefined;
let dynamicTemplateNodeResolver: DynamicTemplateHydrationRuntime["resolveNode"] | undefined;
let dynamicTemplateAnchorResolver: DynamicTemplateHydrationRuntime["resolveAnchor"] | undefined;
let dynamicTemplateFinisher: DynamicTemplateHydrationRuntime["finish"] | undefined;

export function setStaticTemplateHydrator(hydrator: StaticTemplateHydrator): void {
  staticTemplateHydrator = hydrator;
}

export function installDynamicTemplateHydration(
  runtime: DynamicTemplateHydrationRuntime,
): void {
  dynamicTemplateHydrator = runtime.hydrate;
  dynamicTemplateChildResolver = runtime.getChild;
  dynamicTemplateSiblingResolver = runtime.getSibling;
  dynamicTemplateNodeResolver = runtime.resolveNode;
  dynamicTemplateAnchorResolver = runtime.resolveAnchor;
  dynamicTemplateFinisher = runtime.finish;
}

const voidElements = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

function decodeStaticValue(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&");
}

/**
 * Parses the deliberately small HTML subset emitted by the JSX compiler.
 *
 * Template serialization excludes parser-sensitive contexts, escapes text and
 * attribute values, and emits only explicit quoted attributes. Keeping this
 * parser in the SSR runtime means the template factory needs only its markup.
 */
function parseServerTemplate(markup: string): TemplateElementDescriptor {
  const roots: TemplateNodeDescriptor[] = [];
  const stack: TemplateElementDescriptor[] = [];
  let offset = 0;

  const append = (node: TemplateNodeDescriptor): void => {
    const parent = stack.at(-1);
    (parent ? parent.children : roots).push(node);
  };

  while (offset < markup.length) {
    if (markup.startsWith("<!--", offset)) {
      const end = markup.indexOf("-->", offset + 4);
      if (end === -1) {
        throw new Error("[vynn]: Invalid comment in a compiled template.");
      }

      const value = markup.slice(offset + 4, end);
      const anchorId = getTemplateAnchorId(value);
      if (anchorId !== undefined) {
        append({ kind: "anchor", id: anchorId });
      } else if (value === EMPTY_TEXT_SSR_MARKER) {
        append({ kind: "text", value: "" });
      } else {
        throw new Error("[vynn]: Unsupported comment in a compiled template.");
      }

      offset = end + 3;
      continue;
    }

    if (markup[offset] === "<") {
      const end = markup.indexOf(">", offset + 1);
      if (end === -1) {
        throw new Error("[vynn]: Invalid tag in a compiled template.");
      }

      const token = markup.slice(offset + 1, end);
      if (token.startsWith("/")) {
        if (stack.length === 0) {
          throw new Error("[vynn]: Unexpected closing tag in a compiled template.");
        }
        stack.pop();
        offset = end + 1;
        continue;
      }

      const nameEnd = token.search(/[\s/]/);
      const tag = nameEnd === -1 ? token : token.slice(0, nameEnd);
      if (!tag) {
        throw new Error("[vynn]: Invalid element in a compiled template.");
      }

      const attributeSource = nameEnd === -1 ? "" : token.slice(nameEnd);
      const attributes: Array<[string, string]> = [];
      const attributePattern = /([^\s=/>]+)\s*=\s*"([^"]*)"/g;
      let attribute: RegExpExecArray | null;

      while ((attribute = attributePattern.exec(attributeSource))) {
        attributes.push([attribute[1], decodeStaticValue(attribute[2])]);
      }

      const element: TemplateElementDescriptor = {
        kind: "element",
        tag,
        attributes,
        children: [],
      };

      append(element);

      const selfClosing =
        attributeSource.trimEnd().endsWith("/") || voidElements.has(tag.toLowerCase());

      if (!selfClosing) stack.push(element);

      offset = end + 1;
      continue;
    }

    const end = markup.indexOf("<", offset);
    const textEnd = end === -1 ? markup.length : end;
    const value = markup.slice(offset, textEnd);

    if (value) append({ kind: "text", value: decodeStaticValue(value) });

    offset = textEnd;
  }

  if (stack.length !== 0) {
    throw new Error("[vynn]: Unclosed element in a compiled template.");
  }

  if (roots.length !== 1 || roots[0].kind !== "element") {
    throw new Error("[vynn]: A compiled template must contain exactly one root element.");
  }

  return roots[0];
}

function createSSRTemplateNode(
  descriptor: TemplateNodeDescriptor,
  namespace: string,
): SSR_NODE {
  if (descriptor.kind === "text") return createSSRText(descriptor.value);
  if (descriptor.kind === "anchor") return createSSRComment(getTemplateAnchorMarker(descriptor.id));

  const element = withDOMNamespace(namespace, () => createSSRNode(descriptor.tag));
  for (const [name, value] of descriptor.attributes) element.attributes[name] = value;

  const childNamespace = getChildDOMNamespace(element.namespaceURI, descriptor.tag);
  for (const child of descriptor.children) {
    element.appendChild(createSSRTemplateNode(child, childNamespace));
  }

  return element;
}

function createDOMElement(tag: string, namespace: string): Element {
  return namespace === HTML_NAMESPACE
    ? document.createElement(tag)
    : document.createElementNS(namespace, tag);
}

function getTemplateData(markup: string, namespace: string): TemplateData {
  const key = (import.meta.env.SSR ? "server:" : "client:") + namespace + ":" + markup;
  const cached = templateDataCache.get(key);
  if (cached) return cached;

  // Fallback JSX elements are emitted as empty one-tag templates. Creating
  // those roots directly avoids HTML fragment-parser special cases for
  // document and remaining context-sensitive elements such as <html>, <head>,
  // <body>, and <option>, while still using the single $template API.
  const simpleVoid = /^<([A-Za-z][A-Za-z0-9:._-]*)\s*>$/.exec(markup);
  const simplePair = /^<([A-Za-z][A-Za-z0-9:._-]*)>\s*<\/\1\s*>$/.exec(markup);
  const simpleTag =
    simplePair?.[1] ??
    (simpleVoid && voidElements.has(simpleVoid[1].toLowerCase()) ? simpleVoid[1] : undefined);

  if (import.meta.env.SSR) {
    const descriptor: TemplateElementDescriptor = simpleTag
      ? { kind: "element", tag: simpleTag, attributes: [], children: [] }
      : parseServerTemplate(markup);
    const data = {
      descriptor,
      simpleTag,
    };

    templateDataCache.set(key, data);
    return data;
  }

  if (simpleTag) {
    const data = { simpleTag };
    templateDataCache.set(key, data);
    return data;
  }

  if (/^<html(?:\s|>)/i.test(markup)) {
    // Fragment parsing normalizes <html>, <head>, and <body> away. Parse a
    // complete document in document context so the template keeps one root.
    const parsed = new DOMParser().parseFromString(markup, "text/html");
    const documentRoot = parsed.documentElement;

    if (!documentRoot || documentRoot.localName !== "html") {
      throw new Error("[vynn]: A document template must have an <html> root.");
    }

    normalizeTemplateTextAnchors(documentRoot);

    const data = { documentRoot };

    templateDataCache.set(key, data);
    return data;
  }

  const template = document.createElement("template");
  template.innerHTML = namespace === SVG_NAMESPACE ? "<svg>" + markup + "</svg>" : markup;

  const root =
    namespace === SVG_NAMESPACE
      ? template.content.firstElementChild?.firstElementChild
      : template.content.firstElementChild;

  if (!root) {
    throw new Error("[vynn]: A compiled template must contain exactly one root element.");
  }

  const data = { template };

  templateDataCache.set(key, data);
  return data;
}

function getStaticTemplateData(markup: string, namespace: string): StaticTemplateData {
  const key =
    (import.meta.env.SSR ? "server-static:" : "client-static:") + namespace + ":" + markup;
  const cached = staticTemplateDataCache.get(key);
  if (cached) return cached;

  const simpleVoid = /^<([A-Za-z][A-Za-z0-9:._-]*)\s*>$/.exec(markup);
  const simplePair = /^<([A-Za-z][A-Za-z0-9:._-]*)>\s*<\/\1\s*>$/.exec(markup);
  const simpleTag =
    simplePair?.[1] ??
    (simpleVoid && voidElements.has(simpleVoid[1].toLowerCase()) ? simpleVoid[1] : undefined);

  if (import.meta.env.SSR) {
    const descriptor: TemplateElementDescriptor = simpleTag
      ? { kind: "element", tag: simpleTag, attributes: [], children: [] }
      : parseServerTemplate(markup);
    const data: StaticTemplateData = { descriptor };
    if (simpleTag) data.simpleTag = simpleTag;
    staticTemplateDataCache.set(key, data);
    return data;
  }

  if (simpleTag) {
    const data = { simpleTag };
    staticTemplateDataCache.set(key, data);
    return data;
  }

  if (/^<html(?:\s|>)/i.test(markup)) {
    const parsed = new DOMParser().parseFromString(markup, "text/html");
    const documentRoot = parsed.documentElement;

    if (!documentRoot || documentRoot.localName !== "html") {
      throw new Error("[vynn]: A document template must have an <html> root.");
    }

    normalizeTemplateTextAnchors(documentRoot);
    const data = { documentRoot };
    staticTemplateDataCache.set(key, data);
    return data;
  }

  const template = document.createElement("template");
  template.innerHTML = namespace === SVG_NAMESPACE ? "<svg>" + markup + "</svg>" : markup;
  const data = { template };
  staticTemplateDataCache.set(key, data);
  return data;
}

function createSSRStaticTemplateNode(
  descriptor: TemplateNodeDescriptor,
  namespace: string,
): SSR_NODE {
  if (descriptor.kind === "text") return createSSRText(descriptor.value);
  if (descriptor.kind === "anchor") {
    return createSSRComment(getTemplateAnchorMarker(descriptor.id));
  }

  const element = withDOMNamespace(namespace, () => createSSRNode(descriptor.tag));
  for (const [name, value] of descriptor.attributes) {
    element.attributes[name] = value;
  }

  const childNamespace = getChildDOMNamespace(element.namespaceURI, descriptor.tag);
  for (const child of descriptor.children) {
    element.appendChild(createSSRStaticTemplateNode(child, childNamespace));
  }

  return element;
}

/**
 * Creates a reusable factory for JSX subtrees with no dynamic bindings.
 *
 * This path avoids hydration descriptors, node maps, and per-instance
 * template state. The compiler selects this path through $staticTemplate().
 */
function createStaticTemplateFactory<T extends Element = Element>(
  markup: string,
): () => T {
  const rootTag = /^<([A-Za-z][A-Za-z0-9:._-]*)/.exec(markup)?.[1] ?? "div";

  return function staticTemplate(): T {
    const namespace = getElementNamespace(rootTag);
    const data = getStaticTemplateData(markup, namespace);

    if (import.meta.env.SSR) {
      return createSSRStaticTemplateNode(data.descriptor!, namespace) as unknown as T;
    }

    if (data.documentRoot) {
      return data.documentRoot.cloneNode(true) as T;
    }

    let root: Element;

    if (data.simpleTag) {
      root = createDOMElement(data.simpleTag, namespace);
    } else {
      const fragment = data.template!.content.cloneNode(true) as DocumentFragment;
      const templateRoot =
        namespace === SVG_NAMESPACE
          ? fragment.firstElementChild?.firstElementChild
          : fragment.firstElementChild;

      if (!templateRoot) {
        throw new Error("[vynn]: A compiled template must contain exactly one root element.");
      }

      normalizeTemplateTextAnchors(templateRoot);
      root = templateRoot;
    }

    return (staticTemplateHydrator?.(root) ?? root) as T;
  };
}

/**
 * Creates a reusable template factory for markup with runtime bindings.
 * The runtime derives its private SSR and hydration blueprint from the markup.
 */
function createDynamicTemplateFactory<T extends Element = Element>(
  markup: string,
): () => T {
  const rootTag = /^<([A-Za-z][A-Za-z0-9:._-]*)/.exec(markup)?.[1] ?? "div";

  return function template(): T {
    const namespace = getElementNamespace(rootTag);
    const data = getTemplateData(markup, namespace);

    if (import.meta.env.SSR) {
      return createSSRTemplateNode(data.descriptor!, namespace) as unknown as T;
    }

    const fragment = data.template?.content.cloneNode(true) as DocumentFragment | undefined;
    const root = data.documentRoot
      ? data.documentRoot.cloneNode(true)
      : data.simpleTag
        ? createDOMElement(data.simpleTag, namespace)
        : namespace === SVG_NAMESPACE
          ? fragment?.firstElementChild?.firstElementChild
          : fragment?.firstElementChild;

    if (!root) {
      throw new Error("[vynn]: A compiled template must contain exactly one root element.");
    }

    normalizeTemplateTextAnchors(root);
    return (dynamicTemplateHydrator?.(root as Element, namespace, data) ?? root) as T;
  };
}

/** Creates a reusable factory for a JSX subtree with no runtime bindings. */
export function $staticTemplate<T extends Element = Element>(markup: string): () => T {
  return createStaticTemplateFactory<T>(markup);
}

/** Creates a reusable factory for a JSX template with runtime bindings. */
export function $template<T extends Element = Element>(markup: string): () => T {
  return createDynamicTemplateFactory<T>(markup);
}

/** Gets the first child in a template's authored child sequence. */
export function $child<E extends Element = Element>(parent: Element | SSR_ELEMENT): E {
  if (!import.meta.env.SSR) {
    const hydrated = dynamicTemplateChildResolver?.(parent as Element);
    if (hydrated) return hydrated as E;
  }

  const node = parent.firstChild;
  if (!node) {
    throw new Error("[vynn]: A compiled template child is missing from the DOM.");
  }

  if (import.meta.env.SSR) return node as E;
  return (dynamicTemplateNodeResolver?.(node as Node) ?? node) as E;
}

/** Gets a following sibling in the template's authored child sequence. */
export function $sibling<E extends Element = Element>(node: Node | SSR_NODE, count = 1): E {
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError("[vynn]: $sibling() expects a non-negative integer count.");
  }

  if (!import.meta.env.SSR) {
    const hydrated = dynamicTemplateSiblingResolver?.(node as Node, count);
    if (hydrated) return hydrated as E;
  }

  let sibling: Node | SSR_NODE | null = node;
  while (count-- > 0) sibling = sibling?.nextSibling ?? null;

  if (!sibling) {
    throw new Error("[vynn]: A compiled template sibling is missing from the DOM.");
  }

  if (import.meta.env.SSR) return sibling as E;
  return (dynamicTemplateNodeResolver?.(sibling as Node) ?? sibling) as E;
}

/**
 * Resolves a template slot and claims the static prefix before it. Returning
 * the marker lets generated sibling walks continue from marker.nextSibling,
 * after any server-rendered dynamic children that precede it.
 */
export function $claimTemplateAnchor(parent: Element | SSR_ELEMENT, id: string): Node | SSR_NODE {
  if (import.meta.env.SSR) {
    const serverParent = parent as SSR_ELEMENT;
    const anchor = serverParent.children.find(
      (child): child is SSR_COMMENT =>
        child instanceof SSR_COMMENT && getTemplateAnchorId(child.value) === id,
    );

    if (anchor) return anchor;
    throw new Error("[vynn]: Missing dynamic child anchor " + JSON.stringify(id) + ".");
  }

  const element = parent as Element;
  const hydrated = dynamicTemplateAnchorResolver?.(element, id);
  if (hydrated) return hydrated;

  const marker = getTemplateAnchorMarker(id);
  let child = element.firstChild;

  while (child) {
    if (child.nodeType === Node.COMMENT_NODE && (child as Comment).data === marker) {
      return child;
    }

    child = child.nextSibling;
  }

  throw new Error("[vynn]: Missing dynamic child anchor " + JSON.stringify(marker) + ".");
}

/** Completes remaining static hydration claims after the template bindings. */
export function $finishTemplate(root: Element | SSR_ELEMENT): void {
  if (import.meta.env.SSR) return;
  dynamicTemplateFinisher?.(root as Element);
}
