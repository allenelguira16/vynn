import {
  claimHydrationElement,
  claimHydrationText,
  claimHydrationFragmentRange,
  isHydrationClaimActive,
  isHydrationElementCompatible,
  synchronizeHydrationText,
} from "../client/hydration-runtime";
import {
  EMPTY_TEXT_SSR_MARKER,
  TEMPLATE_FRAGMENT_END_SSR_MARKER,
  TEMPLATE_FRAGMENT_START_SSR_MARKER,
} from "../const";
import {
  getChildDOMNamespace,
  getElementNamespace,
  HTML_NAMESPACE,
  SVG_NAMESPACE,
  withDOMNamespace,
  getCurrentDOMNamespace,
} from "./namespace";
import { setHydratedTemplateFragmentNodes } from "./template-fragment";
import {
  createSSRComment,
  createSSRNode,
  createSSRText,
  SSR_COMMENT,
  SSR_ELEMENT,
  SSR_FRAGMENT,
  type SSR_NODE,
} from "./resolve-node";

type TemplateDescriptorPosition = {
  index?: number;
  parent?: TemplateContainerDescriptor;
};

type TemplateElementDescriptor = TemplateDescriptorPosition & {
  kind: "element";
  tag: string;
  attributes: Array<[string, string]>;
  children: TemplateNodeDescriptor[];
};

type TemplateFragmentDescriptor = TemplateDescriptorPosition & {
  kind: "fragment";
  children: TemplateNodeDescriptor[];
};

type TemplateContainerDescriptor = TemplateElementDescriptor | TemplateFragmentDescriptor;
type TemplateRootDescriptor = TemplateContainerDescriptor;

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
  | TemplateFragmentDescriptor
  | TemplateTextDescriptor
  | TemplateAnchorDescriptor;

type TemplateRuntimeNode = Node | SSR_NODE;

type TemplateBlueprint = {
  readonly steps: TemplateNodeDescriptor[];
};

type TemplateInstance = TemplateBlueprint & {
  readonly nodes: Array<TemplateRuntimeNode | undefined>;
  cursor: number;
  hydrating: boolean;
  fragmentRange?: { start: Comment; end: Comment };
};

type TemplateData = {
  descriptor?: TemplateRootDescriptor;
  blueprint?: TemplateBlueprint;
  template?: HTMLTemplateElement;
  documentRoot?: Element;
  simpleTag?: string;
  fragmentRoot?: boolean;
};

type StaticTemplateData = {
  descriptor?: TemplateRootDescriptor;
  template?: HTMLTemplateElement;
  documentRoot?: Element;
  simpleTag?: string;
};

const templateInstances = new WeakMap<object, TemplateInstance>();
const templateDescriptors = new WeakMap<object, TemplateNodeDescriptor>();
const templateDataCache = new Map<string, TemplateData>();
const staticTemplateDataCache = new Map<string, StaticTemplateData>();

type StaticTemplateHydrator = (root: Element) => Element;
type DynamicTemplateHydrator = (
  root: Element | DocumentFragment,
  namespace: string,
  data: TemplateData,
) => Element | DocumentFragment;

let staticTemplateHydrator: StaticTemplateHydrator | undefined;
let dynamicTemplateHydrator: DynamicTemplateHydrator | undefined;
let dynamicTemplateNodeResolver: ((node: Node) => Node) | undefined;
let dynamicTemplateFinisher: ((root: Node) => void) | undefined;

export function setStaticTemplateHydrator(hydrator: StaticTemplateHydrator): void {
  staticTemplateHydrator = hydrator;
}

/**
 * Installs the larger dynamic-template hydration path only for applications
 * that actually import the hydration entry point. Ordinary CSR rendering keeps
 * native DOM traversal and does not need template descriptors or node maps.
 */
export function installDynamicTemplateHydration(): void {
  dynamicTemplateHydrator = hydrateDynamicTemplate;
  dynamicTemplateNodeResolver = resolveHydratedTemplateNode;
  dynamicTemplateFinisher = finishHydratedTemplate;
}

function getTemplateAnchorMarker(id: string): string {
  if (id.startsWith("start-")) return "$vs" + id.slice("start-".length);
  return id.startsWith("s") ? "$v~" + id : "$v" + id;
}

