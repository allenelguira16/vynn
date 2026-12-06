import type { Node, NodeOfType } from "../ast.ts";
import {
  forEachChild,
  getJSXAttributeName,
  getJSXIdentifierName as getJSXIdentifierNameFromAST,
  getNodeProperty,
  getVisitorKeys,
  isArrowFunctionExpression,
  isBlockStatement,
  isCallExpression,
  isExpression,
  isFunctionExpression,
  isFunctionLike,
  isIdentifier,
  isJSXAttribute,
  isJSXElement,
  isJSXFragment,
  isJSXIdentifier,
  isLiteralString,
  isMemberExpression,
  isNode,
  isNodeArray,
  isReturnStatement,
  isSpreadElement,
} from "../ast.ts";

export type JSXAnalyzerOptions = {
  namedMapCallbacks: WeakMap<object, Node>;
  isTypeOnlyPropRewriteKey(key: string): boolean;
  throwLocatedError(node: Node | null | undefined, message: string): never;
};

/**
 * Collects JSX semantic metadata and answers structural JSX-analysis queries.
 * Shared metadata lets the template, host, list, component and callback passes
 * agree on key attributes, SVG context, document head and JSX-producing maps.
 */
export class JSXAnalyzer {
  readonly jsxKeyAttributes = new WeakSet<object>();
  readonly svgDescendants = new WeakSet<object>();
  private readonly documentHeadNodes = new WeakSet<object>();
  private readonly documentHeadContentNodes = new WeakSet<object>();

  constructor(private readonly options: JSXAnalyzerOptions) {}

  getJSXIdentifierName(name: Node): string {
    try {
      return getJSXIdentifierNameFromAST(name);
    } catch (error) {
      this.options.throwLocatedError(
        name,
        error instanceof Error ? error.message : "Unsupported JSX tag name.",
      );
    }
  }

  collectJSXKeyAttributes(node: Node): void {
    if (isJSXElement(node)) {
      for (const attribute of node.openingElement.attributes) {
        if (
          isJSXAttribute(attribute) &&
          getJSXAttributeName(attribute.name) === "key"
        ) {
          this.jsxKeyAttributes.add(attribute);
        }
      }
    }

    forEachChild(node, (child) => this.collectJSXKeyAttributes(child));
  }

  collectSvgDescendants(node: Node, insideSvg: boolean): void {
    let childrenInsideSvg = insideSvg;

    if (isJSXElement(node)) {
      const tagName = isJSXIdentifier(node.openingElement.name)
        ? node.openingElement.name.name.toLowerCase()
        : "";
      const isSvgElement = insideSvg || tagName === "svg";

      if (isSvgElement) this.svgDescendants.add(node);

      // foreignObject itself is SVG, but its descendants use the HTML namespace.
      childrenInsideSvg = isSvgElement && tagName !== "foreignobject";
    }

    forEachChild(node, (child) => this.collectSvgDescendants(child, childrenInsideSvg));
  }

  collectDocumentHeadNodes(
    node: Node,
    parentTag: string | null = null,
    insideDocumentHead = false,
  ): void {
    if (isJSXElement(node)) {
      // Only intrinsic HTML tags participate in document-head detection.
      // Member-expression component names such as <Layout.Head /> are not HTML tags.
      const tagName = isJSXIdentifier(node.openingElement.name)
        ? node.openingElement.name.name.toLowerCase()
        : "";
      const isDocumentHead = tagName === "head" && parentTag === "html";
      const insideHead = insideDocumentHead || isDocumentHead;

      if (isDocumentHead) this.documentHeadNodes.add(node);
      if (insideHead) this.documentHeadContentNodes.add(node);

      forEachChild(node, (child) =>
        this.collectDocumentHeadNodes(child, tagName, insideHead),
      );
      return;
    }

    forEachChild(node, (child) =>
      this.collectDocumentHeadNodes(child, parentTag, insideDocumentHead),
    );
  }

  isHeadGroupElement(node: NodeOfType<"JSXElement">): boolean {
    return (
      isJSXIdentifier(node.openingElement.name) &&
      node.openingElement.name.name.toLowerCase() === "head" &&
      !this.documentHeadNodes.has(node)
    );
  }

  isHoistableHeadElement(node: NodeOfType<"JSXElement">, tagName: string): boolean {
    if (tagName !== "title" && tagName !== "meta" && tagName !== "link") {
      return false;
    }

    if (this.svgDescendants.has(node) || this.documentHeadContentNodes.has(node)) return false;

    // Metadata inside an authored document <head> stays in that document
    // template. Metadata outside it is still placed in the active document head.
    // React keeps microdata metadata in its local DOM position.
    return !node.openingElement.attributes.some(
      (attribute: Node) =>
        isJSXAttribute(attribute) &&
        getJSXAttributeName(attribute.name).toLowerCase() === "itemprop",
    );
  }

  containsJSXInReturns(node: Node | null | undefined): boolean {
    if (!node || isFunctionLike(node)) return false;
    if (isReturnStatement(node)) return this.containsJSX(node.argument);

    for (const key of getVisitorKeys(node)) {
      if (this.options.isTypeOnlyPropRewriteKey(key)) continue;
      const value = getNodeProperty(node, key);

      if (isNodeArray(value)) {
        for (const child of value) {
          if (isNode(child) && this.containsJSXInReturns(child)) return true;
        }
      } else if (isNode(value) && this.containsJSXInReturns(value)) {
        return true;
      }
    }
    return false;
  }

  containsJSX(node: Node | null | undefined): boolean {
    if (!node) return false;
    if (isJSXElement(node) || isJSXFragment(node)) return true;
    if (isCallExpression(node) && this.isJSXMapExpression(node)) return true;
    if (isFunctionLike(node)) return false;
    for (const key of getVisitorKeys(node)) {
      const value = getNodeProperty(node, key);
      if (isNodeArray(value)) {
        for (const child of value) if (isNode(child) && this.containsJSX(child)) return true;
      } else if (isNode(value) && this.containsJSX(value)) return true;
    }
    return false;
  }

  mapCallbackReturnsJSX(callback: Node): boolean {
    if (!isArrowFunctionExpression(callback) && !isFunctionExpression(callback)) return false;
    if (callback.async || callback.generator) return false;

    return isBlockStatement(callback.body)
      ? this.containsJSXInReturns(callback.body)
      : this.containsJSX(callback.body);
  }

  isJSXMapExpression(expression: Node): boolean {
    if (
      !isCallExpression(expression) ||
      expression.arguments.length < 1 ||
      expression.arguments.some((argument) => isSpreadElement(argument))
    )
      return false;
    const callee = expression.callee;
    if (!isMemberExpression(callee)) return false;
    if (callee.computed) {
      if (!isLiteralString(callee.property) || callee.property.value !== "map") return false;
    } else if (!isIdentifier(callee.property) || callee.property.name !== "map") {
      return false;
    }
    if (this.options.namedMapCallbacks.has(expression)) return true;

    const callback = expression.arguments[0];
    return isExpression(callback) && this.mapCallbackReturnsJSX(callback);
  }


}
