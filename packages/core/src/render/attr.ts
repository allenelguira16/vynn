import { $renderEffect } from "../reactivity/effect";
import type { SSR_ELEMENT } from "../server/nodes";

export type AttributeValue = unknown;

const BOOLEAN_ATTRIBUTES = new Set([
  "allowfullscreen", "async", "autofocus", "autoplay", "checked", "controls",
  "default", "defer", "disabled", "formnovalidate", "hidden", "inert", "ismap",
  "itemscope", "loop", "multiple", "muted", "nomodule", "novalidate", "open",
  "playsinline", "readonly", "required", "reversed", "selected"
]);
const URL_ATTRIBUTES = new Set(["action", "formaction", "href", "src", "xlink:href"]);

function isUnsafeURL(value: string): boolean {
  let normalized = "";
  for (const character of value.trim()) {
    if (character.charCodeAt(0) > 32) normalized += character;
  }
  normalized = normalized.toLowerCase();
  return normalized.startsWith("javascript:") || normalized.startsWith("vbscript:");
}

function serializeStyle(value: unknown): string {
  if (value == null) return "";
  if (typeof value !== "object") return String(value);

  return Object.entries(value)
    .filter(([, item]) => item !== null && item !== undefined && item !== "")
    .map(([key, item]) => {
      const name = key === "cssFloat"
        ? "float"
        : key.startsWith("--")
          ? key
          : key.replace(/[A-Z]/g, character => "-" + character.toLowerCase());
      return name + ":" + String(item).trim();
    })
    .join(";");
}

function normalizeAttributeName(name: string, namespace: string): string {
  if (namespace === "http://www.w3.org/2000/svg") {
    const aliases: Record<string, string> = {
      className: "class",
      htmlFor: "for",
      xlinkHref: "xlink:href",
      xmlLang: "xml:lang",
      xmlSpace: "xml:space",
      xmlnsXlink: "xmlns:xlink"
    };
    if (aliases[name]) return aliases[name];
    return name.replace(/[A-Z]/g, character => "-" + character.toLowerCase());
  }

  if (name === "className") return "class";
  if (name === "htmlFor") return "for";
  return name.toLowerCase();
}

export function setDOMAttributeValue<E extends Element | SSR_ELEMENT>(
  element: E,
  name: string,
  value: AttributeValue
): void {
  if (!/^[A-Za-z_:][A-Za-z0-9:._-]*$/.test(name) && name !== "ref" && name !== "children" && name !== "key") {
    throw new Error("[vynn/core] Invalid attribute name: " + name);
  }

  if (name === "children" || name === "key" || name === "ref") {
    if (name === "ref" && !import.meta.env.SSR) {
      if (typeof value === "function") (value as (node: E | null) => void)(element);
      else if (value && typeof value === "object" && "current" in value) {
        (value as { current: E | null }).current = element;
      }
    }
    return;
  }

  const isServerElement = import.meta.env.SSR;
  const namespace = isServerElement
    ? (element as unknown as SSR_ELEMENT).namespaceURI
    : (element as Element).namespaceURI;
  const attribute = normalizeAttributeName(name, namespace ?? "");
  const normalized = attribute.toLowerCase();

  if (name === "html") {
    if (isServerElement) {
      const serverElement = element as unknown as SSR_ELEMENT;
      if (value == null) delete serverElement.innerHTML;
      else {
        if (serverElement.children.length) {
          throw new Error("[vynn/core] An element cannot have both html and children.");
        }
        serverElement.innerHTML = String(value);
      }
    } else {
      (element as Element).innerHTML = value == null ? "" : String(value);
    }
    return;
  }

  if (value === null || value === undefined || (value === false && !BOOLEAN_ATTRIBUTES.has(normalized) && !normalized.startsWith("data-") && !normalized.startsWith("aria-"))) {
    if (isServerElement) delete (element as unknown as SSR_ELEMENT).attributes[attribute];
    else (element as Element).removeAttribute(attribute);
    return;
  }

  if (URL_ATTRIBUTES.has(normalized) && typeof value === "string" && isUnsafeURL(value)) {
    if (isServerElement) delete (element as unknown as SSR_ELEMENT).attributes[attribute];
    else (element as Element).removeAttribute(attribute);
    return;
  }

  if (name === "style") {
    const style = serializeStyle(value);
    if (isServerElement) {
      (element as unknown as SSR_ELEMENT).attributes.style = style;
    } else {
      (element as Element).setAttribute("style", style);
    }
    return;
  }

  if (isServerElement) {
    const serverElement = element as unknown as SSR_ELEMENT;
    if (BOOLEAN_ATTRIBUTES.has(normalized)) {
      if (value === true) serverElement.attributes[attribute] = "";
      else delete serverElement.attributes[attribute];
      return;
    }

    serverElement.attributes[attribute] = String(value);
    return;
  }

  const domElement = element as Element;
  if (BOOLEAN_ATTRIBUTES.has(normalized)) {
    (domElement as HTMLElement).toggleAttribute(attribute, value === true);
    if (attribute in domElement) {
      (domElement as unknown as Record<string, unknown>)[attribute] = value === true;
    }
    return;
  }

  if (attribute in domElement && !normalized.startsWith("data-") && !normalized.startsWith("aria-")) {
    try {
      (domElement as unknown as Record<string, unknown>)[attribute] = value;
      return;
    } catch {
      // Use setAttribute for readonly DOM properties.
    }
  }

  domElement.setAttribute(attribute, value === true ? "" : String(value));
}

export function $attr<E extends Element | SSR_ELEMENT>(
  element: E,
  name: string,
  value: AttributeValue | (() => AttributeValue)
): () => void {
  if (import.meta.env.SSR) {
    const next = typeof value === "function" ? (value as () => unknown)() : value;
    setDOMAttributeValue(element, name, next);
    return () => {};
  }

  if (typeof value === "function") {
    return $renderEffect(() => {
      setDOMAttributeValue(element, name, (value as () => unknown)());
    });
  }

  setDOMAttributeValue(element, name, value);
  return () => {};
}
