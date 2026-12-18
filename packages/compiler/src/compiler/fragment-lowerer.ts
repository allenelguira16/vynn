import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";
import {
  arrayExpression,
  arrowFunctionExpression,
  booleanLiteral,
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
  getRuntimeHelper(name: "$text" | "$bindContext" | "$if"): NodeOfType<"Identifier">;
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
    dynamicRanges = false,
  ): ExpressionNode {
    const children = this.transformChildren(
      fragment.children,
      allocator,
      dynamicExpressions,
      dynamicRanges,
    );

    return children.length === 1 ? children[0] : arrayExpression(children);
  }

  private transformChildren(
    children: Node[],
    allocator: FragmentLowererAllocator,
    dynamicExpressions: boolean,
    dynamicRanges: boolean,
  ): ExpressionNode[] {
    const expressions: ExpressionNode[] = [];

    for (const child of children) {
      if (isJSXFragment(child)) {
        expressions.push(
          ...this.transformChildren(child.children, allocator, dynamicExpressions, dynamicRanges),
        );
        continue;
      }

      const expression = this.transformChild(child, allocator, dynamicExpressions, dynamicRanges);
      if (expression) expressions.push(expression);
    }

    return expressions;
  }

  private transformChild(
    child: Node,
    allocator: FragmentLowererAllocator,
    dynamicExpressions: boolean,
    dynamicRanges: boolean,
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
        !this.options.isIfExpression(transformed)
      ) {
        return dynamicRanges
          ? callExpression(this.options.getRuntimeHelper("$if"), [
              arrowFunctionExpression([], booleanLiteral(true)),
              arrowFunctionExpression([], transformed),
            ])
          : this.options.createDynamicExpression(transformed);
      }

      return transformed;
    }

    return null;
  }
}
