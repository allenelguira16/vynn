import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";
import {
  arrayExpression,
  callExpression,
  isComponentElement,
  isExpression,
  isJSXElement,
  isJSXEmptyExpression,
  isJSXExpressionContainer,
  isJSXFragment,
  isJSXText,
  isStringLiteral,
  normalizeJSXText,
  stringLiteral,
} from "../ast.ts";

export type FragmentLowererAllocator = {
  nextElement(): NodeOfType<"Identifier">;
};

export type FragmentLowererOptions = {
  getRuntimeHelper(name: "$text"): NodeOfType<"Identifier">;
  createComponentCall(
    node: NodeOfType<"JSXElement">,
    allocator: FragmentLowererAllocator,
  ): ExpressionNode;
  createElement(
    node: NodeOfType<"JSXElement">,
    allocator: FragmentLowererAllocator,
  ): ExpressionNode;
  transformEmbeddedExpression(
    expression: ExpressionNode,
    allocator: FragmentLowererAllocator,
  ): ExpressionNode;
  isForExpression(expression: Node): boolean;
  isIfExpression(expression: Node): boolean;
  isNodesExpression(expression: Node): boolean;
  createDynamicExpression(expression: ExpressionNode): ExpressionNode;
};

/**
 * Lowers JSX fragments into arrays of child expressions. Fragment wrappers
 * are erased, nested fragments are flattened, and expression children retain
 * the same dynamic-range rules used by the surrounding JSX context.
 */
export class FragmentLowerer {
  constructor(private readonly options: FragmentLowererOptions) {}

  transform(
    fragment: NodeOfType<"JSXFragment">,
    allocator: FragmentLowererAllocator,
    dynamicExpressions = false,
  ): ExpressionNode {
    const children: ExpressionNode[] = [];
    this.appendChildren(fragment, allocator, dynamicExpressions, children);

    return children.length === 1 ? children[0] : arrayExpression(children);
  }

  /**
   * Flatten JSX fragment containers while preserving arrays produced by
   * ordinary expressions as single children.
   */
  private appendChildren(
    fragment: NodeOfType<"JSXFragment">,
    allocator: FragmentLowererAllocator,
    dynamicExpressions: boolean,
    children: ExpressionNode[],
  ): void {
    for (const child of fragment.children) {
      if (isJSXFragment(child)) {
        this.appendChildren(child, allocator, dynamicExpressions, children);
        continue;
      }

      const expression = this.transformChild(child, allocator, dynamicExpressions);
      if (expression) children.push(expression);
    }
  }

  private transformChild(
    child: Node,
    allocator: FragmentLowererAllocator,
    dynamicExpressions: boolean,
  ): ExpressionNode | null {
    if (isJSXElement(child)) {
      return isComponentElement(child)
        ? this.options.createComponentCall(child, allocator)
        : this.options.createElement(child, allocator);
    }

    if (isJSXText(child)) {
      const text = normalizeJSXText(child.value);
      return text
        ? callExpression(this.options.getRuntimeHelper("$text"), [stringLiteral(text)])
        : null;
    }

    if (isJSXExpressionContainer(child)) {
      const expression = child.expression;
      if (isJSXEmptyExpression(expression) || !isExpression(expression)) return null;

      if (isStringLiteral(expression)) {
        return callExpression(this.options.getRuntimeHelper("$text"), [
          stringLiteral(expression.value),
        ]);
      }

      const transformed = this.options.transformEmbeddedExpression(expression, allocator);
      if (
        dynamicExpressions &&
        !this.options.isForExpression(transformed) &&
        !this.options.isIfExpression(transformed) &&
        !this.options.isNodesExpression(transformed)
      ) {
        return this.options.createDynamicExpression(transformed);
      }

      return transformed;
    }

    // Fragment containers are flattened by appendChildren before reaching this
    // method. Any remaining unsupported child is omitted.
    return null;
  }
}
