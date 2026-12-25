import {
  claimHydrationElement,
  claimHydrationText,
  isHydrationClaimActive,
  isHydrationElementCompatible,
  synchronizeHydrationText,
} from "../client/hydration-runtime";
import { EMPTY_TEXT_SSR_MARKER } from "../const";
import {
  getChildDOMNamespace,
  getElementNamespace,
  HTML_NAMESPACE,
  SVG_NAMESPACE,
  withDOMNamespace,
} from "./namespace";
import {
  getRenderHostOrUndefined,
  type RenderNode,
  type RenderNodeKind,
} from "../host";
import {
  createRenderComment,
  createRenderText,
  getRenderElementName,
  getRenderElementNamespace,
  getRenderNodeFirstChild,
  getRenderNodeKind,
  getRenderNodeNextSibling,
  getRenderNodeParent,
  getRenderNodeText,
  insertRenderNodeBefore,
  removeRenderNode,
} from "../dom/node-operations";
import {
  createSSRComment,
  createSSRNode,
  createSSRText,
  SSR_COMMENT,
  SSR_ELEMENT,
  SSR_NODE,
  SSR_TEXT,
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

type TemplateRuntimeNode = Node | SSR_NODE;

function createTemplateText(value: string): TemplateRuntimeNode {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (import.meta.env.SSR) {
    return (operations ? operations.createText(value) : createSSRText(value)) as TemplateRuntimeNode;
  }
  return createRenderText(value);
}

function createTemplateComment(value: string): TemplateRuntimeNode {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (import.meta.env.SSR) {
    return (operations ? operations.createComment(value) : createSSRComment(value)) as TemplateRuntimeNode;
  }
  return createRenderComment(value);
}

function createTemplateElement(tag: string, namespace: string): TemplateRuntimeNode {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations) return operations.createElement(tag, namespace) as TemplateRuntimeNode;
  return import.meta.env.SSR
    ? withDOMNamespace(namespace, () => createSSRNode(tag))
    : namespace === HTML_NAMESPACE
      ? document.createElement(tag)
      : document.createElementNS(namespace, tag);
}

function insertTemplateNode(
  parent: TemplateRuntimeNode,
  child: TemplateRuntimeNode,
  before: TemplateRuntimeNode | null = null,
): void {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (
    operations &&
    operations.isNode(parent) &&
    operations.isNode(child) &&
    (before === null || operations.isNode(before))
  ) {
    insertRenderNodeBefore(
      parent as unknown as Node,
      child as unknown as Node,
      before as unknown as Node | null,
    );
    return;
  }

  if (parent instanceof SSR_ELEMENT) {
    parent.insertBefore(child as SSR_NODE, before as SSR_NODE | null);
    return;
  }

  insertRenderNodeBefore(
    parent as Node,
    child as Node,
    before as Node | null,
  );
}

function isTemplateNode(value: unknown): value is TemplateRuntimeNode {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations) return operations.isNode(value);
  return value instanceof SSR_NODE ||
    (typeof Node !== "undefined" && value instanceof Node);
}

function getTemplateNodeKind(node: TemplateRuntimeNode): RenderNodeKind {
  if (node instanceof SSR_ELEMENT) return "element";
  if (node instanceof SSR_TEXT) return "text";
  if (node instanceof SSR_COMMENT) return "comment";
  return getRenderNodeKind(node as Node);
}

function getTemplateElementName(node: TemplateRuntimeNode): string {
  if (node instanceof SSR_ELEMENT) return node.type;
  return getRenderElementName(node as Node);
}

function getTemplateNodeNamespace(node: TemplateRuntimeNode): string | null {
  if (node instanceof SSR_ELEMENT) return node.namespaceURI;
  return getRenderElementNamespace(node as Node);
}

function getTemplateNodeParent(node: TemplateRuntimeNode): TemplateRuntimeNode | null {
  if (node instanceof SSR_NODE) return node.parent;
  return getRenderNodeParent(node as Node) as TemplateRuntimeNode | null;
}

function getTemplateNodeFirstChild(node: TemplateRuntimeNode): TemplateRuntimeNode | null {
  if (node instanceof SSR_ELEMENT) return node.firstChild;
  return getRenderNodeFirstChild(node as Node) as TemplateRuntimeNode | null;
}

function getTemplateNodeNextSibling(node: TemplateRuntimeNode): TemplateRuntimeNode | null {
  if (node instanceof SSR_NODE) return node.nextSibling;
  return getRenderNodeNextSibling(node as Node) as TemplateRuntimeNode | null;
}

function getTemplateNodeText(node: TemplateRuntimeNode): string {
  if (node instanceof SSR_TEXT || node instanceof SSR_COMMENT) return node.value;
  return getRenderNodeText(node as Node);
}

function removeTemplateNode(node: TemplateRuntimeNode): void {
  if (node instanceof SSR_NODE) {
    node.parent?.removeChild(node);
    return;
  }

  removeRenderNode(node as Node);
}

function clearTemplateChildren(parent: TemplateRuntimeNode): void {
  let child = getTemplateNodeFirstChild(parent);
  while (child) {
    const next = getTemplateNodeNextSibling(child);
    removeTemplateNode(child);
    child = next;
  }
}

