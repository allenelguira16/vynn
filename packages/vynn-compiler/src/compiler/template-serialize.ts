import type { Node } from "../ast.ts";
import type { TemplateAttributeIR, TemplateBindingIR, TemplateElementIR, TemplateIR, TemplateNodeIR } from "./template-ir.ts";

const voidElements = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
  "meta", "param", "source", "track", "wbr",
]);
const unsupportedContextElements = new Set([
  "col", "colgroup", "iframe", "noembed", "noframes", "noscript", "plaintext",
  "pre", "listing", "html", "head", "body", "script", "style", "template",
  "title", "xmp",
]);
const booleanAttributes = new Set([
  "allowfullscreen", "alpha", "async", "autofocus", "autoplay", "capture",
  "checked", "controls", "containertimingignore", "credentialless",
  "customelementregistry", "default", "defer", "disabled", "disablepictureinpicture",
  "disableremoteplayback", "download", "formnovalidate", "headingreset", "hidden",
  "inert", "ismap", "itemscope", "loop", "multiple", "muted", "nomodule",
  "novalidate", "open", "playsinline", "readonly", "required", "reversed",
  "selected", "shadowrootclonable", "shadowrootcustomelementregistry",
  "shadowrootdelegatesfocus", "shadowrootserializable",
]);
const attributeAliases: Record<string, string> = {
  autoCapitalize: "autocapitalize", className: "class", colSpan: "colspan",
  contentEditable: "contenteditable", enterKeyHint: "enterkeyhint", htmlFor: "for",
  inputMode: "inputmode", rowSpan: "rowspan", tabIndex: "tabindex",
  xlinkActuate: "xlink:actuate", xlinkArcrole: "xlink:arcrole",
  xlinkHref: "xlink:href", xlinkRole: "xlink:role", xlinkShow: "xlink:show",
  xlinkTitle: "xlink:title", xlinkType: "xlink:type", xmlBase: "xml:base",
  xmlLang: "xml:lang", xmlSpace: "xml:space", xmlnsXlink: "xmlns:xlink",
};
const preservedSVGAttributes = new Set([
  "attributeName", "attributeType", "baseFrequency", "baseProfile", "calcMode",
  "contentScriptType", "contentStyleType", "diffuseConstant", "externalResourcesRequired",
  "filterRes", "filterUnits", "gradientTransform", "gradientUnits", "kernelMatrix",
  "kernelUnitLength", "keyPoints", "keySplines", "keyTimes", "lengthAdjust",
  "limitingConeAngle", "markerHeight", "markerUnits", "markerWidth", "numOctaves",
  "pathLength", "patternContentUnits", "patternTransform", "patternUnits",
  "preserveAspectRatio", "primitiveUnits", "refX", "refY", "specularConstant",
  "specularExponent", "stdDeviation", "surfaceScale", "targetX", "targetY",
  "textLength", "viewBox", "viewTarget", "xChannelSelector", "yChannelSelector",
]);


const tableSections = new Set(["thead", "tbody", "tfoot"]);
const tableTextContexts = new Set(["table", "thead", "tbody", "tfoot", "tr"]);
const selectTextContexts = new Set(["select", "optgroup"]);

function isValidSelectContext(tag: string, parentTag: string | null): boolean {
  if (tag === "select") {
    return parentTag !== "select" && parentTag !== "optgroup" && parentTag !== "option";
  }
  if (tag === "optgroup") return parentTag === "select";
  if (tag === "option") return parentTag === "select" || parentTag === "optgroup";
  if (parentTag === "select") return tag === "hr";
  if (parentTag === "optgroup" || parentTag === "option") return false;
  return true;
}

function hasStaticValueProperty(
  tag: string,
  attributes: readonly TemplateAttributeIR[],
): boolean {
  if (tag !== "select" && tag !== "textarea") return false;
  return attributes.some((attribute) =>
    attribute.kind === "static" &&
    (attribute.name.toLowerCase() === "value" ||
      attribute.name.toLowerCase() === "defaultvalue")
  );
}

function isValidTableContext(tag: string, parentTag: string | null): boolean {
  if (tag === "table") {
    return (
      parentTag !== "table" &&
      !tableSections.has(parentTag ?? "") &&
      parentTag !== "tr"
    );
  }
  if (tableSections.has(tag)) return parentTag === "table";
  if (tag === "tr") return tableSections.has(parentTag ?? "");
  if (tag === "td" || tag === "th") return parentTag === "tr";
  if (parentTag === "table") return false;
  if (tableSections.has(parentTag ?? "")) return false;
  if (parentTag === "tr") return false;
  return true;
}

