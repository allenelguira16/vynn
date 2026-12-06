import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";
import {
  arrayExpression,
  arrowFunctionExpression,
  blockStatement,
  booleanLiteral,
  callExpression,
  getJSXAttributeName,
  identifier,
  isComponentElement,
  isExpression,
  isJSXAttribute,
  isJSXElement,
  isJSXEmptyExpression,
  isJSXExpressionContainer,
  isJSXFragment,
  isJSXIdentifier,
  isJSXSpreadAttribute,
  isJSXText,
  isLiteralString,
  normalizeJSXText,
  objectExpression,
  objectMethod,
  propertyKey,
  returnStatement,
  spreadElement,
  stringLiteral,
} from "../ast.ts";

export type HeadIdentifierAllocator = {
  nextElement(): NodeOfType<"Identifier">;
};

export type HeadRuntimeHelperName = "$registerHead" | "$registerHeadGroup";

export type DocumentHeadLowererOptions = {
  jsxKeyAttributes: WeakSet<object>;
  svgDescendants: WeakSet<object>;
  documentHeadElements: WeakSet<object>;
  documentHeadContentElements: WeakSet<object>;
  getJSXIdentifierName(name: Node): string;
  getRuntimeHelper(name: HeadRuntimeHelperName): NodeOfType<"Identifier">;
  isFragmentElement(node: Node): boolean;
  transformExpression(expression: ExpressionNode, allocator: HeadIdentifierAllocator): ExpressionNode;
  createComponentCall(node: NodeOfType<"JSXElement">, allocator: HeadIdentifierAllocator): ExpressionNode;
  createNestedFragment(
    node: NodeOfType<"JSXElement"> | NodeOfType<"JSXFragment">,
    allocator: HeadIdentifierAllocator,
    dynamicExpressions?: boolean,
  ): ExpressionNode;
  createComponentGetterBody(expression: ExpressionNode, allocator: HeadIdentifierAllocator): Node;
  throwLocatedError(node: Node | null | undefined, message: string): never;
};

/**
 * Owns document metadata classification, head-group registration, and
 * conversion of metadata JSX into lazily evaluated registration props.
 */
export class DocumentHeadLowerer {
  constructor(private readonly options: DocumentHeadLowererOptions) {}

  isHeadGroupElement(node: NodeOfType<"JSXElement">): boolean {
    return (
      isJSXIdentifier(node.openingElement.name) &&
      node.openingElement.name.name.toLowerCase() === "head" &&
      !this.options.documentHeadElements.has(node)
    );
  }

  isHoistableHeadElement(node: NodeOfType<"JSXElement">, tagName: string): boolean {
    if (tagName !== "title" && tagName !== "meta" && tagName !== "link") {
      return false;
    }

    if (
      this.options.svgDescendants.has(node) ||
      this.options.documentHeadContentElements.has(node)
    ) return false;

    // Metadata carrying microdata stays in its authored DOM location.
    return !node.openingElement.attributes.some(
      (attribute: Node) =>
        isJSXAttribute(attribute) &&
        getJSXAttributeName(attribute.name).toLowerCase() === "itemprop",
    );
  }

  createHeadRegistration(
    node: NodeOfType<"JSXElement">,
    tagName: string,
    allocator: HeadIdentifierAllocator,
  ): ExpressionNode | null {
    if (!this.isHoistableHeadElement(node, tagName)) return null;
    return callExpression(this.options.getRuntimeHelper("$registerHead"), [
      stringLiteral(tagName),
      arrowFunctionExpression([], this.createHeadProps(node, allocator)),
    ]);
  }

