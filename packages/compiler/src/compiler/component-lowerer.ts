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
  functionExpression,
  getJSXAttributeName,
  identifier,
  inheritSourceLocation,
  isComponentFunctionDeclaration,
  isFunctionExpression,
  isBlockStatement,
  isExpression,
  isIdentifier,
  isJSXAttribute,
  isJSXEmptyExpression,
  isJSXExpressionContainer,
  isJSXFragment,
  isJSXIdentifier,
  isJSXMemberExpression,
  isJSXSpreadAttribute,
  isLiteralString,
  isStringLiteral,
  memberExpression,
  objectExpression,
  objectMethod,
  propertyKey,
  returnStatement,
  setNodeProperty,
  spreadElement,
  stringLiteral,
  unaryExpression,
  variableDeclaration,
  variableDeclarator,
  voidZero,
} from "../ast.ts";
import type { ComponentPropsLowerer } from "./component-props-lowerer.ts";
import { createComponentChildrenPlan } from "./component-plan.ts";

export type ComponentLowererAllocator = {
  nextElement(): NodeOfType<"Identifier">;
};
export type ComponentRuntimeHelperName = "$mount";
export type ComponentLowererOptions = {
  filename: string;
  componentPropsLowerer: ComponentPropsLowerer;
  jsxKeyAttributes: WeakSet<object>;
  createIdentifierAllocator(): ComponentLowererAllocator;
  generateUidIdentifier(hint: string): NodeOfType<"Identifier">;
  getRuntimeHelper(name: ComponentRuntimeHelperName): NodeOfType<"Identifier">;
  transformComponentBody(body: NodeOfType<"BlockStatement">, allocator: ComponentLowererAllocator): void;
  transformStatementContextExpression(expression: ExpressionNode, allocator: ComponentLowererAllocator, statements: Node[], dynamicExpressions?: boolean): ExpressionNode;
  transformExpression(expression: ExpressionNode, allocator: ComponentLowererAllocator): ExpressionNode;
  createElement(node: NodeOfType<"JSXElement">, allocator: ComponentLowererAllocator, outerStatements?: Node[]): ExpressionNode;
  transformFragment(fragment: NodeOfType<"JSXFragment">, allocator: ComponentLowererAllocator, dynamicExpressions: boolean): ExpressionNode;
  isForExpression(expression: Node): boolean;
  isIfExpression(expression: Node): boolean;
  isRegionExpression(expression: Node): boolean;
  createDynamicExpression(expression: ExpressionNode): ExpressionNode;
  throwLocatedError(node: Node | null | undefined, message: string): never;
};
export class ComponentLowerer {
  constructor(private readonly options: ComponentLowererOptions) {}

  createComponentFunction(
    name: Node | null,
    params: Node[],
    body: Node,
    generator: boolean,
    async: boolean,
    source: Node,
  ): Node {
    const allocator = this.options.createIdentifierAllocator();
    const transformedBody = this.options.componentPropsLowerer.transformComponentPropsParameter(params, body);
    let functionBody: Node;

    if (isBlockStatement(transformedBody)) {
      this.options.transformComponentBody(transformedBody, allocator);
      functionBody = transformedBody;
    } else {
      if (!isExpression(transformedBody)) {
        throw new Error(`[Vynn] Unsupported component body in ${this.options.filename}.`);
      }

      const statements: Node[] = [];
      const transformedExpression = this.options.transformStatementContextExpression(
        transformedBody,
        allocator,
        statements,
        isJSXFragment(transformedBody),
      );
      statements.push(returnStatement(transformedExpression));
      functionBody = blockStatement(statements);
    }

    const component = functionExpression(
      name ? cloneNode(name) : null,
      params,
      functionBody,
      generator,
      async,
    );

    // Keep component definitions as ordinary functions. Invocation semantics
    // are introduced at JSX call sites by $mount.
    return inheritSourceLocation(component, source);
  }

  transformComponentDeclaration(node: NodeOfType<"FunctionDeclaration">): Node {
    const id = node.id;
    if (!id) return node;

    const transformed = this.createComponentFunction(
      cloneNode(id),
      node.params,
      node.body,
      !!node.generator,
      !!node.async,
      node,
    );

    if (!isFunctionExpression(transformed)) {
      throw new Error("[Vynn compiler] Expected a transformed component function.");
    }

    // Mutate the declaration body in place, preserving declaration hoisting.
    setNodeProperty(node, "params", transformed.params);
    setNodeProperty(node, "body", transformed.body);
    return node;
  }

  transformComponentVariable(declaration: Node): boolean {
    if (!isComponentFunctionDeclaration(declaration)) return false;

    const component = declaration.init;
    const transformed = this.createComponentFunction(
      identifier(declaration.id.name),
      component.params,
      component.body,
      !!component.generator,
      !!component.async,
      component,
    );

    if (!isFunctionExpression(transformed)) {
      throw new Error("[Vynn compiler] Expected a transformed component function.");
    }

    // Preserve the authored function kind and identity. Component lowering
    // only needs the transformed parameters and body; replacing an arrow with
    // a FunctionExpression changes observable semantics for no runtime benefit.
    setNodeProperty(component, "params", transformed.params);
    setNodeProperty(component, "body", transformed.body);
    if (component.type === "ArrowFunctionExpression") {
      setNodeProperty(component, "expression", false);
    }
    return true;
  }


