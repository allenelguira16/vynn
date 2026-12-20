import type { SSR_ELEMENT } from "./resolve-node";

import {
  isHydrationClaimActive,
  diagnoseHydrationAttribute,
} from "../client/hydration-runtime";

import { $renderEffectInternal } from "@vynn/reactivity";
import { assertSafeAttributeName } from "./attribute-name";
import { assertSafeURLAttribute } from "./safe-url";
import { HTML_NAMESPACE, SVG_NAMESPACE } from "./namespace";
import { getRenderHostOrUndefined } from "../host";
import {
  disposeChildOwnerScopes,
  disposeDescendantNodeOwners,
  hasChildOwnerScopes,
} from "./$cmpnt.util";

export type AttributeValue =
  | string
  | number
  | boolean
  | Partial<CSSStyleDeclaration>
  | null
  | undefined;

const rawHTMLContentElements = new WeakSet<Element>();

export function hasRawHTMLContent(element: Element): boolean {
  return rawHTMLContentElements.has(element);
}

function getAttributeElementNamespace(element: Element): string | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.nativeDOM) return operations.namespace(element);
  if (operations?.isNode(element)) return operations.namespace(element);
  return element.namespaceURI;
}

function getAttributeElementName(element: Element): string {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.nativeDOM) return operations.elementName(element);
  if (operations?.isNode(element)) return operations.elementName(element);
  return element.localName;
}

function isHTMLAttributeElement(element: Element): boolean {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.nativeDOM) {
    return operations.kind(element) === "element" &&
      operations.namespace(element) === HTML_NAMESPACE;
  }
  if (operations?.isNode(element)) {
    return operations.kind(element) === "element" &&
      operations.namespace(element) === HTML_NAMESPACE;
  }
  return typeof HTMLElement !== "undefined" && element instanceof HTMLElement;
}

const XLINK_NAMESPACE = "http://www.w3.org/1999/xlink";
const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";
const XMLNS_NAMESPACE = "http://www.w3.org/2000/xmlns/";

// DOM properties that should be assigned directly on HTML elements.
const properties = new Set([
  "value",
  "checked",
  "selected",
  "disabled",
  "multiple",
  "required",
  "readOnly",
  "muted",
  "indeterminate",
]);

// These properties have no corresponding HTML attribute. They still need to
// be assigned on the client, but serializing them would create misleading markup.
const propertiesWithoutAttributes = new Set(["indeterminate"]);

const booleanAttributes = new Set([
  "allowfullscreen",
  "alpha",
  "async",
  "autofocus",
  "autoplay",
  "checked",
  "controls",
  "capture",
  "credentialless",
  "disablepictureinpicture",
  "disableremoteplayback",
  "download",
  "containertimingignore",
  "customelementregistry",
  "default",
  "defer",
  "disabled",
  "formnovalidate",
  "headingreset",
  "hidden",
  "inert",
  "ismap",
  "itemscope",
  "loop",
  "multiple",
  "muted",
  "nomodule",
  "novalidate",
  "open",
  "playsinline",
  "readonly",
  "required",
  "reversed",
  "selected",
  "shadowrootclonable",
  "shadowrootcustomelementregistry",
  "shadowrootdelegatesfocus",
  "shadowrootserializable",
]);

// SVG uses kebab-case for most presentation attributes, but a small set of
// standardized names intentionally retain internal capitals.
const preservedSvgAttributeNames = new Set([
  "attributeName",
  "attributeType",
  "baseFrequency",
  "baseProfile",
  "calcMode",
  "contentScriptType",
  "contentStyleType",
  "diffuseConstant",
  "externalResourcesRequired",
  "filterRes",
  "filterUnits",
  "gradientTransform",
  "gradientUnits",
  "kernelMatrix",
  "kernelUnitLength",
  "keyPoints",
  "keySplines",
  "keyTimes",
  "lengthAdjust",
  "limitingConeAngle",
  "markerHeight",
  "markerUnits",
  "markerWidth",
  "numOctaves",
  "pathLength",
  "patternContentUnits",
  "patternTransform",
  "patternUnits",
  "preserveAspectRatio",
  "primitiveUnits",
  "refX",
  "refY",
  "specularConstant",
  "specularExponent",
  "stdDeviation",
  "surfaceScale",
  "targetX",
  "targetY",
  "textLength",
  "viewBox",
  "viewTarget",
  "xChannelSelector",
  "yChannelSelector",
]);

