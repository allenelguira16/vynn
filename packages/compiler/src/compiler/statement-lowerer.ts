import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";
import {
  arrowFunctionExpression,
  blockStatement,
  callExpression,
  getNodeProperty,
  getVisitorKeys,
  inheritSourceLocation,
  isBlockStatement,
  isComponentName,
  isExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isFunctionLike,
  isIdentifier,
  isIfStatement,
  isJSXElement,
  isJSXFragment,
  isNode,
  isNodeArray,
  isObjectMethod,
  isReturnStatement,
  isType,
  isVariableDeclaration,
  returnStatement,
  setNodeProperty,
} from "../ast.ts";

export type StatementLowererAllocator = {
  nextElement(): NodeOfType<"Identifier">;
};
export type StatementRuntimeHelperName = "$scope";
export type StatementLowererOptions = {
  filename: string;
  createIdentifierAllocator(): StatementLowererAllocator;
  getRuntimeHelper(name: StatementRuntimeHelperName): NodeOfType<"Identifier">;
  transformExpression(expression: ExpressionNode, allocator: StatementLowererAllocator): ExpressionNode;
  transformStatementContextExpression(expression: ExpressionNode, allocator: StatementLowererAllocator, statements: Node[], dynamicExpressions?: boolean): ExpressionNode;
  transformComponentVariable(declaration: Node): boolean;
  transformComponentDeclaration(node: NodeOfType<"FunctionDeclaration">): Node;
  specializedForCallbacks: WeakSet<object>;
  withForCallback<T>(parameters: Node[], callback: () => T): T;
  transformForCallbackItemParameter(parameters: Node[], body: NodeOfType<"BlockStatement">): NodeOfType<"BlockStatement">;
  isTypeOnlyPropRewriteKey(key: string): boolean;
  throwLocatedError(node: Node | null | undefined, message: string): never;
};
export class StatementLowerer {
  constructor(private readonly options: StatementLowererOptions) {}

  transformBlockStatement(
    block: NodeOfType<"BlockStatement">,
    allocator: StatementLowererAllocator,
  ): NodeOfType<"BlockStatement"> {
    const statements: Node[] = [];

    for (const statement of block.body) {
      if (isReturnStatement(statement)) {
        const lowered = this.transformJSXReturnStatement(statement, allocator);
        if (lowered) {
          // A return is already inside a statement list, so its setup can live
          // beside it instead of introducing another lexical block.
          statements.push(...lowered);
          continue;
        }
      }

      statements.push(this.transformStatement(statement, allocator));
    }

    setNodeProperty(block, "body", statements);
    return block;
  }

  /**
   * Lower a JSX return into its required setup statements and final return.
   * The caller decides whether those statements can be inserted directly or
   * need a block to occupy a single-statement position.
   */
  private transformJSXReturnStatement(
    statement: NodeOfType<"ReturnStatement">,
    allocator: StatementLowererAllocator,
  ): Node[] | null {
    const argument = statement.argument;
    if (!argument || (!isJSXElement(argument) && !isJSXFragment(argument))) {
      return null;
    }

    const setup: Node[] = [];
    const returned = this.options.transformStatementContextExpression(
      argument,
      allocator,
      setup,
      isJSXFragment(argument),
    );
    setup.push(inheritSourceLocation(returnStatement(returned), statement));
    return setup;
  }

