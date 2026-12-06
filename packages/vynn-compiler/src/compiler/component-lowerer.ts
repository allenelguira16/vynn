import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";
import {
  arrayExpression,
  assignmentExpression,
  binaryExpression,
  blockStatement,
  booleanLiteral,
  callExpression,
  cloneNode,
  conditionalExpression,
  expressionStatement,
  getJSXAttributeName,
  identifier,
  isComponentElement,
  isExpression,
  isIdentifier,
  isJSXAttribute,
  isJSXElement,
  isJSXEmptyExpression,
  isJSXExpressionContainer,
  isJSXFragment,
  isJSXSpreadAttribute,
  isJSXText,
  isLiteralString,
  isStringLiteral,
  memberExpression,
  normalizeJSXText,
  objectExpression,
  objectMethod,
  propertyKey,
  returnStatement,
  spreadElement,
  stringLiteral,
  unaryExpression,
  variableDeclaration,
  variableDeclarator,
  voidZero,
} from "../ast.ts";

export type ComponentIdentifierAllocator = {
  nextElement(): NodeOfType<"Identifier">;
};

export type ComponentLoweringContext = {
  jsxKeyAttributes: WeakSet<object>;
  createIdentifier(hint: string): NodeOfType<"Identifier">;
  transformExpression(
    expression: ExpressionNode,
    allocator: ComponentIdentifierAllocator,
  ): ExpressionNode;
  transformStatementExpression(
    expression: ExpressionNode,
    allocator: ComponentIdentifierAllocator,
    statements: Node[],
    dynamicExpressions?: boolean,
  ): ExpressionNode;
  createElement(
    node: NodeOfType<"JSXElement">,
    allocator: ComponentIdentifierAllocator,
    statements?: Node[],
  ): ExpressionNode;
  createFragment(
    node: NodeOfType<"JSXFragment"> | NodeOfType<"JSXElement">,
    allocator: ComponentIdentifierAllocator,
    statements: Node[],
    dynamicExpressions?: boolean,
  ): ExpressionNode;
  createComponentCall(
    node: NodeOfType<"JSXElement">,
    allocator: ComponentIdentifierAllocator,
  ): ExpressionNode;
  isFragmentElement(node: Node): boolean;
  isForExpression(node: Node): boolean;
  isIfExpression(node: Node): boolean;
  isNodesExpression(node: Node): boolean;
  createDynamicExpression(expression: ExpressionNode): ExpressionNode;
};

/**
 * Lowers component JSX into a component invocation with lazy prop and children
 * accessors. Host-element and expression lowering remain owned by their
 * respective passes and are injected through this narrow context.
 */
export class ComponentLowerer {
  constructor(private readonly context: ComponentLoweringContext) {}

  createCall(
    node: NodeOfType<"JSXElement">,
    allocator: ComponentIdentifierAllocator,
  ): ExpressionNode {
    const componentExpression = this.createComponentExpression(node.openingElement.name);
    const props = this.createProps(node, allocator);
    return callExpression(componentExpression, props ? [props] : []);
  }

  private createComponentExpression(name: Node): ExpressionNode {
    if (isIdentifier(name)) return identifier(name.name);
    if (isJSXIdentifierNode(name)) return identifier(name.name);
    if (isJSXMemberExpressionNode(name)) {
      return memberExpression(
        this.createComponentExpression(name.object),
        identifier(name.property.name),
      );
    }
    throw new Error("[Vynn compiler] Unsupported component tag expression.");
  }