const svgAttributeAliases: Record<string, string> = {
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

function getSVGAttributeName(name: string): string {
  const alias = svgAttributeAliases[name];
  if (alias) return alias;
  if (preservedSvgAttributeNames.has(name)) return name;

  return name.replace(/[A-Z]/g, (character) => `-${character.toLowerCase()}`);
}

function getAttributeName(namespaceURI: string | null, name: string): string {
  if (namespaceURI === SVG_NAMESPACE) {
    return getSVGAttributeName(name);
  }

  if (name === "className") return "class";
  if (name === "htmlFor") return "for";

  return name.toLowerCase();
}

function getAttributeNamespace(name: string): string | null {
  if (name.startsWith("xlink:")) return XLINK_NAMESPACE;
  if (name.startsWith("xml:")) return XML_NAMESPACE;
  if (name === "xmlns" || name.startsWith("xmlns:")) return XMLNS_NAMESPACE;
  return null;
}

function setDOMAttribute(element: Element, name: string, value: string): void {
  const namespace = getAttributeNamespace(name);
  const operations = getRenderHostOrUndefined()?.attributes;

  if (operations) {
    operations.set(element, name, value, namespace);
  } else if (namespace) {
    element.setAttributeNS(namespace, name, value);
  } else {
    element.setAttribute(name, value);
  }
}

function removeDOMAttribute(element: Element, name: string): void {
  const namespace = getAttributeNamespace(name);
  const operations = getRenderHostOrUndefined()?.attributes;

  if (operations) {
    operations.remove(element, name, namespace);
  } else if (namespace) {
    const separator = name.indexOf(":");
    element.removeAttributeNS(namespace, separator === -1 ? name : name.slice(separator + 1));
  } else {
    element.removeAttribute(name);
  }
}

function setDOMProperty(element: Element, name: string, value: unknown): void {
  const operations = getRenderHostOrUndefined()?.attributes;
  if (operations) operations.setProperty(element, name, value);
  else Reflect.set(element, name, value);
}

function toggleDOMAttribute(element: Element, name: string, enabled: boolean): void {
  const operations = getRenderHostOrUndefined()?.attributes;
  if (operations) operations.toggle(element, name, enabled);
  else element.toggleAttribute(name, enabled);
}

/** Converts a style prop into a CSS declaration string for SSR and hydration. */
export function serializeStyleValue(value: AttributeValue): string {
  if (value == null) return "";
  if (typeof value !== "object") return String(value);

  const declarations: string[] = [];

  for (const [property, rawValue] of Object.entries(value)) {
    if (rawValue == null || rawValue === "") continue;

    const name =
      property === "cssFloat"
        ? "float"
        : property.startsWith("--")
          ? property
          : property
              .replace(/[A-Z]/g, (character) => "-" + character.toLowerCase())
              .replace(/^ms-/, "-ms-");

    declarations.push(name + ":" + String(rawValue).trim());
  }

  return declarations.join(";");
}

/**
 * Applies one DOM attribute synchronously.
 *
 * This is shared by direct JSX attributes and spread props so spreads do not
 * need to create a new reactive effect for every property on every update.
 */
export function setDOMAttributeValue<E extends Element>(
  element: E,
  name: string,
  next: AttributeValue,
): void {
  assertSafeAttributeName(name);
  if (next != null) assertSafeURLAttribute(name, String(next), getAttributeElementName(element));

  if (import.meta.env.SSR) {
    const node = element as unknown as SSR_ELEMENT;
    const operations = getRenderHostOrUndefined()?.attributes;

    if (name === "html") {
      if (next == null) {
        if (operations) operations.setHTML(element, null);
        else delete node.innerHTML;
      } else {
        const hasChildren = operations
          ? operations.hasChildren(element)
          : node.children.length > 0;
        if (hasChildren) {
          throw new Error("[vynn]: An element cannot have both the html prop and children.");
        }

        if (operations) operations.setHTML(element, String(next));
        else node.innerHTML = String(next);
      }
      return;
    }

    if (propertiesWithoutAttributes.has(name)) return;

    const key = getAttributeName(getAttributeElementNamespace(element), name);

    if (next == null) {
      if (operations) operations.remove(element, key);
      else delete node.attributes[key];
    } else if (key === "style") {
      if (operations) operations.set(element, key, serializeStyleValue(next));
      else node.attributes[key] = serializeStyleValue(next);
    } else if (
      getAttributeElementNamespace(element) === HTML_NAMESPACE &&
      booleanAttributes.has(key.toLowerCase()) &&
      typeof next === "boolean"
    ) {
      if (operations) operations.toggle(element, key, next);
      else if (next) node.attributes[key] = "";
      else delete node.attributes[key];
    } else {
      if (operations) operations.set(element, key, String(next));
      else node.attributes[key] = String(next);
    }
    return;
  }

  if (name === "html") {
    const operations = getRenderHostOrUndefined()?.attributes;
    const hasChildren = operations
      ? operations.hasChildren(element)
      : element.firstChild !== null;

    if (
      next != null &&
      !rawHTMLContentElements.has(element) &&
      !isHydrationClaimActive() &&
      !hasChildOwnerScopes(element) &&
      hasChildren
    ) {
      throw new Error("[vynn]: An element cannot have both the html prop and children.");
    }

    const html = next == null ? "" : String(next);
    const currentHTML = operations ? operations.getHTML(element) : element.innerHTML;

    if (currentHTML !== html) {
      try {
        disposeChildOwnerScopes(element);
        disposeDescendantNodeOwners(element);
      } finally {
        if (operations) operations.setHTML(element, next == null ? null : html);
        else element.innerHTML = html;
      }
    }

    if (next == null) {
      rawHTMLContentElements.delete(element);
    } else {
      rawHTMLContentElements.add(element);
    }
    return;
  }

  const attributeName = getAttributeName(getAttributeElementNamespace(element), name);
  const isHtmlElement = getAttributeElementNamespace(element) === HTML_NAMESPACE && isHTMLAttributeElement(element);

  if (name === "style") {
    const styleValue = serializeStyleValue(next);

    if (next == null) {
      removeDOMAttribute(element, attributeName);
    } else {
      setDOMAttribute(element, attributeName, styleValue);
    }
    return;
  }

  if (isHtmlElement && properties.has(name)) {
    setDOMProperty(element, name, next);

    if (next == null || propertiesWithoutAttributes.has(name)) {
      removeDOMAttribute(element, attributeName);
    } else if (
      booleanAttributes.has(attributeName.toLowerCase()) &&
      typeof next === "boolean"
    ) {
      toggleDOMAttribute(element, attributeName, next);
    } else {
      setDOMAttribute(element, attributeName, String(next));
    }
    return;
  }

  if (next == null) {
    removeDOMAttribute(element, attributeName);
    return;
  }

  if (
    isHtmlElement &&
    booleanAttributes.has(attributeName.toLowerCase()) &&
    typeof next === "boolean"
  ) {
    toggleDOMAttribute(element, attributeName, next);
    return;
  }

  setDOMAttribute(element, attributeName, String(next));
}

function diagnoseAttributeHydration(
  element: Element,
  name: string,
  next: AttributeValue,
): void {
  const isHtmlElement = isHTMLAttributeElement(element);
  const attributeName = getAttributeName(getAttributeElementNamespace(element), name);
  const isHtmlBooleanAttribute =
    isHtmlElement && booleanAttributes.has(attributeName.toLowerCase());
  const expectedValue =
    next == null || propertiesWithoutAttributes.has(name)
      ? null
      : isHtmlBooleanAttribute && typeof next === "boolean"
        ? next
          ? ""
          : null
        : name === "style"
          ? serializeStyleValue(next)
          : String(next);

  diagnoseHydrationAttribute(element, attributeName, expectedValue);
}

/**
 * Sets a DOM attribute or property. Literal values bypass the reactive graph;
 * accessor values remain synchronized through a render-phase computation.
 */
export function $attr<E extends Element>(
  element: E,
  name: string,
  value: AttributeValue | (() => AttributeValue),
): void {
  if (import.meta.env.SSR) {
    const next = typeof value === "function" ? value() : value;
    setDOMAttributeValue(element, name, next);
    return;
  }

  if (typeof value !== "function") {
    // Literal JSX attributes never change. Apply them synchronously rather
    // than allocating a render computation and Owner child for each one.
    if (isHydrationClaimActive() && name !== "html") {
      diagnoseAttributeHydration(element, name, value);
    }

    setDOMAttributeValue(element, name, value);
    return;
  }

  const hydrating = isHydrationClaimActive();
  let initial = true;

  $renderEffectInternal(() => {
    const next = value();

    if (initial) {
      initial = false;

      if (hydrating && name !== "html") {
        diagnoseAttributeHydration(element, name, next);
      }
    }

    setDOMAttributeValue(element, name, next);
  });
}