function flattenFragments(children: readonly TemplateNodeIR[]): TemplateNodeIR[] {
  const flattened: TemplateNodeIR[] = [];
  for (const child of children) {
    if (child.kind === "fragment") flattened.push(...flattenFragments(child.children));
    else flattened.push(child);
  }
  return flattened;
}

function escapeText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function escapeAttribute(value: string): string {
  return escapeText(value).replace(/"/g, "&quot;");
}

/**
 * Textarea uses RCDATA, not ordinary child-node parsing. Serialize only text
 * children so markup cannot be reinterpreted as elements or comment anchors.
 * The HTML parser drops one initial LF after <textarea>; duplicate it here so
 * the resulting DOM text preserves the JSX value.
 */
function serializeTextareaChildren(
  children: readonly TemplateNodeIR[],
): { markup: string; count: number } | null {
  let value = "";
  for (const child of flattenFragments(children)) {
    if (child.kind !== "text" || child.preserveEmpty) return null;
    value += child.value;
  }

  const markup = (value.startsWith("\n") ? "\n" : "") + escapeText(value);
  return { markup, count: value.length > 0 ? 1 : 0 };
}

function serializeAttribute(attribute: TemplateAttributeIR, svg: boolean): string | null {
  if (attribute.kind !== "static") return null;
  const { name, value } = attribute;
  const lower = name.toLowerCase();

  if (
    lower === "html" || lower.startsWith("data-vynn-bind-") ||
    !/^[A-Za-z_:][A-Za-z0-9:._-]*$/.test(name)
  ) return null;
  if (
    /[A-Z]/.test(name) &&
    !(name in attributeAliases) &&
    !preservedSVGAttributes.has(name) &&
    !svg
  ) return null;

  if (booleanAttributes.has(lower) && typeof value === "boolean" && !value) return "";
  const attributeName = attributeAliases[name] ??
    (svg && !preservedSVGAttributes.has(name)
      ? name.replace(/[A-Z]/g, (character) => "-" + character.toLowerCase())
      : svg ? name : name.toLowerCase());
  const attributeValue = booleanAttributes.has(lower) && typeof value === "boolean"
    ? "" : String(value);
  return attributeName + '="' + escapeAttribute(attributeValue) + '"';
}

function serializeNode(
  node: TemplateNodeIR,
  parentTag: string | null = null,
): string | null {
  if (node.kind === "text") {
    if (node.value.length > 0 && tableTextContexts.has(parentTag ?? "")) return null;
    if (
      node.value.length > 0 &&
      selectTextContexts.has(parentTag ?? "") &&
      !/^[\t\n\f\r ]*$/.test(node.value)
    ) return null;
    if (node.value.length === 0) return node.preserveEmpty ? "<!--$0-->" : "";
    return escapeText(node.value);
  }
  if (node.kind === "fragment") {
    const children = serializeStaticChildren(node.children, parentTag);
    return children;
  }
  if (node.kind !== "element") return null;
  return serializeElement(node, parentTag);
}

function serializeStaticChildren(
  children: readonly TemplateNodeIR[],
  parentTag: string | null,
): string | null {
  if (parentTag === "textarea") {
    return serializeTextareaChildren(children)?.markup ?? null;
  }
  const flattened = flattenFragments(children);
  let markup = "";

  for (let index = 0; index < flattened.length;) {
    const child = flattened[index];

    if (parentTag === "table" && child.kind === "text" && child.value.length === 0) {
      index++;
      continue;
    }

    if (
      parentTag === "table" &&
      child.kind === "element" &&
      child.tag.toLowerCase() === "tr"
    ) {
      const rows: string[] = [];
      while (index < flattened.length) {
        const row = flattened[index];
        if (row.kind === "text" && row.value.length === 0) {
          index++;
          continue;
        }
        if (row.kind !== "element" || row.tag.toLowerCase() !== "tr") break;
        const serializedRow = serializeElement(row, "tbody");
        if (serializedRow === null) return null;
        rows.push(serializedRow);
        index++;
      }
      markup += "<tbody>" + rows.join("") + "</tbody>";
      continue;
    }

    const serialized = serializeNode(child, parentTag);
    if (serialized === null) return null;
    markup += serialized;
    index++;
  }

  return markup;
}

function serializeElement(
  node: TemplateElementIR,
  parentTag: string | null = null,
): string | null {
  const lowerTag = node.tag.toLowerCase();
  if (
    !/^[a-z][A-Za-z0-9._-]*$/.test(node.tag) ||
    unsupportedContextElements.has(lowerTag) ||
    !isValidTableContext(lowerTag, parentTag) ||
    !isValidSelectContext(lowerTag, parentTag) ||
    hasStaticValueProperty(lowerTag, node.attributes)
  ) return null;

  const attributes: string[] = [];
  for (const attribute of node.attributes) {
    const serialized = serializeAttribute(attribute, node.namespace === "svg");
    if (serialized === null) return null;
    if (serialized) attributes.push(serialized);
  }

  const opening = "<" + node.tag + (attributes.length ? " " + attributes.join(" ") : "") + ">";
  if (voidElements.has(lowerTag)) return node.children.length === 0 ? opening : null;

  const children = serializeStaticChildren(node.children, lowerTag);
  if (children === null) return null;
  return opening + children + "</" + node.tag + ">";
}


export type DynamicTemplateSerializationOptions = {
  isHoistableHeadElement(source: Node, tagName: string): boolean;
  assertDocumentStructure(source: Node, directElementTags: readonly string[]): void;
};

export type SerializedDynamicTemplateIR = {
  markup: string;
  bindings: TemplateBindingIR[];
};

/**
 * Serialize dynamic Template IR into HTML markers and an ordered binding plan.
 * Fragment wrappers are flattened for DOM paths, including keyed fragments:
 * keys remain IR metadata but do not correspond to DOM nodes.
 */
export function serializeDynamicTemplateIR(
  template: TemplateIR,
  options: DynamicTemplateSerializationOptions,
): SerializedDynamicTemplateIR | null {
  const bindingsBySource = new Map<Node, TemplateBindingIR>();
  for (const binding of template.bindings) bindingsBySource.set(binding.source, binding);

  const bindings: TemplateBindingIR[] = [];
  const isDocumentRoot =
    template.root.kind === "element" && template.root.node.tag.toLowerCase() === "html";
  let nextSlot = 0;

  const bindChild = (
    source: Node,
    path: readonly number[],
    component: boolean,
  ): string | null => {
    const binding = bindingsBySource.get(source);
    if (!binding || binding.kind !== "child" || !!binding.component !== component) return null;
    const slot = String(nextSlot++);
    bindings.push({ ...binding, targetPath: path, slot });
    return slot;
  };

  const bindAttribute = (
    source: Node,
    path: readonly number[],
    expectedKind: TemplateBindingIR["kind"],
  ): boolean => {
    const binding = bindingsBySource.get(source);
    if (!binding || binding.kind !== expectedKind) return false;
    bindings.push({ ...binding, targetPath: path });
    return true;
  };

  const hasDynamicTitleChild = (children: readonly TemplateNodeIR[]): boolean =>
    children.some((child) => {
      if (child.kind === "text") return false;
      if (child.kind === "fragment") return hasDynamicTitleChild(child.children);
      // Any nested element or component renders through a child slot in RCDATA.
      return true;
    });

  const serializeChildren = (
    children: readonly TemplateNodeIR[],
    parentPath: readonly number[],
    parentTag: string | null,
    startIndex = 0,
  ): { markup: string; count: number } | null => {
    if (parentTag === "textarea") return serializeTextareaChildren(children);
    const flattened = flattenFragments(children);
    let markup = "";
    let domIndex = startIndex;

    for (let childIndex = 0; childIndex < flattened.length;) {
      const child = flattened[childIndex];

      // The HTML fragment parser inserts a tbody around consecutive direct
      // tr children. Keep that synthetic wrapper in both markup and binding
      // paths so hydration walks the same DOM tree the browser creates.
      if (parentTag === "table" && child.kind === "text" && child.value.length === 0) {
        childIndex++;
        continue;
      }

      if (
        parentTag === "table" &&
        child.kind === "element" &&
        child.tag.toLowerCase() === "tr"
      ) {
        let tbodyMarkup = "";
        let rowIndex = 0;

        while (childIndex < flattened.length) {
          const row = flattened[childIndex];
          if (row.kind === "text" && row.value.length === 0) {
            childIndex++;
            continue;
          }
          if (row.kind !== "element" || row.tag.toLowerCase() !== "tr") break;

          const rowPath = [...parentPath, domIndex, rowIndex];
          const rowMarkup = serializeNode(row, rowPath, "tbody");
          if (rowMarkup === null) return null;
          tbodyMarkup += rowMarkup;
          rowIndex++;
          childIndex++;
        }

        markup += "<tbody>" + tbodyMarkup + "</tbody>";
        domIndex++;
        continue;
      }

      const childMarkup = serializeNode(
        child,
        [...parentPath, domIndex],
        parentTag,
      );
      if (childMarkup === null) return null;
      markup += childMarkup;
      domIndex++;
      childIndex++;
    }

    return { markup, count: domIndex - startIndex };
  };

  const serializeNode = (
    node: TemplateNodeIR,
    path: readonly number[],
    parentTag: string | null,
  ): string | null => {
    if (node.kind === "text") {
      if (node.value.length > 0 && tableTextContexts.has(parentTag ?? "")) return null;
      if (
        node.value.length > 0 &&
        selectTextContexts.has(parentTag ?? "") &&
        !/^[\t\n\f\r ]*$/.test(node.value)
      ) return null;
      if (node.value.length === 0) {
        if (node.preserveEmpty && (parentTag === "table" || parentTag === "tr")) return null;
        return node.preserveEmpty ? "<!--$0-->" : "";
      }
      return escapeText(node.value);
    }

    if (node.kind === "expression") {
      if (
        parentTag === "table" || parentTag === "tr" ||
        selectTextContexts.has(parentTag ?? "") || parentTag === "option"
      ) return null;
      const slot = bindChild(node.source, path, false);
      if (slot === null) return null;
      return "<!--$v" + slot + "-->";
    }

    if (node.kind === "component") {
      if (
        parentTag === "table" || selectTextContexts.has(parentTag ?? "") ||
        parentTag === "option"
      ) return null;
      const slot = bindChild(node.source, path, true);
      if (slot === null) return null;
      return "<!--$v" + slot + "-->";
    }

    if (node.kind !== "element") return null;

    const lowerTag = node.tag.toLowerCase();
    const documentContextElement =
      isDocumentRoot &&
      ((lowerTag === "html" && path.length === 0) ||
        ((lowerTag === "head" || lowerTag === "body") && parentTag === "html") ||
        (lowerTag === "title" && parentTag === "head"));
    const emptyIframe = lowerTag === "iframe" && node.children.length === 0;

    if (
      !/^[a-z][A-Za-z0-9._-]*$/.test(node.tag) ||
      (unsupportedContextElements.has(lowerTag) && !documentContextElement && !emptyIframe) ||
      !isValidTableContext(lowerTag, parentTag) ||
      !isValidSelectContext(lowerTag, parentTag) ||
      hasStaticValueProperty(lowerTag, node.attributes) ||
      options.isHoistableHeadElement(node.source, node.tag)
    ) {
      return null;
    }

    const attributes: string[] = [];
    for (const attribute of node.attributes) {
      if (attribute.kind === "static") {
        const serialized = serializeAttribute(attribute, node.namespace === "svg");
        if (serialized === null) return null;
        if (serialized) attributes.push(serialized);
        continue;
      }

      const expectedKind =
        attribute.kind === "dynamic"
          ? "attribute"
          : attribute.kind;
      if (!bindAttribute(attribute.source, path, expectedKind)) return null;
    }

    const opening =
      "<" + node.tag + (attributes.length ? " " + attributes.join(" ") : "") + ">";

    if (voidElements.has(lowerTag)) {
      return node.children.length === 0 ? opening : null;
    }

    if (lowerTag === "title" && hasDynamicTitleChild(node.children)) {
      const slot = String(nextSlot++);
      bindings.push({
        kind: "title",
        targetPath: path,
        source: node.source,
        slot,
      });
      return opening + "</" + node.tag + ">";
    }

    const children = serializeChildren(node.children, path, lowerTag);
    if (!children) return null;

    return opening + children.markup + "</" + node.tag + ">";
  };

  let markup: string;
  if (template.root.kind === "element") {
    const serialized = serializeNode(template.root.node, [], null);
    if (serialized === null) return null;
    markup = serialized;
  } else {
    const children = serializeChildren(template.root.children, [], null);
    if (!children) return null;
    markup = children.markup;
  }

  if (isDocumentRoot && template.root.kind === "element") {
    const directElementTags: string[] = [];
    const collectDirectTags = (children: readonly TemplateNodeIR[]): void => {
      for (const child of children) {
        if (child.kind === "fragment") {
          collectDirectTags(child.children);
        } else if (child.kind === "element") {
          directElementTags.push(child.tag);
        }
      }
    };
    collectDirectTags(template.root.node.children);
    options.assertDocumentStructure(template.source, directElementTags);
  }

  return { markup, bindings };
}

/** Serialize fully-static IR. Unsupported parser-sensitive contexts use host-element construction. */
export function serializeStaticTemplateIR(template: TemplateIR): string | null {
  if (!template.static) return null;
  if (template.root.kind === "element") return serializeElement(template.root.node);


  return serializeStaticChildren(template.root.children, null);
}
