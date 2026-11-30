import { EMPTY_TEXT_SSR_MARKER } from "../const";
import {
  claimHydrationElement,
  claimHydrationText,
  isHydrationClaimActive,
  isHydrationElementCompatible,
  synchronizeHydrationText,
} from "../client/hydration-runtime";
import { getChildDOMNamespace, getElementNamespace, HTML_NAMESPACE } from "./namespace";
import {
  getTemplateAnchorId,
  getTemplateAnchorMarker,
  normalizeTemplateTextAnchors,
} from "./$template-markers";
import type { DynamicTemplateHydrationRuntime } from "./$template";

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

type TemplateRuntimeNode = Node;

type TemplateBlueprint = {
  readonly steps: TemplateNodeDescriptor[];
};

type TemplateInstance = TemplateBlueprint & {
  readonly nodes: Array<TemplateRuntimeNode | undefined>;
  cursor: number;
  hydrating: boolean;
};

const templateInstances = new WeakMap<object, TemplateInstance>();
const templateDescriptors = new WeakMap<object, TemplateNodeDescriptor>();
const templateBlueprints = new WeakMap<object, TemplateBlueprint>();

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


function createDOMElement(tag: string, namespace: string): Element {
  return namespace === HTML_NAMESPACE
    ? document.createElement(tag)
    : document.createElementNS(namespace, tag);
}

function createHydratedTemplatePlaceholder(
  descriptor: TemplateNodeDescriptor,
  parent: Element,
): Node {
  if (descriptor.kind === "text") {
    return document.createTextNode(descriptor.value);
  }

  if (descriptor.kind === "anchor") {
    return document.createComment(getTemplateAnchorMarker(descriptor.id));
  }

  const namespace = getChildDOMNamespace(parent.namespaceURI, parent.localName, descriptor.tag);
  const element = createDOMElement(descriptor.tag, namespace);

  for (const [name, value] of descriptor.attributes) {
    element.setAttribute(name, value);
  }

  return element;
}

function findHydrationAnchor(
  parent: Element,
  descriptor: TemplateAnchorDescriptor,
  start: Node | null = parent.firstChild,
): Comment {
  const marker = getTemplateAnchorMarker(descriptor.id);
  let current = start;

  while (current) {
    if (
      current.nodeType === Node.COMMENT_NODE &&
      getTemplateAnchorId((current as Comment).data) === descriptor.id
    ) {
      return current as Comment;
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
  parent: Element,
): boolean {
  if (descriptor.kind === "text") return node.nodeType === Node.TEXT_NODE;

  if (descriptor.kind === "anchor") {
    return (
      node.nodeType === Node.COMMENT_NODE &&
      getTemplateAnchorId((node as Comment).data) === descriptor.id
    );
  }

  const namespace = getChildDOMNamespace(parent.namespaceURI, parent.localName, descriptor.tag);

  return (
    node.nodeType === Node.ELEMENT_NODE &&
    (node as Element).localName === descriptor.tag.toLowerCase() &&
    (node as Element).namespaceURI === namespace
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

function insertHydratedNode(
  parent: Element,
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
    ? (getTemplateNode(instance, parentDescriptor) as Element | undefined)
    : undefined;

  if (descriptor.kind === "anchor") {
    if (!parent) {
      throw new Error("[vynn]: A dynamic child anchor must have a template parent.");
    }

    registerTemplateNode(instance, descriptor, findHydrationAnchor(parent, descriptor));
    return;
  }

  if (descriptor.kind === "element") {
    const namespace = parent
      ? getChildDOMNamespace(parent.namespaceURI, parentDescriptor!.tag, descriptor.tag)
      : getElementNamespace(descriptor.tag);
    const existing = getTemplateNode(instance, descriptor);
    const isHeadMetadata =
      parentDescriptor?.tag === "head" &&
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
    parentDescriptor?.tag === "title" &&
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



function getTemplateBlueprint(root: Element, data: object): TemplateBlueprint {
  const cached = templateBlueprints.get(data);
  if (cached) return cached;

  const descriptor = describeDOMNode(root) as TemplateElementDescriptor;
  const blueprint = createTemplateBlueprint(descriptor);
  templateBlueprints.set(data, blueprint);
  return blueprint;
}

function getHydratedTemplateChild(parent: Element): Node | undefined {
  const instance = templateInstances.get(parent as object);
  const parentDescriptor = templateDescriptors.get(parent as object);

  if (!instance || parentDescriptor?.kind !== "element") return undefined;

  const descriptor = parentDescriptor.children[0];
  const child = descriptor ? getTemplateNode(instance, descriptor) : undefined;
  return child ? resolveHydratedTemplateNode(child) : undefined;
}

function getHydratedTemplateSibling(node: Node, count: number): Node | undefined {
  const instance = templateInstances.get(node as object);
  const descriptor = templateDescriptors.get(node as object);
  const parentDescriptor = descriptor?.parent;

  if (!instance || !descriptor || !parentDescriptor) return undefined;

  const index = parentDescriptor.children.indexOf(descriptor);
  const nextDescriptor = parentDescriptor.children[index + count];
  const next = nextDescriptor ? getTemplateNode(instance, nextDescriptor) : undefined;

  return next ? resolveHydratedTemplateNode(next) : undefined;
}

function hydrateDynamicTemplate(
  root: Element,
  namespace: string,
  data: object,
): Element {
  if (!isHydrationClaimActive()) return root;

  // The immutable descriptor graph is cached by factory data and shared by
  // every instance, rather than allocating descriptor maps for every row.
  const blueprint = getTemplateBlueprint(root, data);
  const instance = createTemplateInstance(blueprint);
  instance.hydrating = true;

  const claimed = claimHydrationElement<Element>();
  const claimedParent = claimed?.parentNode ?? null;
  const claimedNext = claimed?.nextSibling ?? null;
  let hydratedRoot: Element;

  const descriptor = instance.steps[0] as TemplateElementDescriptor;
  const claimedCompatible = isHydrationElementCompatible(claimed, descriptor.tag, namespace);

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
  if (node instanceof Node) return node;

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


export const dynamicTemplateHydration: DynamicTemplateHydrationRuntime = {
  hydrate: hydrateDynamicTemplate,
  getChild: getHydratedTemplateChild,
  getSibling: getHydratedTemplateSibling,
  resolveNode: resolveHydratedTemplateNode,
  resolveAnchor: claimHydratedTemplateAnchor,
  finish: finishHydratedTemplate,
};
