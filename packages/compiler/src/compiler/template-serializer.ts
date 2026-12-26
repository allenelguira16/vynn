import type { Node, NodeOfType } from "../ast.ts";
import {
  getJSXAttributeName,
  isComponentElement,
  isExpression,
  isJSXAttribute,
  isJSXElement,
  isJSXEmptyExpression,
  isJSXExpressionContainer,
  isJSXFragment,
  isJSXSpreadAttribute,
  isJSXText,
  isLiteralString,
  isType,
  normalizeJSXText,
} from "../ast.ts";

export type TemplateBinding = {
  kind: "attribute" | "spread" | "child" | "title";
  path: number[];
  node: Node;
  slot?: string;
};

type TemplateNodeShape =
  | {
      kind: "element";
      tag: string;
      attributes: Array<[string, string]>;
      children: TemplateNodeShape[];
    }
  | { kind: "text"; value: string }
  | { kind: "anchor"; id: string };

export type TemplateSerializerOptions = {
  jsxKeyAttributes: WeakSet<object>;
  svgDescendants: WeakSet<object>;
  getJSXIdentifierName(name: Node): string;
  getEventAttribute(name: string): { name: string; capture: boolean } | null;
  throwLocatedError(node: Node | null | undefined, message: string): never;
};

/**
 * Serializes supported host JSX into static HTML and a compact binding
 * descriptor. Runtime expression lowering remains owned by TransformState.
 */
export class TemplateSerializer {
  constructor(private readonly options: TemplateSerializerOptions) {}