  private createProps(
    node: NodeOfType<"JSXElement">,
    allocator: ComponentIdentifierAllocator,
  ): Node | null {
    const properties: Node[] = [];
    for (const attribute of node.openingElement.attributes) {
      if (isJSXSpreadAttribute(attribute)) {
        properties.push(
          spreadElement(this.context.transformExpression(attribute.argument, allocator)),
        );
        continue;
      }
      if (!isJSXAttribute(attribute)) continue;
      if (this.context.jsxKeyAttributes.has(attribute)) continue;
      const name = getJSXAttributeName(attribute.name);

      if (name === "ref") {
        const value = attribute.value;
        if (
          !isJSXExpressionContainer(value) ||
          isJSXEmptyExpression(value.expression) ||
          !isExpression(value.expression)
        )
          continue;
        properties.push(this.createRef(value.expression));
        continue;
      }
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
              this.createGetterBody(expression, allocator),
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

    const children = this.createChildrenGetterBody(node, allocator);
    if (children) properties.push(objectMethod("get", identifier("children"), [], children));
    return objectExpression(properties);
  }

  private createRef(expression: Node): Node {
    const refParameter = identifier("r$");
    const statements: Node[] = [];
    if (isIdentifier(expression)) {
      const refIdentifier = this.context.createIdentifier("ref");
      statements.push(
        variableDeclaration("const", [variableDeclarator(refIdentifier, cloneNode(expression))]),
      );
      statements.push(
        expressionStatement(
          conditionalExpression(
            binaryExpression(
              "===",
              unaryExpression("typeof", cloneNode(refIdentifier)),
              stringLiteral("function"),
            ),
            callExpression(cloneNode(refIdentifier), [cloneNode(refParameter)]),
            assignmentExpression("=", cloneNode(expression), cloneNode(refParameter)),
          ),
        ),
      );
      return objectMethod("method", identifier("ref"), [refParameter], blockStatement(statements));
    }
    const refIdentifier = this.context.createIdentifier("ref");
    statements.push(variableDeclaration("const", [variableDeclarator(refIdentifier, expression)]));
    statements.push(
      expressionStatement(
        conditionalExpression(
          binaryExpression(
            "===",
            unaryExpression("typeof", cloneNode(refIdentifier)),
            stringLiteral("function"),
          ),
          callExpression(cloneNode(refIdentifier), [cloneNode(refParameter)]),
          voidZero(),
        ),
      ),
    );
    return objectMethod("method", identifier("ref"), [refParameter], blockStatement(statements));
  }

  createGetterBody(
    expression: ExpressionNode,
    allocator: ComponentIdentifierAllocator,
  ): Node {
    const statements: Node[] = [];
    const isFragment =
      isJSXFragment(expression) ||
      (isJSXElement(expression) && this.context.isFragmentElement(expression));
    const transformed = this.context.transformStatementExpression(
      expression,
      allocator,
      statements,
      isFragment,
    );
    statements.push(returnStatement(transformed));
    return blockStatement(statements);
  }

  private createChildrenGetterBody(
    node: NodeOfType<"JSXElement">,
    allocator: ComponentIdentifierAllocator,
  ): Node | null {
    const children: ExpressionNode[] = [];
    const statements: Node[] = [];

    const hasLaterHostElement: boolean[] = new Array(node.children.length).fill(false);
    let hasHostElement = false;
    for (let index = node.children.length - 1; index >= 0; index--) {
      hasLaterHostElement[index] = hasHostElement;
      const sibling = node.children[index];
      if (
        isJSXElement(sibling) &&
        (!isComponentElement(sibling) || this.context.isFragmentElement(sibling))
      ) {
        hasHostElement = true;
      }
    }

    // Materialize earlier siblings before emitting setup for later host nodes,
    // preserving the source order of child evaluation.
    const captureChild = (expression: ExpressionNode): ExpressionNode => {
      const child = this.context.createIdentifier("child");
      statements.push(
        variableDeclaration("const", [variableDeclarator(child, expression)]),
      );
      return child;
    };

    for (let index = 0; index < node.children.length; index++) {
      const child = node.children[index];
      if (isJSXText(child)) {
        const text = normalizeJSXText(child.value);
        if (text) {
          const expression = stringLiteral(text);
          children.push(hasLaterHostElement[index] ? captureChild(expression) : expression);
        }
        continue;
      }

      if (isJSXExpressionContainer(child)) {
        const expression = child.expression;
        if (isJSXEmptyExpression(expression) || !isExpression(expression)) continue;

        const transformed = isStringLiteral(expression)
          ? stringLiteral(expression.value)
          : this.context.transformExpression(expression, allocator);
        const value =
          isStringLiteral(expression) ||
          this.context.isForExpression(transformed) ||
          this.context.isIfExpression(transformed) ||
          this.context.isNodesExpression(transformed)
            ? transformed
            : this.context.createDynamicExpression(transformed);
        children.push(hasLaterHostElement[index] ? captureChild(value) : value);
        continue;
      }

      if (isJSXElement(child)) {
        if (isComponentElement(child) && !this.context.isFragmentElement(child)) {
          const component = this.context.createComponentCall(child, allocator);
          children.push(hasLaterHostElement[index] ? captureChild(component) : component);
          continue;
        }

        const statementCount = statements.length;
        const element = this.context.createElement(child, allocator, statements);
        children.push(
          hasLaterHostElement[index] && statements.length === statementCount
            ? captureChild(element)
            : element,
        );
        continue;
      }

      if (isJSXFragment(child)) {
        const fragment = this.context.createFragment(child, allocator, statements, true);
        children.push(hasLaterHostElement[index] ? captureChild(fragment) : fragment);
      }
    }

    if (children.length === 0) return null;
    const result = children.length === 1 ? children[0] : arrayExpression(children);
    statements.push(returnStatement(result));
    return blockStatement(statements);
  }
}

// Keep the structural checks local to this pass. The AST's JSX tag nodes are
// not ordinary Identifier nodes, even though both carry a name field.
function isJSXIdentifierNode(node: Node): node is NodeOfType<"JSXIdentifier"> {
  return node.type === "JSXIdentifier";
}

function isJSXMemberExpressionNode(
  node: Node,
): node is NodeOfType<"JSXMemberExpression"> {
  return node.type === "JSXMemberExpression";
}
