import {
  createHeadGroup,
  getHeadContext,
  HEAD_GROUP_CONTEXT,
  getHeadGroup,
  getHeadWinners,
  nextHeadOrder,
  prepareHeadElement,
  restoreOrRemove,
  type HeadEntry,
  type HeadTag
} from "../context/head-context";
import {
  createOwner,
  disposeOwner,
  getOwner,
  getOwnerContextMap,
  registerOwnerCleanup,
  runWithOwner
} from "../life-cycle/owner";
import { $renderEffect } from "../reactivity/effect";

export type HeadProps = Record<string, unknown>;
export type HeadPropsInput = HeadProps | (() => HeadProps);

const BOOLEAN_ATTRIBUTES = new Set([
  "allowfullscreen", "async", "autofocus", "autoplay", "checked", "controls",
  "default", "defer", "disabled", "formnovalidate", "hidden", "inert", "ismap",
  "itemscope", "loop", "multiple", "muted", "nomodule", "novalidate", "open",
  "playsinline", "readonly", "required", "reversed", "selected"
]);

const URL_ATTRIBUTES = new Set(["href", "imagesrcset", "src"]);

function normalizeAttributeName(name: string): string {
  if (!/^[A-Za-z_:][A-Za-z0-9:._-]*$/.test(name)) {
    throw new Error("[vynn/core] Invalid head attribute name: " + name);
  }
  return name === "className" ? "class" : name === "htmlFor" ? "for" : name.toLowerCase();
}

function normalizeURL(name: string, value: string): string {
  if (!URL_ATTRIBUTES.has(name)) return value;

  let normalized = "";
  for (const character of value.trim()) {
    if (character.charCodeAt(0) > 32) normalized += character;
  }

  normalized = normalized.toLowerCase();
  if (normalized.startsWith("javascript:") || normalized.startsWith("vbscript:")) {
    throw new Error("[vynn/core] Unsafe URL provided to a head attribute.");
  }

  return value;
}

function styleText(value: unknown): string {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return "";

  return Object.entries(value)
    .filter(([, item]) => item !== null && item !== undefined && item !== "")
    .map(([name, item]) => {
      const property = name.startsWith("--")
        ? name
        : name.replace(/[A-Z]/g, character => "-" + character.toLowerCase());
      return property + ":" + String(item).trim();
    })
    .join(";");
}

function textContent(value: unknown): string {
  if (value === null || value === undefined || typeof value === "boolean") return "";
  if (Array.isArray(value)) return value.map(textContent).join("");
  if (typeof value === "string" || typeof value === "number" || typeof value === "bigint") {
    return String(value);
  }
  if (typeof value === "function") return textContent((value as () => unknown)());
  return "";
}

function readEntry(
  tag: HeadTag,
  props: HeadProps,
  order: number,
  group?: HeadEntry["group"]
): HeadEntry {
  const attributes: Record<string, string> = {};
  let children = "";
  let key: string | undefined;

  for (const name of Object.keys(props)) {
    let value = props[name];
    if (typeof value === "function" && name !== "children") {
      value = (value as () => unknown)();
    }

    if (name === "children") {
      children = textContent(value);
      continue;
    }

    if (name === "ref" || name === "key" || /^on[A-Z]/.test(name)) {
      if (name === "key" && value != null && value !== false) key = String(value);
      continue;
    }

    if (value === null || value === undefined) continue;

    const attribute = normalizeAttributeName(name);
    if (attribute === "style") {
      const style = styleText(value);
      if (style) attributes.style = style;
      continue;
    }

    if (typeof value === "boolean" && BOOLEAN_ATTRIBUTES.has(attribute)) {
      if (value) attributes[attribute] = "";
      continue;
    }

    attributes[attribute] = normalizeURL(attribute, String(value));
  }

  let identity: string;

  if (tag === "title") {
    identity = "title";
  } else if (tag === "meta") {
    const charset = attributes.charset;
    if (charset !== undefined) identity = "meta:charset";
    else {
      const primary = ["name", "property", "http-equiv"].find(name => attributes[name] !== undefined);
      identity = primary
        ? "meta:" + primary + ":" + attributes[primary]!.toLowerCase()
        : key ? "meta:key:" + key : "meta:entry:" + order;
    }
  } else {
    const rel = attributes.rel?.toLowerCase() ?? "";
    const href = attributes.href ?? "";
    identity = key ? "link:key:" + key : "link:" + rel + ":" + href;
    if (!rel && !href && !key) identity = "link:entry:" + order;
  }

  return {
    tag,
    attributes,
    children,
    identity,
    order,
    ...(group ? { group } : {})
  };
}

