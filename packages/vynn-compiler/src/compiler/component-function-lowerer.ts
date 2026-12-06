import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";
import {
  blockStatement,
  callExpression,
  cloneNode,
  functionExpression,
  identifier,
  inheritSourceLocation,
  isBlockStatement,
  isComponentFunctionDeclaration,
  isExpression,
  isJSXFragment,
  setNodeProperty,
  variableDeclaration,
  variableDeclarator,
  returnStatement,
} from "../ast.ts";

export type ComponentFunctionIdentifierAllocator = {
  nextElement(): NodeOfType<"Identifier">;
};

export type ComponentFunctionLowererOptions = {
  filename: string;
  createIdentifierAllocator(): ComponentFunctionIdentifierAllocator;
  transformComponentPropsParameter(params: Node[], body: Node): Node;
  transformBlockStatement(
    block: NodeOfType<"BlockStatement">,
    allocator: ComponentFunctionIdentifierAllocator,
  ): NodeOfType<"BlockStatement">;
  transformStatementContextExpression(
    expression: ExpressionNode,
    allocator: ComponentFunctionIdentifierAllocator,
    statements: Node[],
    dynamicExpressions?: boolean,
  ): ExpressionNode;
  getComponentHelper(): NodeOfType<"Identifier">;
  throwLocatedError(node: Node | null | undefined, message: string): never;
};

/**
 * Builds Vynn component functions and their runtime wrappers.
 *
 * The pass owns component-body normalization and declaration wrapping while
 * delegating props semantics and statement/template lowering to their passes.
 */
export class ComponentFunctionLowerer {
  constructor(private readonly options: ComponentFunctionLowererOptions) {}

  createComponentFunction(
    name: Node | null,
    params: Node[],
    body: Node,
    generator: boolean,
    async: boolean,
    source: Node,
  ): Node {
    const allocator = this.options.createIdentifierAllocator();
    const transformedBody = this.options.transformComponentPropsParameter(params, body);
    let functionBody: Node;

    if (isBlockStatement(transformedBody)) {
      functionBody = this.options.transformBlockStatement(transformedBody, allocator);
    } else {
      if (!isExpression(transformedBody)) {
        this.options.throwLocatedError(
          source,
          "[Vynn] Unsupported component body in " + this.options.filename + ".",
        );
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

    return inheritSourceLocation(
      callExpression(this.options.getComponentHelper(), [component]),
      source,
    );
  }

  transformComponentDeclaration(node: NodeOfType<"FunctionDeclaration">): Node {
    const id = node.id;
    if (!id) return node;

    const wrapped = this.createComponentFunction(
      cloneNode(id),
      node.params,
      node.body,
      !!node.generator,
      !!node.async,
      node,
    );

    return inheritSourceLocation(
      variableDeclaration("const", [variableDeclarator(cloneNode(id), wrapped)]),
      node,
    );
  }

  transformComponentVariable(declaration: Node): boolean {
    if (!isComponentFunctionDeclaration(declaration)) return false;

    const component = declaration.init;
    const wrapped = this.createComponentFunction(
      identifier(declaration.id.name),
      component.params,
      component.body,
      !!component.generator,
      !!component.async,
      component,
    );

    setNodeProperty(declaration, "init", wrapped);
    return true;
  }
}
