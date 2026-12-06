import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";
import {
  arrowFunctionExpression,
  blockStatement,
  callExpression,
  getNodeProperty,
  getVisitorKeys,
  identifier,
  inheritSourceLocation,
  isArrowFunctionExpression,
  isBlockStatement,
  isComponentFunctionDeclaration,
  isComponentName,
  isExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isFunctionExpression,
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

export type StatementIdentifierAllocator = {
  nextElement(): NodeOfType<"Identifier">;
};

export type StatementLowererOptions = {
  specializedForCallbacks: WeakSet<object>;
  keyedForCallbacks: WeakSet<object>;
  isTypeOnlyPropRewriteKey(key: string): boolean;
  createIdentifierAllocator(): StatementIdentifierAllocator;
  getScopeHelper(): NodeOfType<"Identifier">;
  transformExpression(
    expression: ExpressionNode,
    allocator: StatementIdentifierAllocator,
  ): ExpressionNode;
  transformStatementContextExpression(
    expression: ExpressionNode,
    allocator: StatementIdentifierAllocator,
    statements: Node[],
    dynamicExpressions?: boolean,
  ): ExpressionNode;
  transformComponentDeclaration(node: NodeOfType<"FunctionDeclaration">): Node;
  transformComponentVariable(declaration: Node): boolean;
  createComponentFunction(
    name: Node | null,
    params: Node[],
    body: Node,
    generator: boolean,
    async: boolean,
    source: Node,
  ): Node;
  transformForCallbackItemParameter(
    parameters: Node[],
    body: NodeOfType<"BlockStatement">,
  ): NodeOfType<"BlockStatement">;
  withForCallback<T>(parameters: Node[], callback: () => T, keyed?: boolean): T;
  throwLocatedError(node: Node | null | undefined, message: string): never;
};

/**
 * Owns statement traversal and component-boundary orchestration. Expression,
 * component, and template semantics are delegated to their focused lowering passes.
 */
export class StatementLowerer {
  constructor(private readonly options: StatementLowererOptions) {}

  transformTopLevelStatement(statement: Node): Node | Node[] {
    // Eager module-level JSX cannot reserve hydration identities because no
    // component Owner exists yet. Apply the same guard to exported variables.
    const moduleVariables = isVariableDeclaration(statement)
      ? statement
      : isType(statement, "ExportNamedDeclaration") &&
          isVariableDeclaration(statement.declaration)
        ? statement.declaration
        : null;

    if (moduleVariables) {
      for (const declaration of moduleVariables.declarations) {
        this.assertJSXInitializerIsLazy(declaration);
      }
    }

    if (isType(statement, "ExportDefaultDeclaration")) {
      const declaration = statement.declaration;

      if (isFunctionDeclaration(declaration)) {
        if (declaration.id && isComponentName(declaration.id.name)) {
          const transformed = this.options.transformComponentDeclaration(declaration);

          if (isVariableDeclaration(transformed) && transformed.declarations.length === 1) {
            // Keep the named component in module scope so a companion export can
            // reference the already-wrapped $cmpnt function.
            return [
              transformed,
              inheritSourceLocation(
                {
                  ...statement,
                  declaration: identifier(declaration.id.name),
                },
                statement,
              ),
            ];
          }
        }

        if (!declaration.id) {
          setNodeProperty(
            statement,
            "declaration",
            this.options.createComponentFunction(
              null,
              declaration.params,
              declaration.body,
              !!declaration.generator,
              !!declaration.async,
              declaration,
            ),
          );
          return statement;
        }

        setNodeProperty(statement, "declaration", this.visitNestedDeclarations(declaration));
        return statement;
      }

      if (isArrowFunctionExpression(declaration) || isFunctionExpression(declaration)) {
        setNodeProperty(
          statement,
          "declaration",
          this.options.createComponentFunction(
            null,
            declaration.params,
            declaration.body,
            !!declaration.generator,
            !!declaration.async,
            declaration,
          ),
        );
        return statement;
      }
    }

    if (isExpressionStatement(statement)) {
      setNodeProperty(
        statement,
        "expression",
        this.options.transformExpression(
          statement.expression,
          this.options.createIdentifierAllocator(),
        ),
      );
      return statement;
    }

    return this.transformStatement(statement, this.options.createIdentifierAllocator());
  }

  /**
   * Resolve component declarations nested in module-level export wrappers,
   * blocks, and other declaration containers without rewriting arbitrary
   * expressions twice. Function bodies use the normal statement traversal.
   */
  visitNestedDeclarations(node: Node): Node {
    if (!isNode(node)) return node;

    if (isFunctionDeclaration(node)) {
      if (node.id && isComponentName(node.id.name)) {
        const transformed = this.options.transformComponentDeclaration(node);
        if (transformed !== node) return transformed;
      }

      const allocator = this.options.createIdentifierAllocator();
      const body = node.body;
      if (!isBlockStatement(body)) {
        throw new Error("[Vynn compiler] Expected a function declaration body to be a block statement.");
      }

      setNodeProperty(
        node,
        "body",
        this.options.specializedForCallbacks.has(node)
          ? this.options.withForCallback(
              node.params ?? [],
              () =>
                this.transformBlockStatement(
                  this.options.keyedForCallbacks.has(node)
                    ? this.options.transformForCallbackItemParameter(node.params ?? [], body)
                    : body,
                  allocator,
                ),
              this.options.keyedForCallbacks.has(node),
            )
          : this.transformBlockStatement(body, allocator),
      );

      return node;
    }

    if (isVariableDeclaration(node)) {
      for (const declaration of node.declarations) {
        if (
          isComponentFunctionDeclaration(declaration) &&
          this.options.transformComponentVariable(declaration)
        ) {
          continue;
        }

        if (declaration.init && isExpression(declaration.init)) {
          // Module-level JSX has no request/component Owner in which to reserve
          // a hydration identity. Keep requiring a lazy initializer there;
          // component and ordinary function locals are transformed later with
          // their runtime Owner available.
          this.assertJSXInitializerIsLazy(declaration);
          setNodeProperty(
            declaration,
            "init",
            this.options.transformExpression(
              declaration.init,
              this.options.createIdentifierAllocator(),
            ),
          );
        }
      }

      return node;
    }

    for (const key of getVisitorKeys(node)) {
      const value = getNodeProperty(node, key);

      if (isNodeArray(value)) {
        setNodeProperty(
          node,
          key,
          value.map((child) => (isNode(child) ? this.visitNestedDeclarations(child) : child)),
        );
      } else if (isNode(value)) {
        setNodeProperty(node, key, this.visitNestedDeclarations(value));
      }
    }

    return node;
  }

  transformBlockStatement(
    block: NodeOfType<"BlockStatement">,
    allocator: StatementIdentifierAllocator,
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
  transformJSXReturnStatement(
    statement: NodeOfType<"ReturnStatement">,
    allocator: StatementIdentifierAllocator,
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

  transformStatement(statement: Node, allocator: StatementIdentifierAllocator): Node {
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
        let transformed = this.options.transformExpression(initializer, allocator);

        // Only eager local initializers need a hydration scope. Scoping every
        // JSX expression also scopes Await children, props, and dynamic
        // branches, which can be evaluated again during async rendering.
        if (needsHydrationScope) {
          transformed = inheritSourceLocation(
            callExpression(this.options.getScopeHelper(), [
              arrowFunctionExpression([], transformed),
            ]),
            initializer,
          );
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
                  this.options.keyedForCallbacks.has(statement)
                    ? this.options.transformForCallbackItemParameter(
                        statement.params ?? [],
                        body,
                      )
                    : body,
                  nestedAllocator,
                ),
              this.options.keyedForCallbacks.has(statement),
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
          value.map((child) =>
            isNode(child) ? this.transformStatement(child, allocator) : child,
          ),
        );
      } else if (isNode(value)) {
        setNodeProperty(statement, key, this.transformStatement(value, allocator));
      }
    }

    return statement;
  }

  containsEagerJSX(node: Node | null | undefined): boolean {
    if (!node) return false;
    if (isJSXElement(node) || isJSXFragment(node)) return true;
    if (
      isFunctionLike(node) ||
      isObjectMethod(node) ||
      isType(node, "ObjectMethod") ||
      isType(node, "MethodDefinition")
    ) {
      return false;
    }

    for (const key of getVisitorKeys(node)) {
      const value = getNodeProperty(node, key);
      if (isNodeArray(value)) {
        for (const child of value) {
          if (isNode(child) && this.containsEagerJSX(child)) return true;
        }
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
