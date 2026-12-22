import type { SSRElement, SSRChild, SSRChildSource, SSRNode } from "./nodes.js";

const voidElements = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
  "meta", "param", "source", "track", "wbr"
]);

const booleanAttributes = new Set([
  "allowfullscreen", "async", "autofocus", "autoplay", "checked", "controls",
  "default", "defer", "disabled", "formnovalidate", "hidden", "inert",
  "ismap", "itemscope", "loop", "multiple", "muted", "nomodule",
  "novalidate", "open", "playsinline", "readonly", "required", "reversed",
  "selected"
]);

const urlAttributes = new Set([
  "action", "formaction", "href", "poster", "src", "xlink:href"
]);

const unitlessStyleProperties = new Set([
  "animationIterationCount", "aspectRatio",
  "borderImageOutset", "borderImageSlice", "borderImageWidth",
  "boxFlex", "boxFlexGroup", "boxOrdinalGroup",
  "columnCount", "columns", "fillOpacity", "flex", "flexGrow",
  "flexNegative", "flexOrder", "flexPositive", "flexShrink",
  "floodOpacity", "fontWeight", "gridArea", "gridColumn",
  "gridColumnEnd", "gridColumnStart", "gridRow", "gridRowEnd",
  "gridRowStart", "lineClamp", "lineHeight", "opacity", "order",
  "orphans", "scale", "stopOpacity", "strokeDasharray",
  "strokeDashoffset", "strokeMiterlimit", "strokeOpacity",
  "strokeWidth", "tabSize", "widows", "zIndex", "zoom"
]);

function isUnitlessStyleProperty(name: string): boolean {
  if (name.startsWith("--")) return false;

  const normalized = name.replace(/-([a-z])/g, (_, letter: string) =>
    letter.toUpperCase()
  );
  if (unitlessStyleProperties.has(normalized)) return true;

  const unprefixed = normalized.replace(/^(Webkit|Moz|ms|O)(?=[A-Z])/, "");
  if (unprefixed === normalized || unprefixed.length === 0) return false;
  return unitlessStyleProperties.has(
    unprefixed[0]!.toLowerCase() + unprefixed.slice(1)
  );
}

const attributeAliases: Record<string, string> = {
  className: "class",
  htmlFor: "for",
  tabIndex: "tabindex",
  readOnly: "readonly"
};

export function escapeText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function escapeAttribute(value: string): string {
  return escapeText(value).replace(/"/g, "&quot;");
}

function styleName(name: string): string {
  return name.startsWith("--") ? name : name.replace(/[A-Z]/g, letter => "-" + letter.toLowerCase());
}

function serializeStyle(value: unknown): string | null {
  if (value == null || value === false) return null;
  if (typeof value === "string") return value;
  if (typeof value !== "object") return String(value);

  const declarations = new Map<string, string>();
  for (const [name, rawValue] of Object.entries(value)) {
    const normalizedName = styleName(name);
    if (rawValue == null || rawValue === false || rawValue === "") {
      declarations.delete(normalizedName);
      continue;
    }

    const serialized =
      typeof rawValue === "number" &&
      rawValue !== 0 &&
      !name.startsWith("--") &&
      !isUnitlessStyleProperty(name)
        ? rawValue + "px"
        : String(rawValue);
    declarations.set(normalizedName, serialized);
  }
  return declarations.size > 0
    ? Array.from(declarations, ([name, serialized]) => name + ":" + serialized).join(";")
    : null;
}

function normalizeURLForProtocolCheck(value: string): string {
  let normalized = "";
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code > 0x20 && code !== 0x7f) normalized += value[index]!;
  }
  return normalized.toLowerCase();
}

function isSafeURL(value: unknown): boolean {
  if (typeof value !== "string") return true;
  const normalized = normalizeURLForProtocolCheck(value);
  return !(
    normalized.startsWith("javascript:") ||
    normalized.startsWith("vbscript:") ||
    normalized.startsWith("data:text/html")
  );
}

