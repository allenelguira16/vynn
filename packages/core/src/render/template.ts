import {
  getChildDOMNamespace,
  getCurrentDOMNamespace,
  getElementNamespace,
  withDOMNamespace
} from "./namespace";
import { claimHydrationElement, isHydrationClaimActive } from "../client/hydration-runtime";
import {
  createSSRComment,
  createSSRNode,
  createSSRText,
  SSR_COMMENT,
  SSR_ELEMENT,
  SSR_NODE,
  SSR_TEXT
} from "../server/nodes";

const templates = new Map<string, HTMLTemplateElement>();
const serverTemplates = new Map<string, SSR_ELEMENT>();
const SERVER_EMPTY_TEXT_MARKER = "$0";
const RAW_TEXT_ELEMENTS = new Set(["script", "style", "xmp", "iframe", "noembed", "noframes"]);
const RCDATA_ELEMENTS = new Set(["title", "textarea"]);
const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  apos: "'",
  copy: "\u00a9",
  gt: ">",
  hellip: "\u2026",
  lt: "<",
  mdash: "\u2014",
  nbsp: "\u00a0",
  ndash: "\u2013",
  quot: '"',
  reg: "\u00ae",
  trade: "\u2122"
};

type StaticTemplateHydrator = (root: Element) => Element;
let staticTemplateHydrator: StaticTemplateHydrator | undefined;

export function setStaticTemplateHydrator(hydrator: StaticTemplateHydrator): void {
  staticTemplateHydrator = hydrator;
}

function decodeHTML(value: string): string {
  return value.replace(
    /&(#(?:x[0-9a-f]+|[0-9]+)|[a-z][a-z0-9]+);/gi,
    (entity, token: string) => {
      if (token.startsWith("#")) {
        const hexadecimal = token[1]?.toLowerCase() === "x";
        const point = Number.parseInt(token.slice(hexadecimal ? 2 : 1), hexadecimal ? 16 : 10);

        if (
          !Number.isFinite(point) ||
          point <= 0 ||
          point > 0x10ffff ||
          (point >= 0xd800 && point <= 0xdfff)
        ) {
          return "\uFFFD";
        }

        return String.fromCodePoint(point);
      }

      return NAMED_ENTITIES[token] ?? entity;
    }
  );
}

function findTagEnd(markup: string, start: number): number {
  let quote: '"' | "'" | undefined;

  for (let index = start; index < markup.length; index++) {
    const character = markup[index];

    if (quote) {
      if (character === quote) quote = undefined;
      continue;
    }

    if (character === '"' || character === "'") quote = character;
    else if (character === ">") return index;
  }

  return -1;
}

function appendRCDATAContent(element: SSR_ELEMENT, value: string): void {
  const markerPattern = /<!--([\s\S]*?)-->/g;
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = markerPattern.exec(value))) {
    if (match.index > cursor) {
      element.appendChild(createSSRText(decodeHTML(value.slice(cursor, match.index))));
    }

    const marker = match[1];

    if (marker === SERVER_EMPTY_TEXT_MARKER) {
      element.appendChild(createSSRText(""));
    } else if (marker.startsWith("$v")) {
      element.appendChild(createSSRComment(marker));
    } else {
      element.appendChild(createSSRText(decodeHTML(match[0])));
    }

    cursor = markerPattern.lastIndex;
  }

  if (cursor < value.length) {
    element.appendChild(createSSRText(decodeHTML(value.slice(cursor))));
  }
}

function findRawTextClosingTag(
  markup: string,
  tag: string,
  start: number
): { start: number; end: number } {
  const lowerMarkup = markup.toLowerCase();
  const closingToken = "</" + tag.toLowerCase();
  let position = lowerMarkup.indexOf(closingToken, start);

  while (position !== -1) {
    const next = markup[position + closingToken.length];

    if (next === ">" || next === undefined || /\s/.test(next)) {
      const end = findTagEnd(markup, position + closingToken.length);
      if (end !== -1) return { start: position, end };
    }

    position = lowerMarkup.indexOf(closingToken, position + closingToken.length);
  }

  throw new Error("[vynn/core] Missing closing tag for <" + tag + "> in a compiled template.");
}