  createHeadGroupExpression(
    node: NodeOfType<"JSXElement">,
    allocator: HeadIdentifierAllocator,
  ): ExpressionNode {
    const entries: ExpressionNode[] = [];

    const collect = (child: Node): void => {
      if (isJSXText(child) || isJSXEmptyExpression(child)) return;

      if (isJSXFragment(child)) {
        for (const nested of child.children) collect(nested);
        return;
      }

      if (isJSXExpressionContainer(child)) {
        const expression = child.expression;
        if (!isJSXEmptyExpression(expression) && isExpression(expression)) {
          entries.push(this.options.transformExpression(expression, allocator));
        }
        return;
      }

      if (!isJSXElement(child)) return;

      if (this.options.isFragmentElement(child)) {
        entries.push(this.options.createNestedFragment(child, allocator, false));
        return;
      }
      if (isComponentElement(child)) {
        entries.push(this.options.createComponentCall(child, allocator));
        return;
      }

      const tagName = this.options.getJSXIdentifierName(child.openingElement.name);
      const registration = this.createHeadRegistration(child, tagName, allocator);
      if (registration) {
        entries.push(registration);
        return;
      }

      this.options.throwLocatedError(
        child,
        "A nested <head> group only accepts <title>, <meta>, <link>, fragments, and components. Received <" +
          tagName + ">.",
      );
    };

    for (const child of node.children) collect(child);

    return callExpression(this.options.getRuntimeHelper("$registerHeadGroup"), [
      arrowFunctionExpression([], arrayExpression(entries)),
    ]);
  }

  assertDocumentStructure(node: Node, directElementTags: readonly string[]): void {
    const headCount = directElementTags.filter((tag) => tag.toLowerCase() === "head").length;
    const bodyCount = directElementTags.filter((tag) => tag.toLowerCase() === "body").length;
    if (headCount !== 1 || bodyCount !== 1) {
      this.options.throwLocatedError(
        node,
        "A complete <html> document must contain exactly one direct <head> and one direct <body>.",
      );
    }
  }

  private createHeadProps(
    node: NodeOfType<"JSXElement">,
    allocator: HeadIdentifierAllocator,
  ): Node {
    const properties: Node[] = [];

    for (const attribute of node.openingElement.attributes) {
      if (isJSXSpreadAttribute(attribute)) {
        properties.push(
          spreadElement(this.options.transformExpression(attribute.argument, allocator)),
        );
        continue;
      }

      if (!isJSXAttribute(attribute) || this.options.jsxKeyAttributes.has(attribute)) continue;

      const name = getJSXAttributeName(attribute.name);
      if (name === "ref") continue;

      if (isLiteralString(attribute.value)) {
        properties.push(
          objectMethod(
            "get",
            propertyKey(name),
            [],
            blockStatement([returnStatement(stringLiteral(attribute.value.value))]),
          ),
        );
        continue;
      }

      if (isJSXExpressionContainer(attribute.value)) {
        const expression = attribute.value.expression;
        if (!isJSXEmptyExpression(expression) && isExpression(expression)) {
          properties.push(
            objectMethod(
              "get",
              propertyKey(name),
              [],
              this.options.createComponentGetterBody(expression, allocator),
            ),
          );
        }
        continue;
      }

      if (attribute.value === null) {
        properties.push(
          objectMethod(
            "get",
            propertyKey(name),
            [],
            blockStatement([returnStatement(booleanLiteral(true))]),
          ),
        );
      }
    }

    const children: Node[] = [];
    const collectText = (child: Node): void => {
      if (isJSXText(child)) {
        const text = normalizeJSXText(child.value);
        if (text) children.push(stringLiteral(text));
        return;
      }

      if (isJSXExpressionContainer(child)) {
        const expression = child.expression;
        if (!isJSXEmptyExpression(expression) && isExpression(expression)) {
          children.push(this.options.transformExpression(expression, allocator));
        }
        return;
      }

      if (isJSXFragment(child)) {
        for (const nested of child.children) collectText(nested);
        return;
      }

      if (isJSXElement(child)) {
        if (this.options.isFragmentElement(child)) {
          for (const nested of child.children) collectText(nested);
        } else if (isComponentElement(child)) {
          children.push(this.options.createComponentCall(child, allocator));
        } else {
          // Head content is text. Preserve nested formatting text without
          // constructing body DOM for markup that cannot live in <head>.
          for (const nested of child.children) collectText(nested);
        }
      }
    };

    for (const child of node.children) collectText(child);

    if (children.length > 0) {
      const value = children.length === 1 ? children[0] : arrayExpression(children);
      properties.push(
        objectMethod(
          "get",
          identifier("children"),
          [],
          blockStatement([returnStatement(value)]),
        ),
      );
    }

    return objectExpression(properties);
  }
}