  transformStatement(statement: Node, allocator: StatementLowererAllocator): Node {
    if (isReturnStatement(statement)) {
      const lowered = this.transformJSXReturnStatement(statement, allocator);
      if (lowered) {
        // Keep a normal return as a normal return. Only introduce a block when
        // setup statements must occupy a single-statement position.
        return lowered.length === 1
          ? lowered[0]
          : inheritSourceLocation(blockStatement(lowered), statement);
      }

      if (statement.argument && isExpression(statement.argument)) {
        setNodeProperty(
          statement,
          "argument",
          this.options.transformExpression(statement.argument, allocator),
        );
      }
      return statement;
    }

    if (isVariableDeclaration(statement)) {
      for (const declaration of statement.declarations) {
        if (this.options.transformComponentVariable(declaration)) continue;
        if (!declaration.init || !isExpression(declaration.init)) continue;
        const initializer = declaration.init;
        const needsHydrationScope = this.containsEagerJSX(initializer);
        let transformed: ExpressionNode;

        if (needsHydrationScope) {
          // Give eager JSX its own setup-statement context so template creation
          // can happen directly inside the scope callback instead of requiring
          // a nested IIFE just to return the rendered root.
          const setup: Node[] = [];
          const value = this.options.transformStatementContextExpression(
            initializer,
            allocator,
            setup,
            isJSXFragment(initializer),
          );

          setup.push(inheritSourceLocation(returnStatement(value), initializer));
          transformed = inheritSourceLocation(
            callExpression(this.options.getRuntimeHelper("$scope"), [
              arrowFunctionExpression([], blockStatement(setup)),
            ]),
            initializer,
          );
        } else {
          transformed = this.options.transformExpression(initializer, allocator);
        }

        setNodeProperty(declaration, "init", transformed);
      }
      return statement;
    }

    if (isExpressionStatement(statement)) {
      setNodeProperty(
        statement,
        "expression",
        this.options.transformExpression(statement.expression, allocator),
      );
      return statement;
    }

    if (isBlockStatement(statement)) return this.transformBlockStatement(statement, allocator);

    if (isIfStatement(statement)) {
      setNodeProperty(
        statement,
        "test",
        this.options.transformExpression(statement.test, allocator),
      );
      setNodeProperty(
        statement,
        "consequent",
        this.transformStatement(statement.consequent, allocator),
      );
      if (statement.alternate) {
        setNodeProperty(
          statement,
          "alternate",
          this.transformStatement(statement.alternate, allocator),
        );
      }
      return statement;
    }

    if (isFunctionDeclaration(statement)) {
      if (statement.id && isComponentName(statement.id.name)) {
        return this.options.transformComponentDeclaration(statement);
      }

      const nestedAllocator = this.options.createIdentifierAllocator();
      const body = statement.body;
      if (!isBlockStatement(body)) {
        throw new Error("[Vynn compiler] Expected a function declaration body to be a block statement.");
      }

      setNodeProperty(
        statement,
        "body",
        this.options.specializedForCallbacks.has(statement)
          ? this.options.withForCallback(
              statement.params ?? [],
              () =>
                this.transformBlockStatement(
                  this.options.transformForCallbackItemParameter(
                    statement.params ?? [],
                    body,
                  ),
                  nestedAllocator,
                ),
            )
          : this.transformBlockStatement(body, nestedAllocator),
      );
      return statement;
    }

    if (isExpression(statement)) {
      return this.options.transformExpression(statement, allocator);
    }

    // Generic visitor traversal handles switch, try/catch, loops, and future
    // ESTree statement forms while ensuring every nested return is transformed.
    for (const key of getVisitorKeys(statement)) {
      if (this.options.isTypeOnlyPropRewriteKey(key)) continue;

      const value = getNodeProperty(statement, key);
      if (isNodeArray(value)) {
        setNodeProperty(
          statement,
          key,
          value.map((child) => (isNode(child) ? this.transformStatement(child, allocator) : child)),
        );
      } else if (isNode(value)) {
        setNodeProperty(statement, key, this.transformStatement(value, allocator));
      }
    }

    return statement;
  }

  private containsEagerJSX(node: Node | null | undefined): boolean {
    if (!node) return false;
    if (isJSXElement(node) || isJSXFragment(node)) return true;
    if (
      isFunctionLike(node) ||
      isObjectMethod(node) ||
      isType(node, "ObjectMethod") ||
      isType(node, "MethodDefinition")
    )
      return false;
    for (const key of getVisitorKeys(node)) {
      const value = getNodeProperty(node, key);
      if (isNodeArray(value)) {
        for (const child of value) if (isNode(child) && this.containsEagerJSX(child)) return true;
      } else if (isNode(value) && this.containsEagerJSX(value)) {
        return true;
      }
    }
    return false;
  }

  assertJSXInitializerIsLazy(declaration: Node): void {
    const initializer = getNodeProperty(declaration, "init");
    if (!isNode(initializer) || !this.containsEagerJSX(initializer)) return;
    const id = getNodeProperty(declaration, "id");
    const variableName = isIdentifier(id) ? `"${id.name}"` : "this variable";
    const message =
      `Module-level JSX initializer for ${variableName} must be wrapped in a function ` +
      "because it has no component Owner for hydration identity allocation.";
    this.options.throwLocatedError(declaration, message);
  }


}
