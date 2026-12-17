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

    for (const child of fragment.children) {
      const expression = this.transformChild(child, allocator, dynamicExpressions);
      if (expression) children.push(expression);
    }

    return children.length === 1 ? children[0] : arrayExpression(children);
  }

  private transformChild(
    child: Node,
    allocator: FragmentLowererAllocator,
    dynamicExpressions: boolean,
  ): ExpressionNode | null {
    if (isJSXElement(child)) {
      if (!isComponentElement(child)) {
        return this.options.createElement(child, allocator);
      }

      // A component in a fragment is an independent render unit. Keep its
      // suspension, reactive ranges, and lifecycle callbacks isolated from
      // sibling components in the same fragment.
      return this.options.createDynamicExpression(
        this.options.createComponentCall(child, allocator),
      );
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

    if (isJSXFragment(child)) {
      return this.transform(child, allocator, dynamicExpressions);
    }

    return null;
  }
}