function getTemplateAttribute(
  element: TemplateRuntimeNode,
  name: string,
): string | null {
  const host = getRenderHostOrUndefined();
  if (host?.attributes && host.nodes.isNode(element)) {
    return host.attributes.get(element, name);
  }
  if (element instanceof SSR_ELEMENT) return element.attributes[name] ?? null;
  return (element as Element).getAttribute(name);
}

function getTemplateAttributeEntries(
  element: TemplateRuntimeNode,
): Array<[string, string]> {
  const host = getRenderHostOrUndefined();
  if (host?.attributes && host.nodes.isNode(element)) {
    return host.attributes.entries(element);
  }
  if (element instanceof SSR_ELEMENT) return Object.entries(element.attributes);
  return Array.from(
    (element as Element).attributes,
    (attribute): [string, string] => [attribute.name, attribute.value],
  );
}

function setTemplateAttribute(
  element: TemplateRuntimeNode,
  name: string,
  value: string,
): void {
  const host = getRenderHostOrUndefined();
  if (host?.attributes && host.nodes.isNode(element)) {
    host.attributes.set(element, name, value);
    return;
  }

  if (element instanceof SSR_ELEMENT) {
    element.attributes[name] = value;
    return;
  }

  (element as Element).setAttribute(name, value);
}


type TemplateBlueprint = {
  readonly steps: TemplateNodeDescriptor[];
};

type TemplateInstance = TemplateBlueprint & {
  readonly nodes: Array<TemplateRuntimeNode | undefined>;
  cursor: number;
  hydrating: boolean;
};

type TemplateTargetTable = {
  readonly nodes: Array<TemplateRuntimeNode | undefined>;
  readonly instance?: TemplateInstance;
  readonly descriptors?: readonly TemplateNodeDescriptor[];
};

type TemplateData = {
  descriptor?: TemplateElementDescriptor;
  blueprint?: TemplateBlueprint;
  template?: TemplateRuntimeNode;
  documentRoot?: Element;
  simpleTag?: string;
};

type StaticTemplateData = {
  descriptor?: TemplateElementDescriptor;
  template?: TemplateRuntimeNode;
  documentRoot?: Element;
  simpleTag?: string;
};

const templateInstances = new WeakMap<object, TemplateInstance>();
const templateDescriptors = new WeakMap<object, TemplateNodeDescriptor>();
const templateTargetTables = new WeakMap<object, TemplateTargetTable>();
const templateDataCache = new Map<string, TemplateData>();
const staticTemplateDataCache = new Map<string, StaticTemplateData>();

type StaticTemplateHydrator = (root: Element) => Element;
type DynamicTemplateHydrator = (
  root: Element,
  namespace: string,
  data: TemplateData,
  targetPaths: readonly (readonly number[])[],
) => Element;

let staticTemplateHydrator: StaticTemplateHydrator | undefined;
let dynamicTemplateHydrator: DynamicTemplateHydrator | undefined;
let dynamicTemplateNodeResolver: ((node: Node) => Node) | undefined;
let dynamicTemplateAnchorResolver:
  | ((parent: Element, id: string) => Node | undefined)
  | undefined;
let dynamicTemplateFinisher: ((root: Element) => void) | undefined;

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
  dynamicTemplateAnchorResolver = claimHydratedTemplateAnchor;
  dynamicTemplateFinisher = finishHydratedTemplate;
}

function parseTemplateFragment(markup: string, namespace: string): TemplateRuntimeNode {
  const templates = getRenderHostOrUndefined()?.templates;
  if (templates) return templates.parseFragment(markup, namespace) as TemplateRuntimeNode;

  const template = document.createElement("template");
  template.innerHTML = namespace === SVG_NAMESPACE ? "<svg>" + markup + "</svg>" : markup;
  return template.content;
}

function parseTemplateDocument(markup: string): Element {
  const templates = getRenderHostOrUndefined()?.templates;
  if (templates) return templates.parseDocument(markup) as Element;

  return new DOMParser().parseFromString(markup, "text/html").documentElement;
}

function cloneTemplateNode<NodeType extends TemplateRuntimeNode>(node: NodeType): NodeType {
  const host = getRenderHostOrUndefined();
  if (host?.templates && host.nodes.isNode(node)) {
    return host.templates.clone(node) as NodeType;
  }

  if (node instanceof Node) return node.cloneNode(true) as NodeType;
  throw new TypeError("[vynn/render]: Cannot clone an SSR node through the DOM template factory.");
}

function getFirstTemplateElement(parent: TemplateRuntimeNode): Element | undefined {
  let child = getTemplateNodeFirstChild(parent);

  while (child) {
    if (getTemplateNodeKind(child) === "element") return child as Element;
    child = getTemplateNodeNextSibling(child);
  }

  return undefined;
}