export function serializeAttributeValue(name: string, value: unknown): string {
  if (
    name === "children" ||
    name === "key" ||
    name === "ref" ||
    name === "dangerouslySetInnerHTML" ||
    /^on/i.test(name)
  ) return "";

  name = attributeAliases[name] ?? name;
  if (!/^[A-Za-z_:][A-Za-z0-9:._-]*$/.test(name)) return "";

  if (name === "style") {
    const style = serializeStyle(value);
    return style == null ? "" : ' style="' + escapeAttribute(style) + '"';
  }

  if (urlAttributes.has(name.toLowerCase()) && !isSafeURL(value)) return "";
  if (value == null || value === false) return "";

  if (booleanAttributes.has(name.toLowerCase())) {
    return value ? " " + name + '=""' : "";
  }

  if (typeof value === "boolean" && !name.startsWith("aria-") && !name.startsWith("data-")) {
    return "";
  }

  return " " + name + '="' + escapeAttribute(String(value)) + '"';
}

function serializeAttributes(element: SSRElement): string {
  if (!element.attributes) return "";
  let output = "";
  for (const [name, value] of Object.entries(element.attributes)) {
    output += serializeAttributeValue(name, value);
  }
  return output;
}

/** Serializes spread props and filters out event handlers/non-HTML fields. */
export function serializeSpreadAttributes(value: unknown): string {
  if (typeof value !== "object" || value === null) return "";
  let output = "";
  for (const [name, attributeValue] of Object.entries(value)) {
    output += serializeAttributeValue(name, attributeValue);
  }
  return output;
}

function* serializeNode(node: SSRChild): Generator<string> {
  if (node == null || typeof node === "boolean") return;

  if (
    typeof node === "string" ||
    typeof node === "number" ||
    typeof node === "bigint"
  ) {
    yield escapeText(String(node));
    return;
  }

  if (Array.isArray(node)) {
    for (let index = 0; index < node.length; index++) {
      yield* serializeNode(node[index]!);
    }
    return;
  }

  const value = node as SSRNode;
  if (value.kind === "text") {
    yield escapeText(value.value);
    return;
  }

  if (value.kind === "fragment") {
    yield* serializeNode(value.children);
    return;
  }

  if (value.kind !== "element") {
    throw new TypeError("[Vynn] Invalid server render node.");
  }

  const element = value as SSRElement;
  if (!/^[A-Za-z][A-Za-z0-9:._-]*$/.test(element.tag)) {
    throw new TypeError("[Vynn] Invalid server element name: " + element.tag);
  }

  const tag = element.tag;
  yield "<" + tag + serializeAttributes(element) + ">";

  if (voidElements.has(tag.toLowerCase())) return;
  if (element.children !== undefined) yield* serializeNode(element.children as SSRChild);
  yield "</" + tag + ">";
}


type SSRSerializeRunner = <T>(operation: () => T) => T;

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function";
}

function isAsyncChildIterable(value: unknown): value is AsyncIterable<string | symbol> {
  return value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === "function";
}

function isSyncChunkIterable(value: unknown): value is Iterable<string> {
  return value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    !("kind" in value) &&
    typeof (value as { [Symbol.iterator]?: unknown })[Symbol.iterator] === "function";
}

/**
 * Serializes a server tree while allowing async chunk sources inside element
 * and fragment children. Chunk iterators are already-generated HTML and are
 * inserted verbatim; ordinary primitive children continue to be escaped.
 */