function getTemplateAnchorId(value: string): string | undefined {
  const escaped = /^\$v~([A-Za-z0-9_-]+)$/.exec(value);
  if (escaped) return escaped[1];

  const compact = /^\$v(s?)([A-Za-z0-9_-]+)$/.exec(value);
  if (compact) return (compact[1] ? "start-" : "") + compact[2];

  const legacy = /^vynn:slot:(start-)?([A-Za-z0-9_-]+)$/.exec(value);
  return legacy ? (legacy[1] ?? "") + legacy[2] : undefined;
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

function normalizeTemplateTextAnchors(root: Node): void {
  const ownerDocument = root.ownerDocument ?? document;
  const walker = ownerDocument.createTreeWalker(root, 4);
  const textNodes: Text[] = [];
  let current: Node | null;

  while ((current = walker.nextNode())) {
    if (current.nodeType === 3) textNodes.push(current as Text);
  }

  const marker = /<!--(\$v(?:~[A-Za-z0-9_-]+|s?[A-Za-z0-9_-]+)|vynn:slot:(?:start-)?[A-Za-z0-9_-]+)-->/g;

  for (const text of textNodes) {
    const value = text.data;
    marker.lastIndex = 0;

    let match: RegExpExecArray | null;
    let offset = 0;
    let found = false;
    const replacement = ownerDocument.createDocumentFragment();

    while ((match = marker.exec(value))) {
      found = true;

      if (match.index > offset) {
        replacement.appendChild(ownerDocument.createTextNode(value.slice(offset, match.index)));
      }

      replacement.appendChild(ownerDocument.createComment(match[1]));
      offset = match.index + match[0].length;
    }

    if (!found) continue;

    if (offset < value.length) {
      replacement.appendChild(ownerDocument.createTextNode(value.slice(offset)));
    }

    text.parentNode?.replaceChild(replacement, text);
  }
}

function getHeadDescriptorAttribute(
  descriptor: TemplateElementDescriptor,
  name: string,
): string | undefined {
  return descriptor.attributes.find(([attribute]) => attribute.toLowerCase() === name)?.[1];
}

function matchesHydrationHeadElement(
  descriptor: TemplateElementDescriptor,
  element: Element,
): boolean {
  if (descriptor.tag === "title") return element.localName === "title";
  if (element.localName !== descriptor.tag.toLowerCase()) return false;

  if (descriptor.tag === "meta") {
    for (const name of ["charset", "name", "property", "http-equiv"]) {
      const expected = getHeadDescriptorAttribute(descriptor, name);
      if (expected !== undefined) {
        return element.getAttribute(name)?.toLowerCase() === expected.toLowerCase();
      }
    }

    return true;
  }

  if (descriptor.tag === "link") {
    const rel = getHeadDescriptorAttribute(descriptor, "rel");
    if (rel !== undefined && element.getAttribute("rel")?.toLowerCase() !== rel.toLowerCase()) {
      return false;
    }

    const href = getHeadDescriptorAttribute(descriptor, "href");
    return href === undefined || element.getAttribute("href") === href;
  }

  return false;
}

function findHydrationHeadElement(
  start: Node | null,
  descriptor: TemplateElementDescriptor,
): Element | undefined {
  let current = start;

  while (current) {
    if (current.nodeType === 1 && matchesHydrationHeadElement(descriptor, current as Element)) {
      return current as Element;
    }

    current = current.nextSibling;
  }

  return undefined;
}

function ensureTitleHydrationSlots(descriptor: TemplateElementDescriptor, element: Element): void {
  const start = descriptor.children.find(
    (child): child is TemplateAnchorDescriptor =>
      child.kind === "anchor" && child.id.startsWith("start-"),
  );
  if (!start) return;

  const endId = start.id.slice("start-".length);
  const hasAnchor = (id: string): boolean => {
    let child = element.firstChild;

    while (child) {
      if (
        child.nodeType === Node.COMMENT_NODE &&
        getTemplateAnchorId((child as Comment).data) === id
      ) {
        return true;
      }

      child = child.nextSibling;
    }

    return false;
  };

  if (hasAnchor(start.id) && hasAnchor(endId)) return;

  // A streamed or route-level title can replace the template's original
  // title markup before hydration. Recreate the template's static prefix and
  // slot boundaries, keeping that server title as the first dynamic value.
  const ownerDocument = element.ownerDocument;
  const serverText = element.textContent ?? "";
  const nodes: Node[] = [];
  let insertedServerText = false;

  for (const child of descriptor.children) {
    if (child.kind === "text") {
      nodes.push(ownerDocument.createTextNode(child.value));
      continue;
    }

    if (child.kind !== "anchor") continue;

    nodes.push(ownerDocument.createComment(getTemplateAnchorMarker(child.id)));

    if (child.id === start.id && !insertedServerText) {
      if (serverText) nodes.push(ownerDocument.createTextNode(serverText));
      insertedServerText = true;
    }
  }

  element.replaceChildren(...nodes);
}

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
function parseServerTemplate(markup: string): TemplateElementDescriptor;
function parseServerTemplate(markup: string, fragmentRoot: true): TemplateFragmentDescriptor;
function parseServerTemplate(markup: string, fragmentRoot = false): TemplateRootDescriptor {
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

  if (fragmentRoot) {
    return { kind: "fragment", children: roots };
  }

  if (roots.length !== 1 || roots[0].kind !== "element") {
    throw new Error("[vynn]: A compiled template must contain exactly one root element.");
  }

  return roots[0];
}

function describeDOMNode(node: Node): TemplateNodeDescriptor {
  if (node.nodeType === Node.TEXT_NODE) {
    return { kind: "text", value: node.nodeValue ?? "" };
  }

  if (node.nodeType === Node.COMMENT_NODE) {
    const value = (node as Comment).data;

    const anchorId = getTemplateAnchorId(value);
    if (anchorId !== undefined) {
      return { kind: "anchor", id: anchorId };
    }

    if (value === EMPTY_TEXT_SSR_MARKER) {
      return { kind: "text", value: "" };
    }

    throw new Error("[vynn]: Unsupported comment in a compiled template.");
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    throw new Error("[vynn]: Unsupported node in a compiled template.");
  }

  const element = node as Element;

  const children: TemplateNodeDescriptor[] = [];
  let child = element.firstChild;

  while (child) {
    children.push(describeDOMNode(child));
    child = child.nextSibling;
  }

  return {
    kind: "element",
    tag: element.localName,
    attributes: Array.from(element.attributes, (attribute): [string, string] => [
      attribute.name,
      attribute.value,
    ]),
    children,
  };
}

function describeDOMFragment(root: DocumentFragment): TemplateFragmentDescriptor {
  const children: TemplateNodeDescriptor[] = [];
  let child = root.firstChild;

  while (child) {
    children.push(describeDOMNode(child));
    child = child.nextSibling;
  }

  return { kind: "fragment", children };
}

function createTemplateBlueprint(root: TemplateRootDescriptor): TemplateBlueprint {
  const steps: TemplateNodeDescriptor[] = [];

  const visit = (node: TemplateNodeDescriptor, parent?: TemplateContainerDescriptor): void => {
    node.index = steps.length;
    node.parent = parent;
    steps.push(node);

    if (node.kind === "element" || node.kind === "fragment") {
      for (const child of node.children) visit(child, node);
    }
  };

  visit(root);

  return { steps };
}

function createTemplateInstance(blueprint: TemplateBlueprint): TemplateInstance {
  return {
    ...blueprint,
    nodes: [],
    cursor: 1,
    hydrating: false,
  };
}

function getTemplateNode(
  instance: TemplateInstance,
  descriptor: TemplateNodeDescriptor,
): TemplateRuntimeNode | undefined {
  const index = descriptor.index;
  return index === undefined ? undefined : instance.nodes[index];
}

function registerTemplateNode(
  instance: TemplateInstance,
  descriptor: TemplateNodeDescriptor,
  node: TemplateRuntimeNode,
): void {
  const index = descriptor.index;
  if (index === undefined) {
    throw new Error("[vynn]: A template node has no blueprint index.");
  }

  const previous = instance.nodes[index];

  // Hydration can replace an initially mapped node with the claimed server
  // node. Do not leave the discarded node retaining this template instance.
  if (
    previous &&
    previous !== node &&
    templateInstances.get(previous as object) === instance
  ) {
    templateInstances.delete(previous as object);
    templateDescriptors.delete(previous as object);
  }

  instance.nodes[index] = node;
  templateDescriptors.set(node as object, descriptor);
  templateInstances.set(node as object, instance);
}

function createSSRTemplateNode(
  descriptor: TemplateNodeDescriptor,
  instance: TemplateInstance,
  namespace: string,
): SSR_NODE {
  if (descriptor.kind === "fragment") {
    const fragment = new SSR_FRAGMENT(namespace);
    registerTemplateNode(instance, descriptor, fragment);
    fragment.appendChild(createSSRComment(TEMPLATE_FRAGMENT_START_SSR_MARKER));
    for (const child of descriptor.children) {
      fragment.appendChild(createSSRTemplateNode(child, instance, namespace));
    }
    fragment.appendChild(createSSRComment(TEMPLATE_FRAGMENT_END_SSR_MARKER));
    return fragment;
  }

  if (descriptor.kind === "text") {
    const node = createSSRText(descriptor.value);
    registerTemplateNode(instance, descriptor, node);
    return node;
  }

  if (descriptor.kind === "anchor") {
    const node = createSSRComment(getTemplateAnchorMarker(descriptor.id));
    registerTemplateNode(instance, descriptor, node);
    return node;
  }

  const element = withDOMNamespace(namespace, () => createSSRNode(descriptor.tag));

  for (const [name, value] of descriptor.attributes) {
    element.attributes[name] = value;
  }

  registerTemplateNode(instance, descriptor, element);

  const childNamespace = getChildDOMNamespace(element.namespaceURI, descriptor.tag);

  for (const child of descriptor.children) {
    element.appendChild(createSSRTemplateNode(child, instance, childNamespace));
  }

  return element;
}

function createDOMElement(tag: string, namespace: string): Element {
  return namespace === HTML_NAMESPACE
    ? document.createElement(tag)
    : document.createElementNS(namespace, tag);
}

function createHydratedTemplatePlaceholder(
  descriptor: TemplateNodeDescriptor,
  parent: Node,
  namespace = parent instanceof Element ? parent.namespaceURI : HTML_NAMESPACE,
): Node {
  if (descriptor.kind === "fragment") {
    throw new Error("[vynn]: A nested rootless template cannot be a child descriptor.");
  }

  if (descriptor.kind === "text") {
    return document.createTextNode(descriptor.value);
  }

  if (descriptor.kind === "anchor") {
    return document.createComment(getTemplateAnchorMarker(descriptor.id));
  }

  const childNamespace = parent instanceof Element
    ? getChildDOMNamespace(parent.namespaceURI, parent.localName, descriptor.tag)
    : getChildDOMNamespace(namespace, "#fragment", descriptor.tag);
  const element = createDOMElement(descriptor.tag, childNamespace);

  for (const [name, value] of descriptor.attributes) {
    element.setAttribute(name, value);
  }

  return element;
}

function findHydrationFragmentEnd(start: Comment, end?: Node): Comment | undefined {
  let depth = 0;
  let current: Node | null = start;

  while (current && current !== end) {
    if (current.nodeType === Node.COMMENT_NODE) {
      const value = (current as Comment).data;

      if (value === TEMPLATE_FRAGMENT_START_SSR_MARKER) {
        depth++;
      } else if (value === TEMPLATE_FRAGMENT_END_SSR_MARKER) {
        depth--;
        if (depth === 0) return current as Comment;
      }
    }

    current = current.nextSibling;
  }

  return undefined;
}

function findHydrationAnchor(
  parent: Node,
  descriptor: TemplateAnchorDescriptor,
  start: Node | null = parent.firstChild,
  end?: Node,
): Comment {
  const marker = getTemplateAnchorMarker(descriptor.id);
  let current = start;
  let firstFragmentEnd: Comment | undefined;
  let sawFirstFragment = false;

  while (current && current !== end) {
    if (current.nodeType === Node.COMMENT_NODE) {
      const comment = current as Comment;
      const value = comment.data;

      if (value === TEMPLATE_FRAGMENT_START_SSR_MARKER) {
        const fragmentEnd = findHydrationFragmentEnd(comment, end);

        if (fragmentEnd) {
          if (!sawFirstFragment) {
            // The first fragment is the dynamic component range being mapped.
            // Its trailing slot can belong to the template we are hydrating.
            // Search inside it, but skip nested component ranges.
            sawFirstFragment = true;
            firstFragmentEnd = fragmentEnd;
          } else {
            // Later ranges are nested/sibling component output. Their slot IDs
            // must not satisfy this template's own slot lookup.
            current = fragmentEnd.nextSibling;
            continue;
          }
        }
      } else if (
        value === TEMPLATE_FRAGMENT_END_SSR_MARKER &&
        current === firstFragmentEnd
      ) {
        firstFragmentEnd = undefined;
      }

      if (getTemplateAnchorId(value) === descriptor.id) {
        return comment;
      }
    }

    current = current.nextSibling;
  }

  throw new Error("[vynn]: Missing dynamic child anchor " + JSON.stringify(marker) + ".");
}
/**
 * Maps static template nodes in the hydrated DOM without consuming hydration
 * claims. Dynamic SSR children are skipped up to their trailing slot marker;
 * the insertion helper claims those children before rendering that slot.
 */
function isHydrationTemplateNodeCompatible(
  descriptor: TemplateNodeDescriptor,
  node: Node,
  parent: Node,
  namespace = parent instanceof Element ? parent.namespaceURI : HTML_NAMESPACE,
): boolean {
  if (descriptor.kind === "fragment") return false;
  if (descriptor.kind === "text") return node.nodeType === Node.TEXT_NODE;

  if (descriptor.kind === "anchor") {
    return (
      node.nodeType === Node.COMMENT_NODE &&
      getTemplateAnchorId((node as Comment).data) === descriptor.id
    );
  }

  const childNamespace = parent instanceof Element
    ? getChildDOMNamespace(parent.namespaceURI, parent.localName, descriptor.tag)
    : getChildDOMNamespace(namespace, "#fragment", descriptor.tag);

  return (
    node.nodeType === Node.ELEMENT_NODE &&
    (node as Element).localName === descriptor.tag.toLowerCase() &&
    (node as Element).namespaceURI === childNamespace
  );
}

function mapHydratedTemplateNode(
  descriptor: TemplateNodeDescriptor,
  node: Node,
  instance: TemplateInstance,
): void {
  registerTemplateNode(instance, descriptor, node);

  if (descriptor.kind !== "element" || node.nodeType !== Node.ELEMENT_NODE) return;

  const parent = node as Element;
  let cursor: Node | null = parent.firstChild;

  for (const childDescriptor of descriptor.children) {
    if (childDescriptor.kind === "anchor") {
      const anchor = findHydrationAnchor(parent, childDescriptor, cursor);
      registerTemplateNode(instance, childDescriptor, anchor);
      cursor = anchor.nextSibling;
      continue;
    }

    if (
      parent.localName === "head" &&
      childDescriptor.kind === "element" &&
      ["title", "meta", "link"].includes(childDescriptor.tag.toLowerCase())
    ) {
      const metadata = findHydrationHeadElement(cursor, childDescriptor);
      if (metadata) {
        if (childDescriptor.tag.toLowerCase() === "title") {
          ensureTitleHydrationSlots(childDescriptor, metadata);
        }
        mapHydratedTemplateNode(childDescriptor, metadata, instance);
        cursor = metadata.nextSibling;
        continue;
      }

      const placeholder = createHydratedTemplatePlaceholder(childDescriptor, parent);
      parent.insertBefore(placeholder, cursor);
      mapHydratedTemplateNode(childDescriptor, placeholder, instance);
      continue;
    }

    if (cursor && isHydrationTemplateNodeCompatible(childDescriptor, cursor, parent)) {
      const current = cursor;
      mapHydratedTemplateNode(childDescriptor, current, instance);
      cursor = current.nextSibling;
      continue;
    }

    const placeholder = createHydratedTemplatePlaceholder(childDescriptor, parent);
    parent.insertBefore(placeholder, cursor);
    mapHydratedTemplateNode(childDescriptor, placeholder, instance);
  }
}

function mapTemplateFragmentChildren(
  descriptor: TemplateFragmentDescriptor,
  parent: Node,
  namespace: string,
  instance: TemplateInstance,
  start: Node | null,
  end?: Node,
): void {
  let cursor = start;

  for (const childDescriptor of descriptor.children) {
    if (childDescriptor.kind === "anchor") {
      const anchor = findHydrationAnchor(parent, childDescriptor, cursor, end);
      registerTemplateNode(instance, childDescriptor, anchor);
      cursor = anchor.nextSibling;
      continue;
    }

    const current = cursor && cursor !== end ? cursor : null;
    if (current && isHydrationTemplateNodeCompatible(childDescriptor, current, parent, namespace)) {
      mapHydratedTemplateNode(childDescriptor, current, instance);
      cursor = current.nextSibling;
      continue;
    }

    const placeholder = createHydratedTemplatePlaceholder(childDescriptor, parent, namespace);
    parent.insertBefore(placeholder, current ?? end ?? null);
    mapHydratedTemplateNode(childDescriptor, placeholder, instance);
  }
}


function mapHydratedTemplateFragment(
  descriptor: TemplateFragmentDescriptor,
  range: { start: Comment; end: Comment },
  namespace: string,
  instance: TemplateInstance,
): void {
  const parent = range.start.parentNode;
  if (!parent || range.end.parentNode !== parent) {
    throw new Error("[vynn]: A hydrated rootless-template range is detached.");
  }

  let rangeCursor: Node | null = range.start;
  while (rangeCursor && rangeCursor !== range.end) rangeCursor = rangeCursor.nextSibling;
  if (rangeCursor !== range.end) {
    throw new Error("[vynn]: A hydrated rootless-template range is not ordered.");
  }

  mapTemplateFragmentChildren(
    descriptor,
    parent,
    namespace,
    instance,
    range.start.nextSibling,
    range.end,
  );
}

function insertHydratedNode(
  parent: Node,
  descriptor: TemplateNodeDescriptor,
  node: Node,
  instance: TemplateInstance,
): void {
  const parentDescriptor = descriptor.parent;

  if (!parentDescriptor) {
    parent.appendChild(node);
    return;
  }

  const index = parentDescriptor.children.indexOf(descriptor);

  for (let previousIndex = index - 1; previousIndex >= 0; previousIndex--) {
    const previous = getTemplateNode(instance, parentDescriptor.children[previousIndex]);

    if (previous instanceof Node && previous.parentNode === parent) {
      parent.insertBefore(node, previous.nextSibling);
      return;
    }
  }

  for (let nextIndex = index + 1; nextIndex < parentDescriptor.children.length; nextIndex++) {
    const next = getTemplateNode(instance, parentDescriptor.children[nextIndex]);

    if (next instanceof Node && next.parentNode === parent) {
      parent.insertBefore(node, next);
      return;
    }
  }

  parent.insertBefore(node, parent.firstChild);
}

function claimTemplateNode(descriptor: TemplateNodeDescriptor, instance: TemplateInstance): void {
  const parentDescriptor = descriptor.parent;
  const parent = parentDescriptor
    ? parentDescriptor.kind === "fragment"
      ? instance.fragmentRange?.start.parentNode ?? undefined
      : getTemplateNode(instance, parentDescriptor) as Element | undefined
    : undefined;

  if (descriptor.kind === "anchor") {
    if (!parent) {
      throw new Error("[vynn]: A dynamic child anchor must have a template parent.");
    }

    if (parentDescriptor?.kind === "fragment") {
      const range = instance.fragmentRange;
      if (!range || range.start.parentNode !== parent) {
        throw new Error("[vynn]: A rootless-template anchor has no hydration range.");
      }
      const index = parentDescriptor.children.indexOf(descriptor);
      const previousDescriptor = index > 0 ? parentDescriptor.children[index - 1] : undefined;
      const previous = previousDescriptor ? getTemplateNode(instance, previousDescriptor) : undefined;
      const start = previous instanceof Node && previous.parentNode === parent
        ? previous.nextSibling
        : range.start.nextSibling;
      registerTemplateNode(instance, descriptor, findHydrationAnchor(parent, descriptor, start, range.end));
      return;
    }

    registerTemplateNode(instance, descriptor, findHydrationAnchor(parent, descriptor));
    return;
  }

  if (descriptor.kind === "fragment") {
    throw new Error("[vynn]: A fragment root cannot be claimed as a child node.");
  }

  if (descriptor.kind === "element") {
    const namespace = parent instanceof Element
      ? getChildDOMNamespace(parent.namespaceURI, parent.localName, descriptor.tag)
      : getElementNamespace(descriptor.tag);
    const existing = getTemplateNode(instance, descriptor);
    const isHeadMetadata =
      parentDescriptor?.kind === "element" &&
      parentDescriptor.tag === "head" &&
      ["title", "meta", "link"].includes(descriptor.tag.toLowerCase());

    // Metadata is deliberately excluded from the global hydration queue.
    // The document template already mapped these nodes directly.
    if (
      isHeadMetadata &&
      existing instanceof Element &&
      (!parent || existing.parentNode === parent)
    ) {
      registerTemplateNode(instance, descriptor, existing);
      return;
    }

    const claimed = claimHydrationElement<Element>();

    if (!claimed && existing instanceof Element && (!parent || existing.parentNode === parent)) {
      registerTemplateNode(instance, descriptor, existing);
      return;
    }

    const claimedParent = claimed?.parentNode ?? null;
    const claimedNext = claimed?.nextSibling ?? null;
    let element: Element;

    const claimedCompatible = isHydrationElementCompatible(claimed, descriptor.tag, namespace);

    if (claimed && claimedCompatible) {
      element = claimed;
    } else {
      element = createDOMElement(descriptor.tag, namespace);

      for (const [name, value] of descriptor.attributes) {
        element.setAttribute(name, value);
      }

      if (claimedParent) {
        claimedParent.insertBefore(
          element,
          claimedNext?.parentNode === claimedParent ? claimedNext : null,
        );
      } else if (parent) {
        const current = existing instanceof Element ? existing : undefined;
        if (current && current.parentNode === parent) current.remove();
        insertHydratedNode(parent, descriptor, element, instance);
      }
    }

    const current = existing instanceof Element ? existing : undefined;
    if (current && current !== element && current.parentNode === parent) {
      current.remove();
    }

    if (parent && element.parentNode !== parent) {
      insertHydratedNode(parent, descriptor, element, instance);
    }

    registerTemplateNode(instance, descriptor, element);
    return;
  }

  const existing = getTemplateNode(instance, descriptor);

  // The hydration scanner skips <title> contents together with the metadata
  // element, so static title text must not consume a body text claim.
  if (
    parentDescriptor?.kind === "element" &&
    parentDescriptor.tag === "title" &&
    existing instanceof Text &&
    (!parent || existing.parentNode === parent)
  ) {
    registerTemplateNode(instance, descriptor, existing);
    return;
  }

  const claimed = claimHydrationText();
  const claimedParent = claimed?.parentNode ?? null;
  const claimedNext = claimed?.nextSibling ?? null;
  let text: Text;

  if (!claimed && existing instanceof Text && (!parent || existing.parentNode === parent)) {
    synchronizeHydrationText(existing, descriptor.value);
    registerTemplateNode(instance, descriptor, existing);
    return;
  }

  if (synchronizeHydrationText(claimed, descriptor.value)) {
    text = claimed;
  } else {
    text = document.createTextNode(descriptor.value);
    if (claimedParent) {
      claimedParent.insertBefore(
        text,
        claimedNext?.parentNode === claimedParent ? claimedNext : null,
      );
    } else if (parent) {
      const current = existing instanceof Text ? existing : undefined;
      if (current && current.parentNode === parent) current.remove();
      insertHydratedNode(parent, descriptor, text, instance);
    }
  }

  const current = existing instanceof Text ? existing : undefined;
  if (current && current !== text && current.parentNode === parent) {
    current.remove();
  }

  if (parent && text.parentNode !== parent) {
    insertHydratedNode(parent, descriptor, text, instance);
  }

  registerTemplateNode(instance, descriptor, text);
}

function claimTemplateThrough(instance: TemplateInstance, target: TemplateNodeDescriptor): void {
  const targetIndex = target.index;

  if (targetIndex === undefined) {
    throw new Error("[vynn]: A template node does not belong to its template.");
  }

  while (instance.cursor <= targetIndex) {
    const descriptor = instance.steps[instance.cursor++];
    claimTemplateNode(descriptor, instance);
  }
}

function getTemplateData(
  markup: string,
  namespace: string,
  fragmentRoot = false,
): TemplateData {
  const key =
    (import.meta.env.SSR ? "server:" : "client:") +
    namespace + ":" + (fragmentRoot ? "fragment:" : "element:") + markup;
  const cached = templateDataCache.get(key);
  if (cached) return cached;

  // Fallback JSX elements are emitted as empty one-tag templates. Creating
  // those roots directly avoids HTML fragment-parser special cases for
  // document and remaining context-sensitive elements such as <html>, <head>,
  // <body>, and <option>, while still using the single $template API.
  const simpleVoid = /^<([A-Za-z][A-Za-z0-9:._-]*)\s*>$/.exec(markup);
  const simplePair = /^<([A-Za-z][A-Za-z0-9:._-]*)>\s*<\/\1\s*>$/.exec(markup);
  const simpleTag = fragmentRoot
    ? undefined
    : simplePair?.[1] ??
      (simpleVoid && voidElements.has(simpleVoid[1].toLowerCase()) ? simpleVoid[1] : undefined);

  if (import.meta.env.SSR) {
    const descriptor: TemplateRootDescriptor = fragmentRoot
      ? parseServerTemplate(markup, true)
      : simpleTag
        ? { kind: "element", tag: simpleTag, attributes: [], children: [] }
        : parseServerTemplate(markup);
    const data: TemplateData = {
      descriptor,
      blueprint: createTemplateBlueprint(descriptor),
      simpleTag,
      fragmentRoot,
    };

    templateDataCache.set(key, data);
    return data;
  }

  if (simpleTag) {
    const data = { simpleTag };
    templateDataCache.set(key, data);
    return data;
  }

  if (fragmentRoot) {
    const template = document.createElement("template");
    template.innerHTML = namespace === SVG_NAMESPACE ? "<svg>" + markup + "</svg>" : markup;
    const data: TemplateData = { template, fragmentRoot: true };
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
  if (descriptor.kind === "fragment") {
    const fragment = new SSR_FRAGMENT(namespace);
    fragment.appendChild(createSSRComment(TEMPLATE_FRAGMENT_START_SSR_MARKER));
    for (const child of descriptor.children) {
      fragment.appendChild(createSSRStaticTemplateNode(child, namespace));
    }
    fragment.appendChild(createSSRComment(TEMPLATE_FRAGMENT_END_SSR_MARKER));
    return fragment;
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
function createDynamicTemplateFactory<
  T extends Element | DocumentFragment | SSR_FRAGMENT = Element,
>(
  markup: string,
  fragmentRoot = false,
): () => T {
  const rootTag = /^<([A-Za-z][A-Za-z0-9:._-]*)/.exec(markup)?.[1] ?? "div";

  return function template(): T {
    const namespace = fragmentRoot ? getCurrentDOMNamespace() : getElementNamespace(rootTag);
    const data = getTemplateData(markup, namespace, fragmentRoot);

    if (import.meta.env.SSR) {
      const instance = createTemplateInstance(data.blueprint!);
      return createSSRTemplateNode(data.descriptor!, instance, namespace) as unknown as T;
    }

    const fragment = data.template?.content.cloneNode(true) as DocumentFragment | undefined;

    if (fragmentRoot) {
      const root = document.createDocumentFragment();
      if (namespace === SVG_NAMESPACE) {
        const svgWrapper = fragment?.firstElementChild;
        while (svgWrapper?.firstChild) root.appendChild(svgWrapper.firstChild);
      } else if (fragment) {
        root.append(...Array.from(fragment.childNodes));
      }

      normalizeTemplateTextAnchors(root);
      return (dynamicTemplateHydrator?.(root, namespace, data) ??
        initializeDynamicTemplate(root, namespace, data)) as T;
    }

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
    return (dynamicTemplateHydrator?.(root as Element, namespace, data) ??
      initializeDynamicTemplate(root as Element, namespace, data)) as T;
  };
}

/**
 * Associates a freshly created template with its own static DOM nodes.
 *
 * This bookkeeping is needed outside hydration too: a parent and a nested
 * component can both contain a slot named "$v0". Resolving slots by scanning
 * for the first matching comment is ambiguous once the child's nodes have
 * been inserted into the parent's rootless fragment.
 */
function initializeDynamicTemplate(
  root: Element | DocumentFragment,
  namespace: string,
  data: TemplateData,
): Element | DocumentFragment {
  if (data.fragmentRoot) {
    const fragment = root as DocumentFragment;
    const descriptor =
      data.descriptor?.kind === "fragment"
        ? data.descriptor
        : (data.descriptor = describeDOMFragment(fragment));
    const blueprint =
      data.blueprint ?? (data.blueprint = createTemplateBlueprint(descriptor));
    const instance = createTemplateInstance(blueprint);

    registerTemplateNode(instance, descriptor, fragment);
    mapTemplateFragmentChildren(
      descriptor,
      fragment,
      namespace,
      instance,
      fragment.firstChild,
    );

    return fragment;
  }

  if (!(root instanceof Element)) return root;

  const descriptor =
    data.descriptor?.kind === "element"
      ? data.descriptor
      : (data.descriptor = describeDOMNode(root) as TemplateElementDescriptor);
  const blueprint =
    data.blueprint ?? (data.blueprint = createTemplateBlueprint(descriptor));
  const instance = createTemplateInstance(blueprint);

  registerTemplateNode(instance, descriptor, root);
  mapHydratedTemplateNode(descriptor, root, instance);

  return root;
}

/**
 * Hydrates a dynamic template candidate. This function is reachable only from
 * installDynamicTemplateHydration(), which is installed by the hydration entry.
 */
function hydrateDynamicTemplate(
  root: Element | DocumentFragment,
  namespace: string,
  data: TemplateData,
): Element | DocumentFragment {
  if (!isHydrationClaimActive()) {
    return initializeDynamicTemplate(root, namespace, data);
  }

  if (data.fragmentRoot) {
    const fragment = root as DocumentFragment;
    const descriptor =
      data.descriptor?.kind === "fragment"
        ? data.descriptor
        : (data.descriptor = describeDOMFragment(fragment));
    const blueprint =
      data.blueprint ?? (data.blueprint = createTemplateBlueprint(descriptor));
    const instance = createTemplateInstance(blueprint);
    const range = claimHydrationFragmentRange();

    if (!range) return root;

    instance.hydrating = true;
    instance.fragmentRange = range;
    registerTemplateNode(instance, descriptor, fragment);
    mapHydratedTemplateFragment(descriptor, range, namespace, instance);

    setHydratedTemplateFragmentNodes(fragment, () => {
      const nodes: Node[] = [];
      let current: Node | null = range.start;
      while (current) {
        nodes.push(current);
        if (current === range.end) break;
        current = current.nextSibling;
      }
      return nodes;
    });

    fragment.replaceChildren();

    if (!instance.steps.some((step) => step.kind === "anchor")) {
      const last = instance.steps.at(-1);
      if (last) claimTemplateThrough(instance, last);
      finishHydratedTemplate(fragment);
    }

    return fragment;
  }

  if (!(root instanceof Element)) return root;

  // A factory's immutable descriptor graph is built once and shared by every
  // instance, rather than allocating descriptor Maps for each rendered row.
  const descriptor =
    data.descriptor?.kind === "element"
      ? data.descriptor
      : (data.descriptor = describeDOMNode(root) as TemplateElementDescriptor);
  const blueprint =
    data.blueprint ?? (data.blueprint = createTemplateBlueprint(descriptor));
  const instance = createTemplateInstance(blueprint);
  instance.hydrating = true;

  const claimed = claimHydrationElement<Element>();
  const claimedParent = claimed?.parentNode ?? null;
  const claimedNext = claimed?.nextSibling ?? null;
  let hydratedRoot: Element;

  const claimedCompatible = isHydrationElementCompatible(
    claimed,
    descriptor.tag,
    namespace,
  );

  if (claimed && claimedCompatible) {
    hydratedRoot = claimed;
  } else {
    hydratedRoot = root;

    if (claimed) {
      hydratedRoot.replaceChildren();
      while (claimed.firstChild) {
        hydratedRoot.appendChild(claimed.firstChild);
      }
    }

    if (claimedParent instanceof Document) {
      claimedParent.replaceChild(hydratedRoot, claimed as Node);
    } else if (claimedParent) {
      claimedParent.insertBefore(
        hydratedRoot,
        claimedNext?.parentNode === claimedParent ? claimedNext : null,
      );
    }
  }

  normalizeTemplateTextAnchors(hydratedRoot);
  registerTemplateNode(instance, descriptor, hydratedRoot);
  mapHydratedTemplateNode(descriptor, hydratedRoot, instance);

  if (!instance.steps.some((step) => step.kind === "anchor")) {
    const last = instance.steps.at(-1);
    if (last) claimTemplateThrough(instance, last);

    // Anchor-free templates have no dynamic child claims left to coordinate.
    // Retire their per-instance indexes now instead of keeping them attached
    // to every hydrated DOM node until a later compiler finalizer runs.
    finishHydratedTemplate(hydratedRoot);
  }

  return hydratedRoot;
}

function resolveHydratedTemplateNode(node: Node): Node {
  const instance = templateInstances.get(node as object);
  const descriptor = templateDescriptors.get(node as object);

  if (!instance?.hydrating || !descriptor) return node;

  claimTemplateThrough(instance, descriptor);
  return (getTemplateNode(instance, descriptor) as Node | undefined) ?? node;
}

function claimHydratedTemplateAnchor(parent: Node, id: string): Node | undefined {
  const instance = templateInstances.get(parent as object);
  const parentDescriptor = templateDescriptors.get(parent as object);

  if (
    !instance ||
    !parentDescriptor ||
    (parentDescriptor.kind !== "element" && parentDescriptor.kind !== "fragment")
  ) {
    return undefined;
  }

  const descriptor = parentDescriptor.children.find(
    (child): child is TemplateAnchorDescriptor => child.kind === "anchor" && child.id === id,
  );

  if (!descriptor) {
    throw new Error("[vynn]: Missing dynamic child anchor " + JSON.stringify(id) + ".");
  }

  if (instance.hydrating) {
    claimTemplateThrough(instance, descriptor);
  }

  const node = getTemplateNode(instance, descriptor);
  if (node instanceof Node) return node;

  if (parentDescriptor.kind === "fragment") {
    const range = instance.fragmentRange;
    if (!range) return undefined;
    return findHydrationAnchor(parent, descriptor, range.start.nextSibling, range.end);
  }

  return findHydrationAnchor(parent, descriptor);
}

function finishHydratedTemplate(root: Node): void {
  const instance = templateInstances.get(root as object);
  if (!instance?.hydrating) return;

  const last = instance.steps.at(-1);
  if (last) claimTemplateThrough(instance, last);

  // Completed instances no longer need node-to-blueprint associations.
  instance.hydrating = false;

  for (const node of instance.nodes) {
    if (node && templateInstances.get(node as object) === instance) {
      templateInstances.delete(node as object);
      templateDescriptors.delete(node as object);
    }
  }

  instance.nodes.length = 0;
}

/** Creates a reusable factory for a JSX subtree with no runtime bindings. */
export function $staticTemplate<T extends Element = Element>(markup: string): () => T {
  return createStaticTemplateFactory<T>(markup);
}

/** Creates a reusable factory for a JSX template with runtime bindings. */
export function $template<T extends Element = Element>(markup: string): () => T;
export function $template<T extends DocumentFragment = DocumentFragment>(
  markup: string,
  fragmentRoot: true,
): () => T;
export function $template<
  T extends Element | DocumentFragment | SSR_FRAGMENT = Element,
>(markup: string, fragmentRoot = false): () => T {
  return createDynamicTemplateFactory<T>(markup, fragmentRoot);
}

/** Gets the first child in a template's authored child sequence. */
export function $child<E extends Node | SSR_NODE = Element>(
  parent: Element | DocumentFragment | SSR_ELEMENT | SSR_FRAGMENT,
): E {
  const instance = templateInstances.get(parent as object);
  const parentDescriptor = templateDescriptors.get(parent as object);

  if (instance && (parentDescriptor?.kind === "element" || parentDescriptor?.kind === "fragment")) {
    const descriptor = parentDescriptor.children[0];
    if (!descriptor) {
      throw new Error("[vynn]: A compiled template child is missing from the DOM.");
    }

    const child = getTemplateNode(instance, descriptor);
    if (child) return (dynamicTemplateNodeResolver?.(child as Node) ?? child) as E;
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

  const instance = templateInstances.get(node as object);
  const descriptor = templateDescriptors.get(node as object);
  const parentDescriptor = descriptor ? descriptor.parent : undefined;

  if (instance && descriptor && parentDescriptor) {
    const index = parentDescriptor.children.indexOf(descriptor);
    const nextDescriptor = parentDescriptor.children[index + count];
    const next = nextDescriptor ? getTemplateNode(instance, nextDescriptor) : undefined;
    if (next) return (dynamicTemplateNodeResolver?.(next as Node) ?? next) as E;
  }

  let sibling: Node | SSR_NODE | null = node;
  while (count-- > 0) {
    sibling = sibling?.nextSibling ?? null;
  }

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
export function $claimTemplateAnchor(
  parent: Element | DocumentFragment | SSR_ELEMENT | SSR_FRAGMENT,
  id: string,
): Node | SSR_NODE {
  if (import.meta.env.SSR) {
    const serverParent = parent as SSR_ELEMENT | SSR_FRAGMENT;
    const anchor = serverParent.children.find(
      (child): child is SSR_COMMENT =>
        child instanceof SSR_COMMENT && getTemplateAnchorId(child.value) === id,
    );

    if (anchor) return anchor;
    throw new Error("[vynn]: Missing dynamic child anchor " + JSON.stringify(id) + ".");
  }

  const element = parent as Element | DocumentFragment;
  const mapped = claimHydratedTemplateAnchor(element, id);
  if (mapped) return mapped;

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
export function $finishTemplate(root: Element | DocumentFragment | SSR_ELEMENT | SSR_FRAGMENT): void {
  if (import.meta.env.SSR) return;
  dynamicTemplateFinisher?.(root as Node);
}
