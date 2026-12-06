import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";
import {
  arrowFunctionExpression,
  arrayExpression,
  blockStatement,
  callExpression,
  inheritSourceLocation,
  isComponentElement,
  isJSXElement,
  isJSXFragment,
  returnStatement,
} from "../ast.ts";

export type ElementLowererAllocator = {
  nextElement(): NodeOfType<"Identifier">;
};

export type ElementLowererOptions = {
  createComponentCall(node: NodeOfType<"JSXElement">, allocator: ElementLowererAllocator): ExpressionNode;
  getJSXIdentifierName(name: Node): string;
  isHoistableHeadElement(node: NodeOfType<"JSXElement">, tagName: string): boolean;
  isHeadGroupElement(node: NodeOfType<"JSXElement">): boolean;
  createHeadGroupExpression(node: NodeOfType<"JSXElement">, allocator: ElementLowererAllocator): ExpressionNode;
  lowerTemplate(
    node: NodeOfType<"JSXElement">,
    allocator: ElementLowererAllocator,
    outerStatements?: Node[],
  ): ExpressionNode | null;
  createElementStatements(
    node: NodeOfType<"JSXElement">,
    statements: Node[],
    allocator: ElementLowererAllocator,
  ): NodeOfType<"Identifier">;
  transformFragment(
    fragment: NodeOfType<"JSXFragment">,
    allocator: ElementLowererAllocator,
    dynamicExpressions: boolean,
  ): ExpressionNode;
  transformExpression(expression: ExpressionNode, allocator: ElementLowererAllocator): ExpressionNode;
};

/**
 * Coordinates JSX dispatch across the component, template, host-element,
 * fragment and expression passes. It owns no JSX serialization or runtime
 * binding logic itself.
 */
export class ElementLowerer {
  constructor(private readonly options: ElementLowererOptions) {}

  transformStatementContextExpression(
    expression: ExpressionNode,
    allocator: ElementLowererAllocator,
    statements: Node[],
    dynamicExpressions = false,
  ): ExpressionNode {
    if (isJSXElement(expression)) {
      if (isComponentElement(expression)) return this.options.createComponentCall(expression, allocator);

      const tagName = this.options.getJSXIdentifierName(expression.openingElement.name);
      const hoistedHead = this.options.isHoistableHeadElement(expression, tagName);

      if (!hoistedHead) {
        const template = this.options.lowerTemplate(expression, allocator, statements);
        if (template) return template;
      }

      const element = this.options.createElementStatements(expression, statements, allocator);
      return hoistedHead ? arrayExpression([]) : element;
    }

    if (isJSXFragment(expression)) {
      return this.options.transformFragment(expression, allocator, dynamicExpressions);
    }

    return this.options.transformExpression(expression, allocator);
  }

  createComponentCall(
    node: NodeOfType<"JSXElement">,
    allocator: ElementLowererAllocator,
  ): ExpressionNode {
    return this.options.createComponentCall(node, allocator);
  }

  createElement(
    node: NodeOfType<"JSXElement">,
    allocator: ElementLowererAllocator,
    outerStatements?: Node[],
  ): ExpressionNode {
    if (this.options.isHeadGroupElement(node)) {
      return inheritSourceLocation(this.options.createHeadGroupExpression(node, allocator), node);
    }

    const templateStatements = outerStatements ?? [];
    const template = this.options.lowerTemplate(node, allocator, templateStatements);

    if (template) {
      if (outerStatements) return template;
      if (templateStatements.length === 0) return template;

      templateStatements.push(returnStatement(template));
      return inheritSourceLocation(
        callExpression(arrowFunctionExpression([], blockStatement(templateStatements)), []),
        node,
      );
    }

    const statements = outerStatements ?? [];
    const tagName = this.options.getJSXIdentifierName(node.openingElement.name);
    const hoistedHead = this.options.isHoistableHeadElement(node, tagName);
    const elementId = this.options.createElementStatements(node, statements, allocator);

    if (outerStatements) return hoistedHead ? arrayExpression([]) : elementId;

    statements.push(returnStatement(hoistedHead ? arrayExpression([]) : elementId));
    return inheritSourceLocation(
      callExpression(arrowFunctionExpression([], blockStatement(statements)), []),
      node,
    );
  }
}