  /**
   * Arrays use iterator-based destructuring, so only object patterns are
   * lowered to property access. Unsupported patterns stay native as a whole.
   */

  createComponentCall(
    node: NodeOfType<"JSXElement">,
    allocator: ComponentLowererAllocator,
  ): ExpressionNode {
    const componentExpression = this.createComponentExpression(node.openingElement.name);
    const props = this.createComponentProps(node, allocator);
    return callExpression(this.options.getRuntimeHelper("$mount"), [componentExpression, ...(props ? [props] : [])]);
  }

  private createComponentExpression(name: Node): ExpressionNode {
    if (isJSXIdentifier(name)) return identifier(name.name);
    if (isJSXMemberExpression(name)) {
      return memberExpression(
        this.createComponentExpression(name.object),
        identifier(name.property.name),
      );
    }
    this.options.throwLocatedError(
      name,
      "Vynn currently only supports simple or member-expression components.",
    );
  }

  private createComponentProps(
    node: NodeOfType<"JSXElement">,
    allocator: ComponentLowererAllocator,
  ): Node | null {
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

      if (name === "ref") {
        const value = attribute.value;
        if (
          !isJSXExpressionContainer(value) ||
          isJSXEmptyExpression(value.expression) ||
          !isExpression(value.expression)
        )
          continue;
        properties.push(this.createComponentRef(value.expression));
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
              this.createComponentGetterBody(expression, allocator, node),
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

    const children = this.createComponentChildrenGetterBody(node, allocator);
    if (children) properties.push(objectMethod("get", identifier("children"), [], children));
    return objectExpression(properties);
  }

  private createComponentRef(expression: Node): Node {
    const refParameter = identifier("r$");
    const statements: Node[] = [];
    if (isIdentifier(expression)) {
      const refIdentifier = this.options.generateUidIdentifier("ref");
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
    const refIdentifier = this.options.generateUidIdentifier("ref");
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

  createComponentGetterBody(
    expression: ExpressionNode,
    allocator: ComponentLowererAllocator,
    _componentNode: Node,
  ): NodeOfType<"BlockStatement"> {
    const statements: Node[] = [];
    const transformed = this.options.transformStatementContextExpression(
      expression,
      allocator,
      statements,
      isJSXFragment(expression),
    );
    statements.push(returnStatement(transformed));
    return blockStatement(statements);
  }

  private createComponentChildrenGetterBody(
    node: NodeOfType<"JSXElement">,
    allocator: ComponentLowererAllocator,
  ): Node | null {
    const plan = createComponentChildrenPlan(node.children);
    const children: ExpressionNode[] = [];
    const statements: Node[] = [];

    // Setup for a later host child is emitted into this getter. Materialize
    // earlier sibling values first so their evaluation order stays unchanged.
    const captureChild = (expression: ExpressionNode): ExpressionNode => {
      const child = this.options.generateUidIdentifier("child");
      statements.push(
        variableDeclaration("const", [variableDeclarator(child, expression)]),
      );
      return child;
    };

    for (const child of plan) {
      if (child.kind === "text") {
        const expression = stringLiteral(child.value);
        children.push(
          child.captureBeforeLaterHost ? captureChild(expression) : expression,
        );
        continue;
      }

      if (child.kind === "expression") {
        const transformed = isStringLiteral(child.expression)
          ? stringLiteral(child.expression.value)
          : this.options.transformExpression(child.expression, allocator);
        const value =
          isStringLiteral(child.expression) ||
          this.options.isForExpression(transformed) ||
          this.options.isIfExpression(transformed) ||
          this.options.isRegionExpression(transformed)
            ? transformed
            : this.options.createDynamicExpression(transformed);
        children.push(
          child.captureBeforeLaterHost ? captureChild(value) : value,
        );
        continue;
      }

      if (child.kind === "component") {
        const component = this.createComponentCall(child.element, allocator);
        children.push(
          child.captureBeforeLaterHost ? captureChild(component) : component,
        );
        continue;
      }

      if (child.kind === "host") {
        const statementCount = statements.length;
        const element = this.options.createElement(child.element, allocator, statements);

        // A static host template has no setup statements, so evaluate its
        // factory call now when a later host element could otherwise overtake it.
        children.push(
          child.captureBeforeLaterHost && statements.length === statementCount
            ? captureChild(element)
            : element,
        );
        continue;
      }

      const fragment = this.options.transformFragment(child.fragment, allocator, true);
      children.push(
        child.captureBeforeLaterHost ? captureChild(fragment) : fragment,
      );
    }

    if (children.length === 0) return null;
    const result = children.length === 1 ? children[0] : arrayExpression(children);
    statements.push(returnStatement(result));
    return blockStatement(statements);
  }


}
