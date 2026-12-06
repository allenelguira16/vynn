import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";
import {
  arrayExpression,
  callExpression,
  getJSXAttributeName,
  isComponentElement,
  isExpression,
  isJSXAttribute,
  isJSXElement,
  isJSXEmptyExpression,
  isJSXExpressionContainer,
  isJSXFragment,
  isJSXText,
  isStringLiteral,
  normalizeJSXText,
  stringLiteral,
} from "../ast.ts";

export type FragmentIdentifierAllocator = {
  nextElement(): NodeOfType<"Identifier">;
};

export type FragmentLowererOptions = {
  isFragmentElement(node: Node): boolean;
  createTemplateExpression(
    node: NodeOfType<"JSXElement"> | NodeOfType<"JSXFragment">,
    allocator: FragmentIdentifierAllocator,
    outerStatements?: Node[],
  ): ExpressionNode | null;
  transformExpression(
    expression: ExpressionNode,
    allocator: FragmentIdentifierAllocator,
  ): ExpressionNode;
  createComponentCall(
    node: NodeOfType<"JSXElement">,
    allocator: FragmentIdentifierAllocator,
  ): ExpressionNode;
  createElement(
    node: NodeOfType<"JSXElement">,
    allocator: FragmentIdentifierAllocator,
  ): ExpressionNode;
  getTextHelper(): NodeOfType<"Identifier">;
  isForExpression(expression: Node): boolean;
  isIfExpression(expression: Node): boolean;
  isNodesExpression(expression: Node): boolean;
  createDynamicExpression(expression: ExpressionNode): ExpressionNode;
  throwLocatedError(node: Node | null | undefined, message: string): never;
};

/**
 * Lowers JSX fragments in statement and expression contexts. Fragment marker
 * validation, child flattening, text nodes, and dynamic-child wrapping live here.
 */
export class FragmentLowerer {
  constructor(private readonly options: FragmentLowererOptions) {}

  createFragmentInStatements(
    fragment: NodeOfType<"JSXFragment"> | NodeOfType<"JSXElement">,
    allocator: FragmentIdentifierAllocator,
    statements: Node[],
    dynamicExpressions = false,
  ): ExpressionNode {
    this.validateFragmentAttributes(fragment);
    const template = this.options.createTemplateExpression(fragment, allocator, statements);
    if (template) return template;

    const children = this.collectFragmentChildrenInStatements(
      fragment,
      allocator,
      statements,
      dynamicExpressions,
    );
    return children.length === 1 ? children[0] : arrayExpression(children);
  }

  createNestedFragment(
    fragment: NodeOfType<"JSXFragment"> | NodeOfType<"JSXElement">,
    allocator: FragmentIdentifierAllocator,
    dynamicExpressions = false,
  ): ExpressionNode {
    this.validateFragmentAttributes(fragment);
    const template = this.options.createTemplateExpression(fragment, allocator);
    if (template) return template;

    const children = this.collectFragmentChildrenForExpression(
      fragment,
      allocator,
      dynamicExpressions,
    );
    return children.length === 1 ? children[0] : arrayExpression(children);
  }

  private validateFragmentAttributes(
    fragment: NodeOfType<"JSXFragment"> | NodeOfType<"JSXElement">,
  ): void {
    if (!isJSXElement(fragment) || !this.options.isFragmentElement(fragment)) return;

    for (const attribute of fragment.openingElement.attributes) {
      if (
        !isJSXAttribute(attribute) ||
        getJSXAttributeName(attribute.name) !== "key"
      ) {
        this.options.throwLocatedError(
          attribute,
          "The Vynn Fragment marker only accepts a key attribute.",
        );
      }
    }
  }

  private collectFragmentChildrenInStatements(
    fragment: NodeOfType<"JSXFragment"> | NodeOfType<"JSXElement">,
    allocator: FragmentIdentifierAllocator,
    statements: Node[],
    dynamicExpressions: boolean,
  ): ExpressionNode[] {
    const children: ExpressionNode[] = [];
    for (const child of fragment.children) {
      if (isJSXFragment(child)) {
        children.push(
          ...this.collectFragmentChildrenInStatements(
            child,
            allocator,
            statements,
            dynamicExpressions,
          ),
        );
        continue;
      }

      const expression = this.transformFragmentChildInStatements(
        child,
        allocator,
        statements,
        dynamicExpressions,
      );
      if (expression) children.push(expression);
    }
    return children;
  }

  private transformFragmentChildInStatements(
    child: Node,
    allocator: FragmentIdentifierAllocator,
    statements: Node[],
    dynamicExpressions = false,
  ): ExpressionNode | null {
    if (isJSXElement(child)) {
      if (this.options.isFragmentElement(child)) {
        return this.createFragmentInStatements(child, allocator, statements, dynamicExpressions);
      }
      if (isComponentElement(child)) return this.options.createComponentCall(child, allocator);
      return this.options.createElement(child, allocator);
    }
    if (isJSXText(child)) {
      const text = normalizeJSXText(child.value);
      return text
        ? callExpression(this.options.getTextHelper(), [stringLiteral(text)])
        : null;
    }
    if (isJSXExpressionContainer(child)) {
      const expression = child.expression;
      if (isJSXEmptyExpression(expression)) return null;
      if (isExpression(expression)) {
        if (isStringLiteral(expression)) {
          return callExpression(this.options.getTextHelper(), [
            stringLiteral(expression.value),
          ]);
        }
        const transformed = this.options.transformExpression(expression, allocator);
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
      return null;
    }
    if (isJSXFragment(child)) {
      return this.createFragmentInStatements(child, allocator, statements, dynamicExpressions);
    }
    return null;
  }

  private collectFragmentChildrenForExpression(
    fragment: NodeOfType<"JSXFragment"> | NodeOfType<"JSXElement">,
    allocator: FragmentIdentifierAllocator,
    dynamicExpressions: boolean,
  ): ExpressionNode[] {
    const children: ExpressionNode[] = [];
    for (const child of fragment.children) {
      if (isJSXFragment(child)) {
        children.push(
          ...this.collectFragmentChildrenForExpression(child, allocator, dynamicExpressions),
        );
        continue;
      }

      const expression = this.transformFragmentChildForExpression(
        child,
        allocator,
        dynamicExpressions,
      );
      if (expression) children.push(expression);
    }
    return children;
  }

  private transformFragmentChildForExpression(
    child: Node,
    allocator: FragmentIdentifierAllocator,
    dynamicExpressions = false,
  ): ExpressionNode | null {
    if (isJSXElement(child)) {
      if (this.options.isFragmentElement(child)) {
        return this.createNestedFragment(child, allocator, dynamicExpressions);
      }
      return isComponentElement(child)
        ? this.options.createComponentCall(child, allocator)
        : this.options.createElement(child, allocator);
    }
    if (isJSXText(child)) {
      const text = normalizeJSXText(child.value);
      return text
        ? callExpression(this.options.getTextHelper(), [stringLiteral(text)])
        : null;
    }
    if (isJSXExpressionContainer(child)) {
      const expression = child.expression;
      if (isJSXEmptyExpression(expression)) return null;
      if (isExpression(expression)) {
        if (isStringLiteral(expression)) {
          return callExpression(this.options.getTextHelper(), [
            stringLiteral(expression.value),
          ]);
        }
        const transformed = this.options.transformExpression(expression, allocator);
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
      return null;
    }
    if (isJSXFragment(child)) {
      return this.createNestedFragment(child, allocator, dynamicExpressions);
    }
    return null;
  }
}