function getAnchorMarker(id: string): string {
  if (id.startsWith("start-")) return "$vs" + id.slice(6);
  return id.startsWith("s") ? "$v~" + id : "$v" + id;
}

const VOID_ELEMENTS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img",
  "input", "link", "meta", "param", "source", "track", "wbr"
]);

function parseServerTemplate(markup: string): SSR_ELEMENT {
  const root: SSR_NODE[] = [];
  const stack: SSR_ELEMENT[] = [];
  let offset = 0;

  const append = (node: SSR_NODE): void => {
    const parent = stack.at(-1);
    if (parent) parent.appendChild(node);
    else root.push(node);
  };

  while (offset < markup.length) {
    if (markup.startsWith("<!--", offset)) {
      const end = markup.indexOf("-->", offset + 4);
      if (end === -1) throw new Error("[vynn/core] Unterminated comment in a compiled template.");
      const value = markup.slice(offset + 4, end);
      append(value === SERVER_EMPTY_TEXT_MARKER ? createSSRText("") : createSSRComment(value));
      offset = end + 3;
      continue;
    }

    if (markup[offset] === "<") {
      const end = findTagEnd(markup, offset + 1);
      if (end === -1) throw new Error("[vynn/core] Unterminated tag in a compiled template.");

      const token = markup.slice(offset + 1, end);
      if (token.startsWith("/")) {
        const closingTag = token.slice(1).trim().toLowerCase();
        const open = stack.pop();

        if (!open) {
          throw new Error("[vynn/core] Unexpected closing tag in a compiled template.");
        }
        if (open.type.toLowerCase() !== closingTag) {
          throw new Error("[vynn/core] Mismatched closing tag </" + closingTag + "> in a compiled template.");
        }

        offset = end + 1;
        continue;
      }

      const nameEnd = token.search(/[\s/]/);
      const tag = nameEnd < 0 ? token : token.slice(0, nameEnd);
      if (!tag) throw new Error("[vynn/core] Invalid tag in a compiled template.");

      const attributeSource = nameEnd < 0 ? "" : token.slice(nameEnd);
      const namespace = stack.length
        ? getChildDOMNamespace(stack[stack.length - 1].namespaceURI, stack[stack.length - 1].type, tag)
        : getElementNamespace(tag);
      const element = withDOMNamespace(namespace, () => createSSRNode(tag, namespace));

      const attributePattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
      let match: RegExpExecArray | null;
      while ((match = attributePattern.exec(attributeSource))) {
        element.attributes[match[1]] = decodeHTML(match[2] ?? match[3] ?? match[4] ?? "");
      }

      append(element);

      const lowerTag = tag.toLowerCase();
      const selfClosing =
        attributeSource.trimEnd().endsWith("/") || VOID_ELEMENTS.has(lowerTag);

      if (!selfClosing && (RAW_TEXT_ELEMENTS.has(lowerTag) || RCDATA_ELEMENTS.has(lowerTag))) {
        const closing = findRawTextClosingTag(markup, tag, end + 1);
        const value = markup.slice(end + 1, closing.start);

        if (RAW_TEXT_ELEMENTS.has(lowerTag)) {
          element.rawTextContent = value;
        } else if (value) {
          appendRCDATAContent(element, value);
        }

        offset = closing.end + 1;
        continue;
      }

      if (!selfClosing) stack.push(element);
      offset = end + 1;
      continue;
    }

    const end = markup.indexOf("<", offset);
    const textEnd = end < 0 ? markup.length : end;
    const value = markup.slice(offset, textEnd);
    if (value) append(createSSRText(decodeHTML(value)));
    offset = textEnd;
  }

  if (stack.length) throw new Error("[vynn/core] An element is not closed in a compiled template.");
  if (root.length !== 1 || !(root[0] instanceof SSR_ELEMENT)) {
    throw new Error("[vynn/core] A compiled template must contain exactly one root element.");
  }

  return root[0];
}

