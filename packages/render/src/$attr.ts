import { $renderEffect } from "@vynn/reactivity";
import {
  assertSafeAttributeName,
} from "./attribute-name";
import { assertSafeURLAttribute } from "./safe-url";
import { getRenderHost, type RenderElement } from "./host";

export type AttributeValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | Readonly<Record<string, unknown>>
  | readonly unknown[];

const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

const BOOLEAN_ATTRIBUTES = new Set([
  "allowfullscreen", "async", "autofocus", "autoplay", "checked", "controls",
  "capture", "credentialless", "default", "defer", "disabled", "formnovalidate",
  "hidden", "inert", "ismap", "itemscope", "loop", "multiple", "muted",
  "nomodule", "novalidate", "open", "playsinline", "readonly", "required",
  "reversed", "selected", "disablepictureinpicture", "disableremoteplayback",
]);

const PROPERTY_NAMES = new Set([
  "value", "checked", "selected", "disabled", "multiple", "required",
  "readOnly", "muted", "indeterminate",
]);
const PROPERTY_WITHOUT_ATTRIBUTE = new Set(["indeterminate"]);

const SVG_PRESERVED_NAMES = new Set([
  "attributeName", "attributeType", "baseFrequency", "baseProfile", "calcMode",
  "contentScriptType", "contentStyleType", "diffuseConstant",
  "externalResourcesRequired", "filterRes", "filterUnits", "gradientTransform",
  "gradientUnits", "kernelMatrix", "kernelUnitLength", "keyPoints", "keySplines",
  "keyTimes", "lengthAdjust", "limitingConeAngle", "markerHeight", "markerUnits",
  "markerWidth", "numOctaves", "pathLength", "patternContentUnits",
  "patternTransform", "patternUnits", "preserveAspectRatio", "primitiveUnits",
  "refX", "refY", "specularConstant", "specularExponent", "stdDeviation",
  "surfaceScale", "targetX", "targetY", "textLength", "viewBox", "viewTarget",
  "xChannelSelector", "yChannelSelector",
]);

const SVG_ALIASES: Record<string, string> = {
  autoCapitalize: "autocapitalize",
  className: "class",
  contentEditable: "contenteditable",
  enterKeyHint: "enterkeyhint",
  htmlFor: "for",
  inputMode: "inputmode",
  tabIndex: "tabindex",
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

function normalizeAttributeName(namespace: string | null, name: string): string {
  if (namespace === SVG_NAMESPACE) {
    const alias = SVG_ALIASES[name];
    if (alias) return alias;
    if (SVG_PRESERVED_NAMES.has(name)) return name;
    return name.replace(/[A-Z]/g, character => "-" + character.toLowerCase());
  }

  if (name === "className") return "class";
  if (name === "htmlFor") return "for";
  return namespace === HTML_NAMESPACE || namespace === "html"
    ? name.toLowerCase()
    : name;
}

function normalizeClass(value: unknown): string {
  const result: string[] = [];
  const seen = new Set<string>();

  const visit = (item: unknown): void => {
    if (item == null || item === false) return;
    if (typeof item === "string" || typeof item === "number") {
      for (const name of String(item).split(/\s+/)) {
        if (name && !seen.has(name)) {
          seen.add(name);
          result.push(name);
        }
      }
      return;
    }
    if (Array.isArray(item)) {
      for (const child of item) visit(child);
      return;
    }
    if (typeof item === "object") {
      for (const [name, enabled] of Object.entries(item)) {
        if (enabled && !seen.has(name)) {
          seen.add(name);
          result.push(name);
        }
      }
    }
  };

  visit(value);
  return result.join(" ");
}

function serializeStyle(value: AttributeValue): string {
  if (value == null) return "";
  if (typeof value !== "object" || Array.isArray(value)) return String(value);

  const declarations: string[] = [];
  for (const [property, rawValue] of Object.entries(value)) {
    if (rawValue == null || rawValue === "") continue;
    const name = property === "cssFloat"
      ? "float"
      : property.startsWith("--")
        ? property
        : property
            .replace(/[A-Z]/g, character => "-" + character.toLowerCase())
            .replace(/^ms-/, "-ms-");
    declarations.push(name + ":" + String(rawValue).trim());
  }
  return declarations.join(";");
}

function isBooleanAttribute(name: string): boolean {
  return BOOLEAN_ATTRIBUTES.has(name.toLowerCase());
}

/**
 * Applies a normalized attribute/property value through the active host.
 * This function is shared by direct attributes and spread props.
 */
export function setRenderAttribute(
  element: RenderElement,
  name: string,
  value: AttributeValue,
): void {
  assertSafeAttributeName(name);
  const host = getRenderHost();
  const namespace = host.nodes.namespace(element);
  const elementName = host.nodes.elementName(element);
  const attributeName = normalizeAttributeName(namespace, name);

  if (value != null) {
    assertSafeURLAttribute(attributeName, String(value), elementName);
  }

  if (name === "html") {
    host.attributes.setProperty(element, "innerHTML", value == null ? null : String(value));
    return;
  }

  if (name === "class" || name === "className") {
    const normalized = normalizeClass(value);
    if (normalized) host.attributes.setAttribute(element, "class", normalized);
    else host.attributes.removeAttribute(element, "class");
    return;
  }

  if (name === "style") {
    const normalized = serializeStyle(value);
    if (normalized) host.attributes.setAttribute(element, "style", normalized);
    else host.attributes.removeAttribute(element, "style");
    return;
  }

  if (PROPERTY_NAMES.has(name)) {
    host.attributes.setProperty(element, name, value);
  }

  if (value == null || PROPERTY_WITHOUT_ATTRIBUTE.has(name)) {
    host.attributes.removeAttribute(element, attributeName);
    return;
  }

  if (isBooleanAttribute(attributeName) && typeof value === "boolean") {
    if (value) host.attributes.setAttribute(element, attributeName, "");
    else host.attributes.removeAttribute(element, attributeName);
    return;
  }

  host.attributes.setAttribute(element, attributeName, String(value));
}

/** Reactive compiler attribute primitive. */
export function $attr(
  element: RenderElement,
  name: string,
  value: AttributeValue | (() => AttributeValue),
): void {
  const host = getRenderHost();

  if (host.platform === "server") {
    setRenderAttribute(element, name, typeof value === "function" ? value() : value);
    return;
  }

  $renderEffect(() => {
    const next = typeof value === "function" ? value() : value;
    setRenderAttribute(element, name, next);
  });
}

/** True when a prior html prop currently owns the element contents. */
export function hasRawHTMLContent(element: RenderElement): boolean {
  return getRenderHost().attributes.hasRawHTMLContent(element);
}
