import { getOwner, getOwnerContextMap, type Owner } from "../life-cycle/owner";

export type HeadTag = "title" | "meta" | "link";

export type HeadGroup = {
  order: number;
  entries: HeadEntry[];
  initializing: boolean;
};

export type HeadEntry = {
  tag: HeadTag;
  attributes: Record<string, string>;
  children: string;
  identity: string;
  order: number;
  group?: HeadGroup;
};

export type HeadContext = {
  entries: HeadEntry[];
  groups: HeadGroup[];
  activeElements: Map<string, HTMLElement>;
  initialNodes: HTMLElement[];
  snapshots: WeakMap<HTMLElement, HeadSnapshot>;
  nextOrder: number;
  disposed: boolean;
};

type HeadSnapshot = {
  attributes: Array<[string, string]>;
  textContent: string | null;
};

const HEAD_CONTEXT = Symbol("vynn.core.head-context");
export const HEAD_GROUP_CONTEXT = Symbol("vynn.core.head-group");

function rootOwner(owner: Owner): Owner {
  let current = owner;
  while (current.parent) current = current.parent;
  return current;
}

function createContext(): HeadContext {
  const head = typeof document === "undefined" ? undefined : document.head;

  return {
    entries: [],
    groups: [],
    activeElements: new Map(),
    initialNodes: head ? Array.from(head.children) as HTMLElement[] : [],
    snapshots: new WeakMap(),
    nextOrder: 0,
    disposed: false
  };
}

export function getHeadContext(owner = getOwner()): HeadContext {
  if (!owner) {
    throw new Error("[vynn/core] Document head declarations require an active owner.");
  }

  const root = rootOwner(owner);
  const contextMap = getOwnerContextMap(root);
  let context = contextMap.get(HEAD_CONTEXT) as HeadContext | undefined;

  if (!context) {
    context = createContext();
    contextMap.set(HEAD_CONTEXT, context);

    root.cleanups ??= [];
    root.cleanups.push(() => {
      if (context!.disposed) return;
      context!.disposed = true;

      for (const [identity, element] of context!.activeElements) {
        restoreOrRemove(context!, identity, element);
      }

      context!.activeElements.clear();
      context!.entries.length = 0;
      context!.groups.length = 0;
    });
  }

  return context;
}

export function getHeadGroup(owner = getOwner()): HeadGroup | undefined {
  let current = owner;

  while (current) {
    const group = current.context?.get(HEAD_GROUP_CONTEXT) as HeadGroup | undefined;
    if (group) return group;
    current = current.parent;
  }

  return undefined;
}

export function createHeadGroup(order: number): HeadGroup {
  return { order, entries: [], initializing: true };
}

export function nextHeadOrder(context: HeadContext): number {
  return context.nextOrder++;
}

export function getHeadWinners(context: HeadContext): HeadEntry[] {
  const winners = new Map<string, HeadEntry>();

  for (const entry of context.entries) {
    winners.set(entry.identity, entry);
  }

  return Array.from(winners.values()).sort((left, right) => left.order - right.order);
}

function snapshot(element: HTMLElement): HeadSnapshot {
  return {
    attributes: Array.from(element.attributes, attribute => [attribute.name, attribute.value]),
    textContent: element.textContent
  };
}

export function restoreOrRemove(context: HeadContext, identity: string, element: HTMLElement): void {
  const original = context.snapshots.get(element);

  if (!original) {
    if (element.parentNode === document.head) element.remove();
    return;
  }

  for (const attribute of Array.from(element.attributes)) {
    element.removeAttribute(attribute.name);
  }

  for (const [name, value] of original.attributes) {
    element.setAttribute(name, value);
  }

  if (element.textContent !== original.textContent) {
    element.textContent = original.textContent;
  }

  context.snapshots.delete(element);
  void identity;
}

export function prepareHeadElement(
  context: HeadContext,
  identity: string,
  tag: HeadTag
): HTMLElement {
  const active = context.activeElements.get(identity);
  if (active) return active;

  const candidate = context.initialNodes.find(node =>
    node.localName === tag &&
    !Array.from(context.activeElements.values()).includes(node) &&
    headElementIdentity(node, tag) === identity
  );

  if (candidate) {
    if (!context.snapshots.has(candidate)) {
      context.snapshots.set(candidate, snapshot(candidate));
    }
    return candidate;
  }

  return document.createElement(tag);
}

export function headElementIdentity(element: Element, tag: HeadTag): string {
  if (tag === "title") return "title";

  if (tag === "meta") {
    const charset = element.getAttribute("charset");
    if (charset !== null) return "meta:charset";
    for (const name of ["name", "property", "http-equiv"]) {
      const value = element.getAttribute(name);
      if (value !== null) return "meta:" + name + ":" + value.toLowerCase();
    }
    return "meta:anonymous";
  }

  const rel = element.getAttribute("rel")?.toLowerCase() ?? "";
  const href = element.getAttribute("href") ?? "";
  return "link:" + rel + ":" + href;
}

export function disposeHeadContext(context: HeadContext): void {
  if (context.disposed) return;
  context.disposed = true;

  for (const [identity, element] of context.activeElements) {
    restoreOrRemove(context, identity, element);
  }

  context.activeElements.clear();
  context.entries.length = 0;
  context.groups.length = 0;
}