function getTemplateFragmentRoot(
  fragment: TemplateRuntimeNode,
  namespace: string,
): Element | undefined {
  const first = getFirstTemplateElement(fragment);
  if (!first || namespace !== SVG_NAMESPACE) return first;
  return getFirstTemplateElement(first as TemplateRuntimeNode);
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

function isDocumentHeadDescendant(descriptor: TemplateNodeDescriptor): boolean {
  let parent = descriptor.parent;

  while (parent) {
    if (parent.tag.toLowerCase() === "head") return true;
    parent = parent.parent;
  }

  return false;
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
  const operations = getRenderHostOrUndefined()?.nodes;

  if (operations?.isNode(root)) {
    const textNodes: RenderNode[] = [];
    const pending: RenderNode[] = [root as RenderNode];

    // Snapshot the original text nodes first. Newly-created text pieces must
    // not be re-scanned during the same normalization pass.
    while (pending.length > 0) {
      const node = pending.pop()!;
      if (operations.kind(node) === "text") textNodes.push(node);

      let child = operations.firstChild(node);
      while (child) {
        pending.push(child);
        child = operations.nextSibling(child);
      }
    }

    const marker = /<!--(\$v(?:~[A-Za-z0-9_-]+|s?[A-Za-z0-9_-]+)|vynn:slot:(?:start-)?[A-Za-z0-9_-]+)-->/g;

    for (const text of textNodes) {
      const value = operations.text(text);
      marker.lastIndex = 0;

      let match: RegExpExecArray | null;
      let offset = 0;
      let found = false;
      const replacement: RenderNode[] = [];

      while ((match = marker.exec(value))) {
        found = true;

        if (match.index > offset) {
          replacement.push(operations.createText(value.slice(offset, match.index)));
        }

        replacement.push(operations.createComment(match[1]));
        offset = match.index + match[0].length;
      }

      if (!found) continue;

      if (offset < value.length) {
        replacement.push(operations.createText(value.slice(offset)));
      }

      const parent = operations.parent(text);
      if (!parent) continue;

      for (const node of replacement) {
        operations.insertBefore(parent, node, text);
      }
      operations.remove(text);
    }

    return;
  }

  // Preserve standalone DOM usage when no platform host is installed.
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
  const tag = descriptor.tag.toLowerCase();
  const elementName = getTemplateElementName(element);
  if (tag === "title") return elementName === "title";
  if (elementName !== tag) return false;

  if (tag === "meta") {
    for (const name of ["charset", "name", "property", "http-equiv"]) {
      const expected = getHeadDescriptorAttribute(descriptor, name);
      if (expected !== undefined) {
        return getTemplateAttribute(element, name)?.toLowerCase() === expected.toLowerCase();
      }
    }

    return true;
  }

  if (tag === "link") {
    const rel = getHeadDescriptorAttribute(descriptor, "rel");
    if (rel !== undefined && getTemplateAttribute(element, "rel")?.toLowerCase() !== rel.toLowerCase()) {
      return false;
    }

    const href = getHeadDescriptorAttribute(descriptor, "href");
    return href === undefined || getTemplateAttribute(element, "href") === href;
  }

  return false;
}

function findHydrationHeadElement(
  start: Node | null,
  descriptor: TemplateElementDescriptor,
): Element | undefined {
  let current = start;

  while (current) {
    if (
      getTemplateNodeKind(current) === "element" &&
      matchesHydrationHeadElement(descriptor, current as Element)
    ) {
      return current as Element;
    }

    current = getTemplateNodeNextSibling(current) as Node | null;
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
    let child = getTemplateNodeFirstChild(element) as Node | null;

    while (child) {
      if (
        getTemplateNodeKind(child) === "comment" &&
        getTemplateAnchorId(getTemplateNodeText(child)) === id
      ) {
        return true;
      }

      child = getTemplateNodeNextSibling(child) as Node | null;
    }

    return false;
  };

  if (hasAnchor(start.id) && hasAnchor(endId)) return;

  // The HTML parser treats title children as RCDATA, so serialized comment
  // markers become text. Split those markers back into hydration slots first.
  const serverText = getTemplateNodeText(element);
  const nodes: Node[] = [];
  let insertedServerText = false;

  for (const child of descriptor.children) {
    if (child.kind === "text") {
      nodes.push(createTemplateText(child.value) as Node);
      continue;
    }

    if (child.kind !== "anchor") continue;

    nodes.push(createTemplateComment(getTemplateAnchorMarker(child.id)) as Node);

    if (child.id === start.id && !insertedServerText) {
      if (serverText) nodes.push(createTemplateText(serverText) as Node);
      insertedServerText = true;
    }
  }

  clearTemplateChildren(element);
  for (const node of nodes) insertTemplateNode(element, node);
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

function describeDOMNode(node: Node): TemplateNodeDescriptor {
  const kind = getTemplateNodeKind(node);

  if (kind === "text") {
    return { kind: "text", value: getTemplateNodeText(node) };
  }

  if (kind === "comment") {
    const value = getTemplateNodeText(node);

    const anchorId = getTemplateAnchorId(value);
    if (anchorId !== undefined) {
      return { kind: "anchor", id: anchorId };
    }

    if (value === EMPTY_TEXT_SSR_MARKER) {
      return { kind: "text", value: "" };
    }

    throw new Error("[vynn]: Unsupported comment in a compiled template.");
  }

  if (kind !== "element") {
    throw new Error("[vynn]: Unsupported node in a compiled template.");
  }

  const element = node as Element;

  const children: TemplateNodeDescriptor[] = [];
  let child = getTemplateNodeFirstChild(element) as Node | null;

  while (child) {
    children.push(describeDOMNode(child));
    child = getTemplateNodeNextSibling(child) as Node | null;
  }

  return {
    kind: "element",
    tag: getTemplateElementName(element),
    attributes: getTemplateAttributeEntries(element),
    children,
  };
}

function createTemplateBlueprint(root: TemplateElementDescriptor): TemplateBlueprint {
  const steps: TemplateNodeDescriptor[] = [];

  const visit = (node: TemplateNodeDescriptor, parent?: TemplateElementDescriptor): void => {
    node.index = steps.length;
    node.parent = parent;
    steps.push(node);

    if (node.kind === "element") {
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

function getTemplateDescriptorAtPath(
  root: TemplateNodeDescriptor,
  path: readonly number[],
): TemplateNodeDescriptor {
  let descriptor = root;

  for (const index of path) {
    if (descriptor.kind !== "element") {
      throw new Error("[vynn]: A compiled template target traverses through a non-element node.");
    }

    const child = descriptor.children[index];
    if (!child) {
      throw new Error("[vynn]: A compiled template target is missing from its template.");
    }

    descriptor = child;
  }

  return descriptor;
}

function getTemplateChildAt(
  parent: TemplateRuntimeNode,
  index: number,
): TemplateRuntimeNode | undefined {
  const operations = getRenderHostOrUndefined()?.nodes;

  // Native DOM exposes indexed childNodes access. Retain the RenderHost
  // fallback for hosts whose nodes are opaque objects.
  if (!operations || (typeof Node !== "undefined" && parent instanceof Node)) {
    return (parent as Node).childNodes.item(index) ?? undefined;
  }

  let child = operations.firstChild(parent as RenderNode);
  for (let current = 0; child && current < index; current++) {
    child = operations.nextSibling(child);
  }

  return child ? (child as TemplateRuntimeNode) : undefined;
}

function resolveTemplateTargetsFromDOM(
  root: Element,
  targetPaths: readonly (readonly number[])[],
): TemplateRuntimeNode[] {
  const nodes = new Array<TemplateRuntimeNode>(targetPaths.length);
  const paths = new Map<string, TemplateRuntimeNode>();
  paths.set("", root);

  for (let targetId = 0; targetId < targetPaths.length; targetId++) {
    const path = targetPaths[targetId]!;
    let parentPath: number[] = [];
    let parent = root;

    for (const index of path) {
      const key = [...parentPath, index].join(".");
      let node = paths.get(key);

      if (!node) {
        const next = getTemplateChildAt(parent, index);
        if (!next) {
          throw new Error(
            "[vynn]: A compiled template target path does not exist in the instantiated template.",
          );
        }
        node = next;
        paths.set(key, node);
      }

      parent = node as Element;
      parentPath = [...parentPath, index];
    }

    nodes[targetId] = parent;
  }

  return nodes;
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
  if (descriptor.kind === "text") {
    const node = createTemplateText(descriptor.value) as SSR_NODE;
    registerTemplateNode(instance, descriptor, node);
    return node;
  }

  if (descriptor.kind === "anchor") {
    const node = createTemplateComment(getTemplateAnchorMarker(descriptor.id)) as SSR_NODE;
    registerTemplateNode(instance, descriptor, node);
    return node;
  }

  const element = withDOMNamespace(
    namespace,
    () => createTemplateElement(descriptor.tag, namespace) as SSR_ELEMENT,
  );

  for (const [name, value] of descriptor.attributes) {
    setTemplateAttribute(element, name, value);
  }

  registerTemplateNode(instance, descriptor, element);

  const childNamespace = getChildDOMNamespace(
    getTemplateNodeNamespace(element) ?? HTML_NAMESPACE,
    descriptor.tag,
  );

  for (const child of descriptor.children) {
    insertTemplateNode(element, createSSRTemplateNode(child, instance, childNamespace));
  }

  return element;
}

function createDOMElement(tag: string, namespace: string): Element {
  return createTemplateElement(tag, namespace) as Element;
}

function createHydratedTemplatePlaceholder(
  descriptor: TemplateNodeDescriptor,
  parent: Element,
): Node {
  if (descriptor.kind === "text") {
    return createTemplateText(descriptor.value) as Node;
  }

  if (descriptor.kind === "anchor") {
    return createTemplateComment(getTemplateAnchorMarker(descriptor.id)) as Node;
  }

  const namespace = getChildDOMNamespace(
    getTemplateNodeNamespace(parent) ?? HTML_NAMESPACE,
    getTemplateElementName(parent),
    descriptor.tag,
  );
  const element = createDOMElement(descriptor.tag, namespace);

  for (const [name, value] of descriptor.attributes) {
    setTemplateAttribute(element, name, value);
  }

  return element;
}

function findHydrationAnchor(
  parent: Element,
  descriptor: TemplateAnchorDescriptor,
  start: Node | null = getTemplateNodeFirstChild(parent) as Node | null,
): Comment {
  const marker = getTemplateAnchorMarker(descriptor.id);
  let current = start;

  while (current) {
    if (
      getTemplateNodeKind(current) === "comment" &&
      getTemplateAnchorId(getTemplateNodeText(current)) === descriptor.id
    ) {
      return current as Comment;
    }

    current = getTemplateNodeNextSibling(current) as Node | null;
  }

  const children: string[] = [];
  let child = getTemplateNodeFirstChild(parent as unknown as TemplateRuntimeNode);

  while (child) {
    const kind = getTemplateNodeKind(child);
    const value = kind === "element"
      ? "<" + getTemplateElementName(child) + ">"
      : getTemplateNodeText(child);
    children.push(kind + ":" + JSON.stringify(value));
    child = getTemplateNodeNextSibling(child);
  }

  throw new Error(
    "[vynn]: Missing dynamic child anchor " +
      JSON.stringify(marker) +
      " under <" +
      getTemplateElementName(parent as unknown as TemplateRuntimeNode) +
      "> (" +
      (parent.namespaceURI || "unknown namespace") +
      "). Children: " +
      children.join(", "),
  );
}

/**
 * Maps static template nodes in the hydrated DOM without consuming hydration
 * claims. Dynamic SSR children are skipped up to their trailing slot marker;
 * the insertion helper claims those children before rendering that slot.
 */
function isHydrationTemplateNodeCompatible(
  descriptor: TemplateNodeDescriptor,
  node: Node,
  parent: Element,
): boolean {
  const kind = getTemplateNodeKind(node);

  if (descriptor.kind === "text") return kind === "text";

  if (descriptor.kind === "anchor") {
    return (
      kind === "comment" &&
      getTemplateAnchorId(getTemplateNodeText(node)) === descriptor.id
    );
  }

  const parentNamespace = getTemplateNodeNamespace(parent as TemplateRuntimeNode) ?? HTML_NAMESPACE;
  const parentName = getTemplateElementName(parent as TemplateRuntimeNode);
  const namespace = getChildDOMNamespace(parentNamespace, parentName, descriptor.tag);

  const actualName = getTemplateElementName(node);
  const actualNamespace = getTemplateNodeNamespace(node);
  const compatible =
    kind === "element" &&
    actualName.toLowerCase() === descriptor.tag.toLowerCase() &&
    actualNamespace === namespace;

  return compatible;
}

function mapHydratedTemplateNode(
  descriptor: TemplateNodeDescriptor,
  node: Node,
  instance: TemplateInstance,
): void {
  registerTemplateNode(instance, descriptor, node);

  if (descriptor.kind !== "element" || getTemplateNodeKind(node) !== "element") return;

  const parent = node as Element;
  const parentName = getTemplateElementName(node);
  if (parentName === "title") ensureTitleHydrationSlots(descriptor, parent);
  let cursor: Node | null = getTemplateNodeFirstChild(parent) as Node | null;

  for (const childDescriptor of descriptor.children) {
    if (childDescriptor.kind === "anchor") {
      const anchor = findHydrationAnchor(parent, childDescriptor, cursor);
      registerTemplateNode(instance, childDescriptor, anchor);
      cursor = getTemplateNodeNextSibling(anchor) as Node | null;
      continue;
    }

    if (
      parentName === "head" &&
      childDescriptor.kind === "element" &&
      ["title", "meta", "link"].includes(childDescriptor.tag.toLowerCase())
    ) {
      const metadata = findHydrationHeadElement(cursor, childDescriptor);
      if (metadata) {
        if (childDescriptor.tag.toLowerCase() === "title") {
          ensureTitleHydrationSlots(childDescriptor, metadata);
        }
        mapHydratedTemplateNode(childDescriptor, metadata, instance);
        cursor = getTemplateNodeNextSibling(metadata) as Node | null;
        continue;
      }

      const placeholder = createHydratedTemplatePlaceholder(childDescriptor, parent);
      insertTemplateNode(parent, placeholder, cursor);
      mapHydratedTemplateNode(childDescriptor, placeholder, instance);
      continue;
    }

    if (cursor && isHydrationTemplateNodeCompatible(childDescriptor, cursor, parent)) {
      const current = cursor;
      mapHydratedTemplateNode(childDescriptor, current, instance);
      cursor = getTemplateNodeNextSibling(current) as Node | null;
      continue;
    }

    const placeholder = createHydratedTemplatePlaceholder(childDescriptor, parent);
    insertTemplateNode(parent, placeholder, cursor);
    mapHydratedTemplateNode(childDescriptor, placeholder, instance);
  }
}

function insertHydratedNode(
  parent: Element,
  descriptor: TemplateNodeDescriptor,
  node: Node,
  instance: TemplateInstance,
): void {
  const parentDescriptor = descriptor.parent;

  if (!parentDescriptor) {
    insertTemplateNode(parent, node);
    return;
  }

  const index = parentDescriptor.children.indexOf(descriptor);

  for (let previousIndex = index - 1; previousIndex >= 0; previousIndex--) {
    const previous = getTemplateNode(instance, parentDescriptor.children[previousIndex]);

    if (previous instanceof Node && getTemplateNodeParent(previous) === parent) {
      insertTemplateNode(parent, node, getTemplateNodeNextSibling(previous) as Node | null);
      return;
    }
  }

  for (let nextIndex = index + 1; nextIndex < parentDescriptor.children.length; nextIndex++) {
    const next = getTemplateNode(instance, parentDescriptor.children[nextIndex]);

    if (next instanceof Node && getTemplateNodeParent(next) === parent) {
      insertTemplateNode(parent, node, next);
      return;
    }
  }

  insertTemplateNode(parent, node, getTemplateNodeFirstChild(parent) as Node | null);
}

function claimTemplateNode(descriptor: TemplateNodeDescriptor, instance: TemplateInstance): void {
  const parentDescriptor = descriptor.parent;
  const parent = parentDescriptor
    ? (getTemplateNode(instance, parentDescriptor) as Element | undefined)
    : undefined;

  // The document head descendants are excluded from the global hydration queues. Their nodes
  // are mapped directly from the authored document template instead.
  if (isDocumentHeadDescendant(descriptor)) {
    const existing = getTemplateNode(instance, descriptor);
    if (isTemplateNode(existing) && (!parent || getTemplateNodeParent(existing) === parent)) {
      registerTemplateNode(instance, descriptor, existing);
      return;
    }
  }

  if (descriptor.kind === "anchor") {
    if (!parent) {
      throw new Error("[vynn]: A dynamic child anchor must have a template parent.");
    }

    registerTemplateNode(instance, descriptor, findHydrationAnchor(parent, descriptor));
    return;
  }

  if (descriptor.kind === "element") {
    const namespace = parent
      ? getChildDOMNamespace(
          getTemplateNodeNamespace(parent as TemplateRuntimeNode) ?? HTML_NAMESPACE,
          getTemplateElementName(parent as TemplateRuntimeNode),
          descriptor.tag,
        )
      : getElementNamespace(descriptor.tag);
    const existing = getTemplateNode(instance, descriptor);
    const claimed = claimHydrationElement<Element>();

    if (!claimed && existing && getTemplateNodeKind(existing) === "element" &&
      (!parent || getTemplateNodeParent(existing) === parent)) {
      registerTemplateNode(instance, descriptor, existing);
      return;
    }

    const claimedParent = claimed
      ? getTemplateNodeParent(claimed) as Node | null
      : null;
    const claimedNext = claimed
      ? getTemplateNodeNextSibling(claimed) as Node | null
      : null;
    let element: Element;

    const claimedCompatible = isHydrationElementCompatible(claimed, descriptor.tag, namespace);

    if (claimed && claimedCompatible) {
      element = claimed;
    } else {
      element = createDOMElement(descriptor.tag, namespace);

      for (const [name, value] of descriptor.attributes) {
        setTemplateAttribute(element, name, value);
      }

      if (claimedParent) {
        insertTemplateNode(
          claimedParent,
          element,
          claimedNext && getTemplateNodeParent(claimedNext) === claimedParent
            ? claimedNext
            : null,
        );
      } else if (parent) {
        const current = existing && getTemplateNodeKind(existing) === "element"
          ? existing as Element
          : undefined;
        if (current && getTemplateNodeParent(current) === parent) removeTemplateNode(current);
        insertHydratedNode(parent, descriptor, element, instance);
      }
    }

    const current = existing && getTemplateNodeKind(existing) === "element"
      ? existing as Element
      : undefined;
    if (current && current !== element && getTemplateNodeParent(current) === parent) {
      removeTemplateNode(current);
    }

    if (parent && getTemplateNodeParent(element) !== parent) {
      insertHydratedNode(parent, descriptor, element, instance);
    }

    registerTemplateNode(instance, descriptor, element);
    return;
  }

  const existing = getTemplateNode(instance, descriptor);

  // The hydration scanner skips <title> contents together with the metadata
  // element, so static title text must not consume a body text claim.
  if (
    parentDescriptor?.tag === "title" &&
    existing && getTemplateNodeKind(existing) === "text" &&
    (!parent || getTemplateNodeParent(existing) === parent)
  ) {
    registerTemplateNode(instance, descriptor, existing);
    return;
  }

  const claimed = claimHydrationText();
  const claimedParent = claimed ? getTemplateNodeParent(claimed) as Node | null : null;
  const claimedNext = claimed ? getTemplateNodeNextSibling(claimed) as Node | null : null;
  let text: Text;

  if (!claimed && existing && getTemplateNodeKind(existing) === "text" &&
    (!parent || getTemplateNodeParent(existing) === parent)) {
    synchronizeHydrationText(existing as Text, descriptor.value);
    registerTemplateNode(instance, descriptor, existing);
    return;
  }

  if (synchronizeHydrationText(claimed, descriptor.value)) {
    text = claimed;
  } else {
    text = createTemplateText(descriptor.value) as Text;
    if (claimedParent) {
      insertTemplateNode(
        claimedParent,
        text,
        claimedNext && getTemplateNodeParent(claimedNext) === claimedParent
          ? claimedNext
          : null,
      );
    } else if (parent) {
      const current = existing && getTemplateNodeKind(existing) === "text"
        ? existing as Text
        : undefined;
      if (current && getTemplateNodeParent(current) === parent) removeTemplateNode(current);
      insertHydratedNode(parent, descriptor, text, instance);
    }
  }

  const current = existing && getTemplateNodeKind(existing) === "text"
    ? existing as Text
    : undefined;
  if (current && current !== text && getTemplateNodeParent(current) === parent) {
    removeTemplateNode(current);
  }

  if (parent && getTemplateNodeParent(text) !== parent) {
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
      blueprint: createTemplateBlueprint(descriptor),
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
    const documentRoot = parseTemplateDocument(markup);

    if (getTemplateElementName(documentRoot) !== "html") {
      throw new Error("[vynn]: A document template must have an <html> root.");
    }

    normalizeTemplateTextAnchors(documentRoot);

    const data = { documentRoot };

    templateDataCache.set(key, data);
    return data;
  }

  const template = parseTemplateFragment(markup, namespace);
  const root = getTemplateFragmentRoot(template, namespace);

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
    const documentRoot = parseTemplateDocument(markup);

    if (getTemplateElementName(documentRoot) !== "html") {
      throw new Error("[vynn]: A document template must have an <html> root.");
    }

    normalizeTemplateTextAnchors(documentRoot);
    const data = { documentRoot };
    staticTemplateDataCache.set(key, data);
    return data;
  }

  const template = parseTemplateFragment(markup, namespace);
  const data = { template };
  staticTemplateDataCache.set(key, data);
  return data;
}

function createSSRStaticTemplateNode(
  descriptor: TemplateNodeDescriptor,
  namespace: string,
): SSR_NODE {
  if (descriptor.kind === "text") return createTemplateText(descriptor.value) as SSR_NODE;
  if (descriptor.kind === "anchor") {
    return createTemplateComment(getTemplateAnchorMarker(descriptor.id)) as SSR_NODE;
  }

  const element = withDOMNamespace(
    namespace,
    () => createTemplateElement(descriptor.tag, namespace) as SSR_ELEMENT,
  );
  for (const [name, value] of descriptor.attributes) {
    setTemplateAttribute(element, name, value);
  }

  const childNamespace = getChildDOMNamespace(
    getTemplateNodeNamespace(element) ?? HTML_NAMESPACE,
    descriptor.tag,
  );
  for (const child of descriptor.children) {
    insertTemplateNode(element, createSSRStaticTemplateNode(child, childNamespace));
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
      return cloneTemplateNode(data.documentRoot) as T;
    }

    let root: Element;

    if (data.simpleTag) {
      root = createDOMElement(data.simpleTag, namespace);
    } else {
      const fragment = cloneTemplateNode(data.template!);
      const templateRoot = getTemplateFragmentRoot(fragment, namespace);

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
  targetPaths: readonly (readonly number[])[] = [],
): () => T {
  const rootTag = /^<([A-Za-z][A-Za-z0-9:._-]*)/.exec(markup)?.[1] ?? "div";

  return function template(): T {
    const namespace = getElementNamespace(rootTag);
    const data = getTemplateData(markup, namespace);

    if (import.meta.env.SSR) {
      const instance = createTemplateInstance(data.blueprint!);
      const descriptors = targetPaths.map((path) =>
        getTemplateDescriptorAtPath(data.descriptor!, path),
      );
      const root = createSSRTemplateNode(data.descriptor!, instance, namespace);
      templateTargetTables.set(root, {
        nodes: descriptors.map((target) => getTemplateNode(instance, target)),
        instance,
        descriptors,
      });
      return root as unknown as T;
    }

    const fragment = data.template ? cloneTemplateNode(data.template) : undefined;
    const root = data.documentRoot
      ? cloneTemplateNode(data.documentRoot)
      : data.simpleTag
        ? createDOMElement(data.simpleTag, namespace)
        : fragment
          ? getTemplateFragmentRoot(fragment, namespace)
          : undefined;

    if (!root) {
      throw new Error("[vynn]: A compiled template must contain exactly one root element.");
    }

    normalizeTemplateTextAnchors(root);
    const hydratedRoot =
      dynamicTemplateHydrator?.(root as Element, namespace, data, targetPaths) ?? root;

    if (!templateTargetTables.has(hydratedRoot)) {
      templateTargetTables.set(hydratedRoot, {
        nodes: resolveTemplateTargetsFromDOM(hydratedRoot as Element, targetPaths),
      });
    }

    return hydratedRoot as T;
  };
}

/**
 * Hydrates a dynamic template candidate. This function is reachable only from
 * installDynamicTemplateHydration(), which is installed by the hydration entry.
 */
function hydrateDynamicTemplate(
  root: Element,
  namespace: string,
  data: TemplateData,
  targetPaths: readonly (readonly number[])[],
): Element {
  if (!isHydrationClaimActive()) return root;

  // A factory's immutable descriptor graph is built once and shared by every
  // instance, rather than allocating descriptor Maps for each rendered row.
  const descriptor =
    data.descriptor ?? (data.descriptor = describeDOMNode(root) as TemplateElementDescriptor);
  const blueprint =
    data.blueprint ?? (data.blueprint = createTemplateBlueprint(descriptor));
  const instance = createTemplateInstance(blueprint);
  instance.hydrating = true;

  const claimed = claimHydrationElement<Element>();
  const claimedParent = claimed
    ? getTemplateNodeParent(claimed) as Node | null
    : null;
  const claimedNext = claimed
    ? getTemplateNodeNextSibling(claimed) as Node | null
    : null;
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
      clearTemplateChildren(hydratedRoot);
      let child = getTemplateNodeFirstChild(claimed);
      while (child) {
        const next = getTemplateNodeNextSibling(child);
        insertTemplateNode(hydratedRoot, child);
        child = next;
      }
    }

    if (claimedParent instanceof Document) {
      insertTemplateNode(claimedParent, hydratedRoot, claimed as Node);
      removeTemplateNode(claimed as Node);
    } else if (claimedParent) {
      insertTemplateNode(
        claimedParent,
        hydratedRoot,
        claimedNext && getTemplateNodeParent(claimedNext) === claimedParent
          ? claimedNext
          : null,
      );
    }
  }

  normalizeTemplateTextAnchors(hydratedRoot);
  registerTemplateNode(instance, descriptor, hydratedRoot);
  mapHydratedTemplateNode(descriptor, hydratedRoot, instance);

  const targetDescriptors = targetPaths.map((path) =>
    getTemplateDescriptorAtPath(descriptor, path),
  );
  const targetNodes = targetDescriptors.map((target) =>
    getTemplateNode(instance, target),
  );
  templateTargetTables.set(hydratedRoot, {
    nodes: targetNodes,
    instance,
    descriptors: targetDescriptors,
  });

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

function claimHydratedTemplateAnchor(parent: Element, id: string): Node | undefined {
  const instance = templateInstances.get(parent as object);
  const parentDescriptor = templateDescriptors.get(parent as object);

  if (!instance || !parentDescriptor || parentDescriptor.kind !== "element") {
    return undefined;
  }

  const descriptor = parentDescriptor.children.find(
    (child): child is TemplateAnchorDescriptor => child.kind === "anchor" && child.id === id,
  );

  if (!descriptor) {
    throw new Error("[vynn]: Missing compiled dynamic child slot " + JSON.stringify(id) + ".");
  }

  if (instance.hydrating) {
    claimTemplateThrough(instance, descriptor);
  }

  const node = getTemplateNode(instance, descriptor);
  if (isTemplateNode(node)) return node as Node;

  return findHydrationAnchor(parent, descriptor);
}

function finishHydratedTemplate(root: Element): void {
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
export function $template<T extends Element = Element>(
  markup: string,
  targetPaths: readonly (readonly number[])[] = [],
): () => T {
  return createDynamicTemplateFactory<T>(markup, targetPaths);
}

/**
 * Retrieves a compiler-planned node reference from one template instance.
 * The lookup is O(1); hydration claims the corresponding descriptor lazily so
 * dynamic children are still processed in authored order.
 */
export function $templateTarget<E extends Element = Element>(
  root: Element | SSR_ELEMENT,
  targetId: number,
): E {
  const table = templateTargetTables.get(root as object);
  if (!table) {
    throw new Error("[vynn]: A compiled template target was requested after its target table was released.");
  }

  const descriptor = table.descriptors?.[targetId];
  if (table.instance && descriptor?.index !== undefined) {
    if (table.instance.hydrating) {
      claimTemplateThrough(table.instance, descriptor);
    }

    const claimed = getTemplateNode(table.instance, descriptor);
    if (claimed) return claimed as unknown as E;
  }

  const target = table.nodes[targetId];
  if (!target) {
    throw new Error("[vynn]: A compiled template target is missing from its template instance.");
  }

  return target as unknown as E;
}

/** Gets the first child in a template's authored child sequence. */
export function $child<E extends Element = Element>(parent: Element | SSR_ELEMENT): E {
  if (!import.meta.env.SSR && dynamicTemplateNodeResolver) {
    const instance = templateInstances.get(parent as object);
    const parentDescriptor = templateDescriptors.get(parent as object);

    if (instance && parentDescriptor?.kind === "element") {
      const descriptor = parentDescriptor.children[0];
      const child = descriptor ? getTemplateNode(instance, descriptor) : undefined;
      if (child) return (dynamicTemplateNodeResolver?.(child as Node) ?? child) as E;
    }
  }

  const node = getTemplateNodeFirstChild(parent as TemplateRuntimeNode);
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

  if (!import.meta.env.SSR && dynamicTemplateNodeResolver) {
    const instance = templateInstances.get(node as object);
    const descriptor = templateDescriptors.get(node as object);
    const parentDescriptor = descriptor ? descriptor.parent : undefined;

    if (instance && descriptor && parentDescriptor) {
      const index = parentDescriptor.children.indexOf(descriptor);
      const nextDescriptor = parentDescriptor.children[index + count];
      const next = nextDescriptor ? getTemplateNode(instance, nextDescriptor) : undefined;
      if (next) return (dynamicTemplateNodeResolver?.(next as Node) ?? next) as E;
    }
  }

  let sibling: Node | SSR_NODE | null = node;
  while (count-- > 0) {
    sibling = sibling
      ? getTemplateNodeNextSibling(sibling as TemplateRuntimeNode) as Node | SSR_NODE | null
      : null;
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
  let child = getTemplateNodeFirstChild(element) as Node | null;

  while (child) {
    if (
      getTemplateNodeKind(child) === "comment" &&
      getTemplateNodeText(child) === marker
    ) {
      return child;
    }

    child = getTemplateNodeNextSibling(child) as Node | null;
  }

  throw new Error("[vynn]: Missing dynamic child anchor " + JSON.stringify(marker) + ".");
}

/** Completes remaining static hydration claims and releases target references. */
export function $finishTemplate(root: Element | SSR_ELEMENT): void {
  if (!import.meta.env.SSR) {
    dynamicTemplateFinisher?.(root as Element);
  }
  templateTargetTables.delete(root as object);
}