  serialize(
    node: NodeOfType<"JSXElement">,
  ):
    | {
        markup: string;
        bindings: TemplateBinding[];
      }
    | undefined {
    const booleanAttributes = new Set([
      "allowfullscreen",
      "alpha",
      "async",
      "autofocus",
      "autoplay",
      "capture",
      "checked",
      "controls",
      "containertimingignore",
      "credentialless",
      "customelementregistry",
      "default",
      "defer",
      "disabled",
      "disablepictureinpicture",
      "disableremoteplayback",
      "download",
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

    const attributeAliases: Record<string, string> = {
      autoCapitalize: "autocapitalize",
      className: "class",
      colSpan: "colspan",
      contentEditable: "contenteditable",
      enterKeyHint: "enterkeyhint",
      htmlFor: "for",
      inputMode: "inputmode",
      rowSpan: "rowspan",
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

    const preservedSVGAttributes = new Set([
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

    const voidElements = new Set([
      "area",
      "base",
      "br",
      "col",
      "embed",
      "hr",
      "img",
      "input",
      "link",
      "meta",
      "param",
      "source",
      "track",
      "wbr",
    ]);

    const unsupportedContextElements = new Set([
      "col",
      "colgroup",
      "iframe",
      "noembed",
      "noframes",
      "noscript",
      "option",
      "optgroup",
      "plaintext",
      "pre",
      "listing",
      "html",
      "head",
      "body",
      "script",
      "select",
      "style",
      "template",
      "textarea",
      "title",
      "xmp",
    ]);

    const isDocumentRoot =
      this.options.getJSXIdentifierName(node.openingElement.name).toLowerCase() === "html";
    const tableSections = new Set(["thead", "tbody", "tfoot"]);
    const isValidTableContext = (tag: string, parentTag: string | null): boolean => {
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
    };
    const bindings: TemplateBinding[] = [];
    let anchorIndex = 0;

    type SerializedNodes = {
      markup: string;
      nodes: TemplateNodeShape[];
    };

    const appendNode = (
      nodes: TemplateNodeShape[],
      nodeToAppend: TemplateNodeShape,
    ): void => {
      const previous = nodes[nodes.length - 1];

      if (
        previous?.kind === "text" &&
        nodeToAppend.kind === "text" &&
        previous.value !== "" &&
        nodeToAppend.value !== ""
      ) {
        previous.value += nodeToAppend.value;
        return;
      }

      nodes.push(nodeToAppend);
    };

    const hasDynamicTitleChild = (child: Node): boolean => {
      if (isJSXText(child)) return false;

      if (isJSXFragment(child)) {
        return child.children.some(hasDynamicTitleChild);
      }

      if (isJSXExpressionContainer(child)) {
        const expression = child.expression;
        if (isJSXEmptyExpression(expression)) return false;

        return !(
          isType(expression, "Literal") &&
          (typeof expression.value === "string" || typeof expression.value === "number")
        );
      }

      return isJSXElement(child);
    };

    const serialize = (
      current: Node,
      path: number[],
      siblings?: TemplateNodeShape[],
      parentTag: string | null = null,
    ): SerializedNodes | undefined => {
      if (isJSXText(current)) {
        const value = normalizeJSXText(current.value);
        if (!value) return { markup: "", nodes: [] };
        if (
          parentTag === "table" ||
          parentTag === "thead" ||
          parentTag === "tbody" ||
          parentTag === "tfoot" ||
          parentTag === "tr"
        ) {
          return undefined;
        }

        const descriptor: TemplateNodeShape = { kind: "text", value };
        if (siblings) appendNode(siblings, descriptor);

        return {
          markup: this.escapeStaticText(value),
          nodes: siblings ? [] : [descriptor],
        };
      }

      if (isJSXFragment(current)) {
        const nodes = siblings ?? [];
        let markup = "";

        for (const child of current.children) {
          const index = nodes.length;
          const childPath = siblings
            ? [...path.slice(0, -1), index]
            : [...path, index];
          const childResult = serialize(child, childPath, nodes, parentTag);
          if (!childResult) return undefined;

          markup += childResult.markup;
        }

        return { markup, nodes: siblings ? [] : nodes };
      }

      if (isJSXExpressionContainer(current)) {
        const expression = current.expression;
        if (isJSXEmptyExpression(expression)) return { markup: "", nodes: [] };
        if (parentTag === "table" || parentTag === "tr") return undefined;

        if (
          isType(expression, "Literal") &&
          (typeof expression.value === "string" || typeof expression.value === "number")
        ) {
          const value = String(expression.value);
          const descriptor: TemplateNodeShape = { kind: "text", value };
          if (siblings) appendNode(siblings, descriptor);

          return {
            markup: value === "" ? "<!--$0-->" : this.escapeStaticText(value),
            nodes: siblings ? [] : [descriptor],
          };
        }

        const id = String(anchorIndex++);
        const isTitleSlot = parentTag === "title";
        const startDescriptor: TemplateNodeShape = {
          kind: "anchor",
          id: "start-" + id,
        };
        const descriptor: TemplateNodeShape = { kind: "anchor", id };
        const bindingPath =
          isTitleSlot && path.length > 0
            ? [...path.slice(0, -1), path[path.length - 1] + 1]
            : path;

        bindings.push({ kind: "child", path: bindingPath, node: current, slot: id });
        if (siblings) {
          if (isTitleSlot) appendNode(siblings, startDescriptor);
          appendNode(siblings, descriptor);
        }

        return {
          markup:
            (isTitleSlot ? "<!--$vs" + id + "-->" : "") +
            "<!--$v" +
            id +
            "-->",
          nodes: siblings ? [] : isTitleSlot ? [startDescriptor, descriptor] : [descriptor],
        };
      }

      if (!isJSXElement(current)) return undefined;

      if (isComponentElement(current)) {
        if (parentTag === "table") return undefined;

        const id = String(anchorIndex++);
        const isTitleSlot = parentTag === "title";
        const startDescriptor: TemplateNodeShape = {
          kind: "anchor",
          id: "start-" + id,
        };
        const descriptor: TemplateNodeShape = { kind: "anchor", id };
        const bindingPath =
          isTitleSlot && path.length > 0
            ? [...path.slice(0, -1), path[path.length - 1] + 1]
            : path;

        bindings.push({ kind: "child", path: bindingPath, node: current, slot: id });
        if (siblings) {
          if (isTitleSlot) appendNode(siblings, startDescriptor);
          appendNode(siblings, descriptor);
        }

        return {
          markup:
            (isTitleSlot ? "<!--$vs" + id + "-->" : "") +
            "<!--$v" +
            id +
            "-->",
          nodes: siblings ? [] : isTitleSlot ? [startDescriptor, descriptor] : [descriptor],
        };
      }

      const tagName = this.options.getJSXIdentifierName(current.openingElement.name);
      const lowerTagName = tagName.toLowerCase();

      const isDocumentContextElement =
        isDocumentRoot &&
        ((lowerTagName === "html" && current === node) ||
          ((lowerTagName === "head" || lowerTagName === "body") && parentTag === "html") ||
          (lowerTagName === "title" && parentTag === "head"));

      // Iframes use the HTML parser's raw-text state. An empty iframe has no
      // fallback content whose parsing could differ, so it is safe to serialize.
      const isEmptyIframe = lowerTagName === "iframe" && current.children.length === 0;

      // Standalone table fragments are compiled in the context where HTML
      // expects them to be mounted. This mirrors Solid's table-partial
      // handling: a row is validated under <tbody>, while a cell is
      // validated under <tr>. The emitted template remains the fragment
      // itself, so list callbacks can clone one complete <tr> subtree.
      const tableParentContext =
        current === node && parentTag === null
          ? lowerTagName === "tr"
            ? "tbody"
            : lowerTagName === "td" || lowerTagName === "th"
              ? "tr"
              : parentTag
          : parentTag;

      if (
        !/^[a-z][A-Za-z0-9._-]*$/.test(tagName) ||
        (unsupportedContextElements.has(lowerTagName) &&
          !isDocumentContextElement &&
          !isEmptyIframe) ||
        !isValidTableContext(lowerTagName, tableParentContext)
      ) {
        return undefined;
      }

      const markupAttributes: string[] = [];
      const staticAttributes: Array<[string, string]> = [];

      for (const attribute of current.openingElement.attributes) {
        if (isJSXSpreadAttribute(attribute)) {
          bindings.push({ kind: "spread", path: [...path], node: attribute });
          continue;
        }

        if (!isJSXAttribute(attribute)) return undefined;
        if (this.options.jsxKeyAttributes.has(attribute)) continue;

        const sourceName = getJSXAttributeName(attribute.name);
        const lowerName = sourceName.toLowerCase();

        if (
          lowerName === "html" ||
          lowerName.startsWith("data-vynn-bind-") ||
          !/^[A-Za-z_:][A-Za-z0-9:._-]*$/.test(sourceName)
        ) {
          return undefined;
        }

        const eventAttribute = this.options.getEventAttribute(sourceName);

        if (
          /[A-Z]/.test(sourceName) &&
          !(sourceName in attributeAliases) &&
          !preservedSVGAttributes.has(sourceName) &&
          !this.options.svgDescendants.has(current) &&
          !eventAttribute
        ) {
          return undefined;
        }

        if (sourceName === "ref") {
          if (
            isJSXExpressionContainer(attribute.value) &&
            !isJSXEmptyExpression(attribute.value.expression) &&
            isExpression(attribute.value.expression)
          ) {
            bindings.push({ kind: "attribute", path: [...path], node: attribute });
          }
          continue;
        }

        if (eventAttribute) {
          if (
            isJSXExpressionContainer(attribute.value) &&
            isExpression(attribute.value.expression)
          ) {
            bindings.push({ kind: "attribute", path: [...path], node: attribute });
          }
          continue;
        }

        const attributeName =
          attributeAliases[sourceName] ??
          (this.options.svgDescendants.has(current) && !preservedSVGAttributes.has(sourceName)
            ? sourceName.replace(/[A-Z]/g, (character) => "-" + character.toLowerCase())
            : this.options.svgDescendants.has(current)
              ? sourceName
              : sourceName.toLowerCase());
        let rawValue: string | number | boolean | null | undefined;

        if (attribute.value === null) {
          rawValue = true;
        } else if (isLiteralString(attribute.value)) {
          rawValue = attribute.value.value;
        } else if (isJSXExpressionContainer(attribute.value)) {
          const expression = attribute.value.expression;
          if (isJSXEmptyExpression(expression)) continue;

          if (
            isType(expression, "Literal") &&
            (expression.value === null ||
              typeof expression.value === "string" ||
              typeof expression.value === "number" ||
              typeof expression.value === "boolean")
          ) {
            rawValue = expression.value as string | number | boolean | null;
          } else {
            bindings.push({ kind: "attribute", path: [...path], node: attribute });
            continue;
          }
        } else {
          continue;
        }

        if (booleanAttributes.has(lowerName) && typeof rawValue === "boolean") {
          if (!rawValue) continue;
          rawValue = "";
        }

        if (rawValue != null) {
          const value = String(rawValue);
          staticAttributes.push([attributeName, value]);
          markupAttributes.push(
            attributeName + '="' + this.escapeStaticAttribute(value) + '"',
          );
        }
      }

      const children: TemplateNodeShape[] = [];
      let childMarkup = "";
      const hasDynamicTitleContent =
        lowerTagName === "title" && current.children.some(hasDynamicTitleChild);

      if (hasDynamicTitleContent) {
        bindings.push({ kind: "title", path: [...path], node: current });
      } else {
        for (let childIndex = 0; childIndex < current.children.length; ) {
          const child = current.children[childIndex];

          // HTML fragment parsing inserts <tbody> around direct <tr> children.
          // Emit that wrapper in both the markup and descriptor so SSR and hydration
          // navigate the same node paths.
          if (
            lowerTagName === "table" &&
            isJSXElement(child) &&
            this.options.getJSXIdentifierName(child.openingElement.name).toLowerCase() === "tr"
          ) {
            const tbodyChildren: TemplateNodeShape[] = [];
            const tbodyPath = [...path, children.length];
            let tbodyMarkup = "";

            while (childIndex < current.children.length) {
              const row = current.children[childIndex];

              if (isJSXText(row) && !normalizeJSXText(row.value)) {
                childIndex++;
                continue;
              }

              if (
                !isJSXElement(row) ||
                this.options.getJSXIdentifierName(row.openingElement.name).toLowerCase() !== "tr"
              ) {
                break;
              }

              const rowResult = serialize(
                row,
                [...tbodyPath, tbodyChildren.length],
                tbodyChildren,
                "tbody",
              );
              if (!rowResult) return undefined;

              tbodyMarkup += rowResult.markup;
              childIndex++;
            }

            children.push({
              kind: "element",
              tag: "tbody",
              attributes: [],
              children: tbodyChildren,
            });
            childMarkup += "<tbody>" + tbodyMarkup + "</tbody>";
            continue;
          }

          const childResult = serialize(
            child,
            [...path, children.length],
            children,
            lowerTagName,
          );
          if (!childResult) return undefined;

          childMarkup += childResult.markup;
          childIndex++;
        }
      }

      const opening =
        "<" + tagName + (markupAttributes.length ? " " + markupAttributes.join(" ") : "") + ">";
      const element: TemplateNodeShape = {
        kind: "element",
        tag: tagName,
        attributes: staticAttributes,
        children: voidElements.has(lowerTagName) ? [] : children,
      };

      if (voidElements.has(lowerTagName) && children.length > 0) return undefined;

      if (siblings) appendNode(siblings, element);

      const markup = voidElements.has(lowerTagName)
        ? opening
        : opening + childMarkup + "</" + tagName + ">";

      return { markup, nodes: siblings ? [] : [element] };
    };

    const result = serialize(node, [], undefined, null);

    if (!result || result.nodes.length !== 1 || result.nodes[0].kind !== "element") {
      return undefined;
    }

    if (isDocumentRoot) {
      const children = result.nodes[0].children.filter(
        (child): child is Extract<TemplateNodeShape, { kind: "element" }> =>
          child.kind === "element",
      );
      const heads = children.filter((child) => child.tag.toLowerCase() === "head");
      const bodies = children.filter((child) => child.tag.toLowerCase() === "body");

      if (heads.length !== 1 || bodies.length !== 1) {
        this.options.throwLocatedError(
          node,
          "A complete <html> document must contain exactly one direct <head> and one direct <body>.",
        );
      }
    }

    return {
      markup: result.markup,
      bindings,
    };
  }


  private escapeStaticText(value: string): string {
    return value
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  private escapeStaticAttribute(value: string): string {
    return this.escapeStaticText(value).replace(/"/g, "&quot;");
  }

}
