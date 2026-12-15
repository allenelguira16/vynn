import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";
import type { TemplateInsertBatchContext } from "./template-lowerer.ts";
import {
  arrowFunctionExpression,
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
  lowerTemplate(
    node: NodeOfType<"JSXElement">,
    allocator: ElementLowererAllocator,
    outerStatements?: Node[],
    batchContext?: TemplateInsertBatchContext,
  ): ExpressionNode | null;
  createElementStatements(
    node: NodeOfType<"JSXElement">,
    statements: Node[],
    allocator: ElementLowererAllocator,
    batchContext?: TemplateInsertBatchContext,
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

      const template = this.options.lowerTemplate(expression, allocator, statements);
      if (template) return template;

      return this.options.createElementStatements(expression, statements, allocator);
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
    batchContext?: TemplateInsertBatchContext,
  ): ExpressionNode {
    const templateStatements = outerStatements ?? [];
    const template = this.options.lowerTemplate(
      node,
      allocator,
      templateStatements,
      batchContext,
    );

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
    const elementId = this.options.createElementStatements(
      node,
      statements,
      allocator,
      batchContext,
    );

    if (outerStatements) return elementId;

    statements.push(returnStatement(elementId));
    return inheritSourceLocation(
      callExpression(arrowFunctionExpression([], blockStatement(statements)), []),
      node,
    );
  }
}
