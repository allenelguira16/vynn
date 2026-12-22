import { getHydrationCursor } from "../hydration/cursor.js";
import { HTML_NAMESPACE } from "./nodes.js";

const booleanAttributes = new Set([
  "allowfullscreen", "async", "autofocus", "autoplay", "checked", "controls",
  "default", "defer", "disabled", "formnovalidate", "hidden", "inert",
  "ismap", "itemscope", "loop", "multiple", "muted", "nomodule",
  "novalidate", "open", "playsinline", "readonly", "required", "reversed",
  "selected"
]);

const booleanProperties = new Set([
  "checked", "selected", "disabled", "multiple", "required", "readOnly",
  "muted", "indeterminate"
]);

const propertyNames = new Set(["value", ...booleanProperties]);

const attributeAliases: Record<string, string> = {
  className: "class",
  htmlFor: "for",
  tabIndex: "tabindex",
  readOnly: "readonly"
};

const namespacedAttributes: Record<string, readonly [string, string]> = {
  "xlink:href": ["http://www.w3.org/1999/xlink", "href"],
  "xml:lang": ["http://www.w3.org/XML/1998/namespace", "lang"],
  "xml:space": ["http://www.w3.org/XML/1998/namespace", "space"],
  "xmlns:xlink": ["http://www.w3.org/2000/xmlns/", "xlink"]
};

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

function assertAttributeName(name: string): void {
  if (!/^[A-Za-z_:][A-Za-z0-9:._-]*$/.test(name) || /^on/i.test(name)) {
    throw new TypeError("[Vynn] Unsafe DOM attribute name: " + name);
  }
}

function normalizeURLForProtocolCheck(value: string): string {
  let normalized = "";
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code > 0x20 && code !== 0x7f) normalized += value[index]!;
  }
  return normalized.toLowerCase();
}

function assertSafeURL(value: unknown, name: string): void {
  if (typeof value !== "string" || !urlAttributes.has(name.toLowerCase())) return;

  const normalized = normalizeURLForProtocolCheck(value);
  if (
    normalized.startsWith("javascript:") ||
    normalized.startsWith("vbscript:") ||
    normalized.startsWith("data:text/html")
  ) {
    throw new TypeError("[Vynn] Unsafe URL assigned to " + name + ".");
  }
}

function kebabCase(name: string): string {
  return name.startsWith("--")
    ? name
    : name.replace(/[A-Z]/g, letter => "-" + letter.toLowerCase());
}

function serializeStyleObject(value: unknown): string {
  if (value == null || value === false) return "";
  if (typeof value === "string") return value;
  if (typeof value !== "object") return String(value);

  const declarations = new Map<string, string>();
  for (const [rawName, rawValue] of Object.entries(value)) {
    const name = kebabCase(rawName);
    if (rawValue == null || rawValue === false || rawValue === "") {
      declarations.delete(name);
      continue;
    }

    const serialized =
      typeof rawValue === "number" &&
      rawValue !== 0 &&
      !rawName.startsWith("--") &&
      !isUnitlessStyleProperty(rawName)
        ? rawValue + "px"
        : String(rawValue);
    declarations.set(name, serialized);
  }
  return Array.from(declarations, ([name, serialized]) => name + ":" + serialized)
    .join(";");
}

function setStyle(element: Element, value: unknown): void {
  if (value == null || value === false) {
    element.removeAttribute("style");
    return;
  }

  const styleElement = element as Element & { style?: CSSStyleDeclaration };
  const style = styleElement.style;
  if (!style) {
    const serialized = serializeStyleObject(value);
    if (serialized) element.setAttribute("style", serialized);
    else element.removeAttribute("style");
    return;
  }

  if (typeof value === "string") {
    style.cssText = value;
    return;
  }

  if (typeof value !== "object") {
    style.cssText = String(value);
    return;
  }

  const next = value as Record<string, unknown>;

  for (let index = style.length - 1; index >= 0; index--) {
    const property = style.item(index);
    const camel = property.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
    if (!(property in next) && !(camel in next)) style.removeProperty(property);
  }

  for (const [rawName, rawValue] of Object.entries(next)) {
    const name = kebabCase(rawName);
    if (rawValue == null || rawValue === false || rawValue === "") {
      style.removeProperty(name);
    } else {
      const serialized =
        typeof rawValue === "number" &&
        rawValue !== 0 &&
        !rawName.startsWith("--") &&
        !isUnitlessStyleProperty(rawName)
          ? rawValue + "px"
          : String(rawValue);
      style.setProperty(name, serialized);
    }
  }
}

function isDirtySelect(select: HTMLSelectElement): boolean {
  const options = Array.from(select.options);

  if (select.multiple) {
    return options.some(option => option.selected !== option.defaultSelected);
  }

  let defaultIndex = -1;
  for (let index = 0; index < options.length; index++) {
    if (options[index]!.defaultSelected) defaultIndex = index;
  }

  if (defaultIndex < 0) {
    defaultIndex = options.findIndex(option => !option.disabled);
  }

  return select.selectedIndex !== defaultIndex;
}

/**
 * Preserve browser/user-owned form state during the initial hydration pass.
 * Once hydration has completed, ordinary controlled updates apply normally.
 */
function shouldPreserveHydratedFormState(element: Element, name: string): boolean {
  if (!getHydrationCursor()) return false;

  switch (element.localName) {
    case "input": {
      const input = element as HTMLInputElement;
      if (name === "value") return input.value !== input.defaultValue;
      if (name === "checked") return input.checked !== input.defaultChecked;
      return false;
    }

    case "textarea": {
      const textarea = element as HTMLTextAreaElement;
      return name === "value" && textarea.value !== textarea.defaultValue;
    }

    case "select": {
      return name === "value" && isDirtySelect(element as HTMLSelectElement);
    }

    case "option": {
      if (name !== "selected") return false;
      const option = element as HTMLOptionElement;
      const select = option.closest("select") as HTMLSelectElement | null;
      return select
        ? isDirtySelect(select)
        : option.selected !== option.defaultSelected;
    }

    default:
      return false;
  }
}

/** Hot-path attribute setter used by compiler-generated update groups. */
export function setAttribute(element: Element, rawName: string, value: unknown): void {
  const propertyName = rawName;
  const name = attributeAliases[rawName] ?? rawName;

  assertAttributeName(name);
  assertSafeURL(value, name);

  const isHTML = element.namespaceURI === HTML_NAMESPACE;

  if (name === "style") {
    setStyle(element, value);
    return;
  }

  if (isHTML && propertyNames.has(propertyName)) {
    if (shouldPreserveHydratedFormState(element, propertyName)) return;

    if (propertyName === "value") {
      (element as HTMLInputElement).value = value == null ? "" : String(value);
    } else {
      (element as unknown as Record<string, unknown>)[propertyName] = Boolean(value);
    }

    if (propertyName === "indeterminate") return;
  }

  if (value == null || value === false) {
    if (name in namespacedAttributes) {
      const [namespace, localName] = namespacedAttributes[name]!;
      element.removeAttributeNS(namespace, localName);
    } else {
      element.removeAttribute(name);
    }
    return;
  }

  if (booleanAttributes.has(name.toLowerCase())) {
    if (value) element.setAttribute(name, "");
    else element.removeAttribute(name);
    return;
  }

  const serialized = String(value);
  const namespaced = namespacedAttributes[name];

  if (namespaced) element.setAttributeNS(namespaced[0], name, serialized);
  else element.setAttribute(name, serialized);
}