function cloneServerNode(node: SSR_NODE): SSR_NODE {
  if (node instanceof SSR_TEXT) return createSSRText(node.value);
  if (node instanceof SSR_COMMENT) return createSSRComment(node.value);

  if (node instanceof SSR_ELEMENT) {
    const clone = createSSRNode(node.type, node.namespaceURI);

    for (const [name, value] of Object.entries(node.attributes)) {
      clone.attributes[name] = value;
    }

    if (node.innerHTML !== undefined) clone.innerHTML = node.innerHTML;
    if (node.rawTextContent !== undefined) clone.rawTextContent = node.rawTextContent;

    for (const child of node.children) {
      clone.appendChild(cloneServerNode(child));
    }

    return clone;
  }

  throw new TypeError("[vynn/core] Unknown node in a server template blueprint.");
}

function getServerTemplate(markup: string): SSR_ELEMENT {
  // The same markup can be used under HTML and SVG parents. Namespace is part
  // of the cache key so a parsed template never leaks the wrong node namespace.
  const key = getCurrentDOMNamespace() + "\\0" + markup;
  let blueprint = serverTemplates.get(key);

  if (!blueprint) {
    blueprint = parseServerTemplate(markup);
    serverTemplates.set(key, blueprint);
  }

  return cloneServerNode(blueprint) as SSR_ELEMENT;
}

function getClientTemplate(markup: string): HTMLTemplateElement {
  let template = templates.get(markup);
  if (template) return template;
  template = document.createElement("template");
  template.innerHTML = markup;
  templates.set(markup, template);
  return template;
}

export function $template<T extends Element = Element>(markup: string): () => T {
  if (import.meta.env.SSR) {
    return (() => getServerTemplate(markup)) as unknown as () => T;
  }

  const template = getClientTemplate(markup);
  return () => {
    const fragment = template.content.cloneNode(true) as DocumentFragment;
    const root = fragment.firstElementChild;
    if (!root) throw new Error("[vynn/core] A template must contain a root element.");

    if (isHydrationClaimActive()) {
      const claimed = staticTemplateHydrator
        ? staticTemplateHydrator(root)
        : claimHydrationElement<Element>() ?? root;
      return claimed as T;
    }

    return root as T;
  };
}

export function $staticTemplate<T extends Element = Element>(markup: string): () => T {
  return $template<T>(markup);
}

export function $child<E extends Element = Element>(
  parent: Element | SSR_ELEMENT,
  index = 0
): E {
  const child = import.meta.env.SSR
    ? (parent as SSR_ELEMENT).children[index]
    : (parent as Element).childNodes.item(index) as unknown as SSR_NODE | undefined;

  if (!child) throw new Error("[vynn/core] Template child index was not found.");
  return child as unknown as E;
}

export function $sibling<E extends Element = Element>(
  node: Node | SSR_NODE,
  count = 1
): E {
  let sibling: Node | SSR_NODE | null = node;
  for (let index = 0; index < count; index++) {
    sibling = sibling?.nextSibling ?? null;
  }
  if (!sibling) throw new Error("[vynn/core] Template sibling was not found.");
  return sibling as unknown as E;
}

export function $claimTemplateAnchor(
  parent: Element | SSR_ELEMENT,
  id: string
): Node | SSR_NODE {
  if (import.meta.env.SSR) {
    const marker = getAnchorMarker(id);
    const parentNode = parent as SSR_ELEMENT;
    const child = parentNode.children.find(
      node => node instanceof SSR_COMMENT && node.value === marker
    );

    if (!child) throw new Error("[vynn/core] Template anchor was not found: " + id);
    return child;
  }

  const element = parent as Element;
  for (const child of Array.from(element.childNodes)) {
    if (child.nodeType === 8 && (child.nodeValue ?? "").includes(id)) return child;
  }
  throw new Error("[vynn/core] Template anchor was not found: " + id);
}

export function $finishTemplate(_root: Element | SSR_ELEMENT): void {}
