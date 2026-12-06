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

export type HeadLowererAllocator = { nextElement(): NodeOfType<"Identifier"> };
export type HeadRuntimeHelperName = "$registerHead" | "$registerHeadGroup";
export type HeadLowererOptions = {
  jsxKeyAttributes: WeakSet<object>;
  getJSXIdentifierName(name: Node): string;
  isHoistableHeadElement(node: NodeOfType<"JSXElement">, tagName: string): boolean;
  getRuntimeHelper(name: HeadRuntimeHelperName): NodeOfType<"Identifier">;
  transformExpression(expression: ExpressionNode, allocator: HeadLowererAllocator): ExpressionNode;
  createComponentCall(node: NodeOfType<"JSXElement">, allocator: HeadLowererAllocator): ExpressionNode;
  createComponentGetterBody(
    expression: ExpressionNode,
    allocator: HeadLowererAllocator,
    node: NodeOfType<"JSXElement">,
  ): NodeOfType<"BlockStatement">;
  throwLocatedError(node: Node | null | undefined, message: string): never;
};

/**
 * Lowers document-head groups and their lazy props/children getters, separate
 * from ordinary host-element construction.
 */
export class HeadLowerer {
  constructor(private readonly options: HeadLowererOptions) {}

  createHeadGroupExpression(
    node: NodeOfType<"JSXElement">,
    allocator: HeadLowererAllocator,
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

      if (isComponentElement(child)) {
        entries.push(this.options.createComponentCall(child, allocator));
        return;
      }

      const tagName = this.options.getJSXIdentifierName(child.openingElement.name);
      if (this.options.isHoistableHeadElement(child, tagName)) {
        entries.push(
          callExpression(this.options.getRuntimeHelper("$registerHead"), [
            stringLiteral(tagName),
            arrowFunctionExpression([], this.createHeadProps(child, allocator)),
          ]),
        );
        return;
      }

      this.options.throwLocatedError(
        child,
        `A nested <head> group only accepts <title>, <meta>, <link>, fragments, and components. Received <${tagName}>.`,
      );
    };

    for (const child of node.children) collect(child);

    return callExpression(this.options.getRuntimeHelper("$registerHeadGroup"), [
      arrowFunctionExpression([], arrayExpression(entries)),
    ]);
  }

  createHeadProps(
    node: NodeOfType<"JSXElement">,
    allocator: HeadLowererAllocator,
  ): Node {
    const properties: Node[] = [];

    for (const attribute of node.openingElement.attributes) {
      if (isJSXSpreadAttribute(attribute)) {
        properties.push(
          spreadElement(this.options.transformExpression(attribute.argument, allocator)),
        );
        continue;
      }

      if (!isJSXAttribute(attribute)) continue;
      if (this.options.jsxKeyAttributes.has(attribute)) continue;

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
              this.options.createComponentGetterBody(expression, allocator, node),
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
        if (isComponentElement(child)) {
          children.push(this.options.createComponentCall(child, allocator));
        } else {
          // Head content is text. Preserve the text of nested formatting tags
          // without constructing body DOM for markup that cannot live in <head>.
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