export async function* serializeNodeToAsyncChunks(
  node: SSRChildSource,
  run?: SSRSerializeRunner
): AsyncGenerator<string | symbol> {
  if (node == null || typeof node === "boolean") return;

  if (
    typeof node === "string" ||
    typeof node === "number" ||
    typeof node === "bigint"
  ) {
    yield escapeText(String(node));
    return;
  }

  if (isPromiseLike(node)) {
    const resolved = run
      ? await run(() => Promise.resolve(node))
      : await Promise.resolve(node);
    yield* serializeNodeToAsyncChunks(resolved as SSRChildSource, run);
    return;
  }

  if (isAsyncChildIterable(node)) {
    const iterator = node[Symbol.asyncIterator]();
    let completed = false;
    try {
      while (true) {
        const next = run
          ? await run(() => iterator.next())
          : await iterator.next();
        if (next.done) {
          completed = true;
          return;
        }
        if (typeof next.value !== "string" && typeof next.value !== "symbol") {
          throw new TypeError("[Vynn] Nested async SSR chunks must be strings or flush markers.");
        }
        yield next.value;
      }
    } finally {
      if (!completed) await iterator.return?.(undefined);
    }
  }

  if (Array.isArray(node)) {
    for (let index = 0; index < node.length; index++) {
      yield* serializeNodeToAsyncChunks(node[index]!, run);
    }
    return;
  }

  if (isSyncChunkIterable(node)) {
    const iterator = node[Symbol.iterator]();
    let completed = false;
    try {
      while (true) {
        const next = run ? run(() => iterator.next()) : iterator.next();
        if (next.done) {
          completed = true;
          return;
        }
        if (typeof next.value !== "string") {
          throw new TypeError("[Vynn] Nested synchronous SSR chunks must be strings.");
        }
        yield next.value;
      }
    } finally {
      if (!completed) iterator.return?.();
    }
  }

  const value = node as SSRNode;
  if (value.kind === "text") {
    yield escapeText(value.value);
    return;
  }

  if (value.kind === "fragment") {
    yield* serializeNodeToAsyncChunks(value.children, run);
    return;
  }

  if (value.kind !== "element") {
    throw new TypeError("[Vynn] Invalid server render node.");
  }

  const element = value as SSRElement;
  if (!/^[A-Za-z][A-Za-z0-9:._-]*$/.test(element.tag)) {
    throw new TypeError("[Vynn] Invalid server element name: " + element.tag);
  }

  const tag = element.tag;
  yield "<" + tag + serializeAttributes(element) + ">";
  if (voidElements.has(tag.toLowerCase())) return;
  if (element.children !== undefined) {
    yield* serializeNodeToAsyncChunks(element.children, run);
  }
  yield "</" + tag + ">";
}

export type SSRChunkSource = SSRChild | Iterable<string>;

function isChunkIterable(value: unknown): value is Iterable<string> {
  return typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    !("kind" in value) &&
    Symbol.iterator in value;
}

/**
 * Serializes dynamic JSX values. Compiled server components may return an
 * iterable of already-escaped HTML chunks; primitive values and SSR nodes
 * still pass through the normal escaping/serialization path.
 */
export function* renderValueToChunks(value: unknown): Generator<string> {
  if (value == null || typeof value === "boolean") return;

  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "bigint"
  ) {
    yield escapeText(String(value));
    return;
  }

  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) {
      yield* renderValueToChunks(value[index]);
    }
    return;
  }

  if (isChunkIterable(value)) {
    for (const chunk of value) {
      if (typeof chunk !== "string") {
        throw new TypeError("[Vynn] Compiled server chunks must be strings.");
      }
      yield chunk;
    }
    return;
  }

  if (typeof value === "object" && value !== null && "kind" in value) {
    yield* serializeNode(value as SSRNode);
    return;
  }

  throw new TypeError("[Vynn] Invalid value returned by a server render expression.");
}

/** Serializes an SSR tree or a compiler-generated iterable of HTML chunks. */
export function renderToString(node: SSRChunkSource): string {
  let output = "";
  for (const chunk of renderToChunks(node)) output += chunk;
  return output;
}

/** Shared iterator for SSR trees and directly generated server chunk streams. */
export function* renderToChunks(node: SSRChunkSource): Generator<string> {
  if (isChunkIterable(node)) {
    for (const chunk of node) {
      if (typeof chunk !== "string") {
        throw new TypeError("[Vynn] Compiled server chunks must be strings.");
      }
      yield chunk;
    }
    return;
  }
  yield* serializeNode(node);
}