function applyEntry(element: HTMLElement, entry: HeadEntry): void {
  for (const attribute of Array.from(element.attributes)) {
    element.removeAttribute(attribute.name);
  }

  for (const [name, value] of Object.entries(entry.attributes)) {
    element.setAttribute(name, value);
  }

  if (entry.tag === "title") {
    if (element.textContent !== entry.children) element.textContent = entry.children;
  }
}

function syncHead(context: ReturnType<typeof getHeadContext>): void {
  if (context.disposed || typeof document === "undefined") return;

  const winners = getHeadWinners(context);
  const next = new Map<string, HTMLElement>();

  for (const entry of winners) {
    const element = prepareHeadElement(context, entry.identity, entry.tag);
    applyEntry(element, entry);

    if (element.parentNode !== document.head) {
      document.head.appendChild(element);
    }

    next.set(entry.identity, element);
  }

  for (const [identity, element] of context.activeElements) {
    if (next.get(identity) === element) continue;
    restoreOrRemove(context, identity, element);
  }

  context.activeElements.clear();
  for (const [identity, element] of next) {
    context.activeElements.set(identity, element);
  }
}

function removeEntry(context: ReturnType<typeof getHeadContext>, entry: HeadEntry): void {
  const index = context.entries.indexOf(entry);
  if (index !== -1) context.entries.splice(index, 1);

  if (entry.group) {
    const groupIndex = entry.group.entries.indexOf(entry);
    if (groupIndex !== -1) entry.group.entries.splice(groupIndex, 1);
  }

  syncHead(context);
}

export function $registerHead<T extends HeadTag>(
  tag: T,
  props: HeadPropsInput
): HeadEntry {
  const owner = getOwner();
  if (!owner) throw new Error("[vynn/core] $registerHead() requires an active owner.");

  const context = getHeadContext(owner);
  const group = getHeadGroup(owner);
  const order = nextHeadOrder(context);
  const entry: HeadEntry = {
    tag,
    attributes: {},
    children: "",
    identity: tag === "title" ? "title" : tag + ":entry:" + order,
    order,
    ...(group ? { group } : {})
  };

  $renderEffect(() => {
    const definition = typeof props === "function" ? props() : props;
    const next = readEntry(tag, definition, order, group);
    entry.attributes = next.attributes;
    entry.children = next.children;
    entry.identity = next.identity;

    if (!context.entries.includes(entry)) context.entries.push(entry);
    if (group && !group.entries.includes(entry)) group.entries.push(entry);
    if (!group?.initializing) syncHead(context);
  });

  registerOwnerCleanup(owner, () => removeEntry(context, entry));
  return entry;
}

export function $registerHeadGroup(render: () => unknown): [] {
  const parent = getOwner();
  if (!parent) throw new Error("[vynn/core] $registerHeadGroup() requires an active owner.");

  const context = getHeadContext(parent);
  const group = createHeadGroup(nextHeadOrder(context));
  const owner = createOwner(parent);
  getOwnerContextMap(owner).set(HEAD_GROUP_CONTEXT, group);
  context.groups.push(group);

  try {
    runWithOwner(owner, render);
    group.initializing = false;
    syncHead(context);
  } catch (error) {
    disposeOwner(owner);
    throw error;
  }

  registerOwnerCleanup(owner, () => {
    const index = context.groups.indexOf(group);
    if (index !== -1) context.groups.splice(index, 1);
    syncHead(context);
  });

  return [];
}

