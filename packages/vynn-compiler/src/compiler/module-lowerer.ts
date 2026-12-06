import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";
import {
  getNodeProperty,
  getVisitorKeys,
  identifier,
  inheritSourceLocation,
  isComponentFunctionDeclaration,
  isArrowFunctionExpression,
  isBlockStatement,
  isComponentName,
  isExpression,
  isExpressionStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isNode,
  isNodeArray,
  isType,
  isVariableDeclaration,
  setNodeProperty,
} from "../ast.ts";

export type ModuleLowererAllocator = { nextElement(): NodeOfType<"Identifier"> };

export type ModuleLowererOptions = {
  createIdentifierAllocator(): ModuleLowererAllocator;
  transformExpression(expression: ExpressionNode, allocator: ModuleLowererAllocator): ExpressionNode;
  transformStatement(statement: Node, allocator: ModuleLowererAllocator): Node;
  transformBlockStatement(block: NodeOfType<"BlockStatement">, allocator: ModuleLowererAllocator): NodeOfType<"BlockStatement">;
  assertJSXInitializerIsLazy(declaration: Node): void;
  transformComponentDeclaration(node: NodeOfType<"FunctionDeclaration">): Node;
  createComponentFunction(
    name: Node | null,
    params: Node[],
    body: Node,
    generator: boolean,
    async: boolean,
    source: Node,
  ): Node;
  transformComponentVariable(declaration: Node): boolean;
  isComponentFunctionDeclaration(declaration: Node): boolean;
  isComponentName(name: string): boolean;
  specializedForCallbacks: WeakSet<object>;
  keyedForCallbacks: WeakSet<object>;
  withForCallback<T>(parameters: Node[], callback: () => T, keyed?: boolean): T;
  transformForCallbackItemParameter(
    parameters: Node[],
    body: NodeOfType<"BlockStatement">,
  ): NodeOfType<"BlockStatement">;
  collectBindingNames(node: Node | null | undefined, names?: Set<string>): Set<string>;
};

/**
 * Handles module-scope traversal and declaration lowering. Eager module-level
 * JSX restrictions remain enforced here because no component Owner exists yet.
 */
export class ModuleLowerer {
  constructor(private readonly options: ModuleLowererOptions) {}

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
        this.options.assertJSXInitializerIsLazy(declaration);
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
        this.options.transformExpression(statement.expression, this.options.createIdentifierAllocator()),
      );
      return statement;
    }

    return this.options.transformStatement(statement, this.options.createIdentifierAllocator());
  }

  /**
   * Babel's visitors also reached declarators nested under export wrappers,
   * ordinary functions, conditionals and blocks. Walk those structures while
   * only transforming component declarations and variable initializers here;
   * component bodies and arbitrary expressions have their own lowering path.
   */
  private visitNestedDeclarations(node: Node): Node {
    if (!isNode(node)) return node;

    // Component declarations are transformed into $cmpnt(...) wrappers.
    if (isFunctionDeclaration(node)) {
      if (node.id && isComponentName(node.id.name)) {
        const transformed = this.options.transformComponentDeclaration(node);

        if (transformed !== node) {
          return transformed;
        }
      }

      // Ordinary functions still need their JSX expressions transformed.
      // This handles functions such as:
      //
      // export function render(url) {
      //   return renderToServer(() => {
      //     return <App url={url} />;
      //   }, "stream");
      // }
      //
      // transformBlockStatement lowers return expressions, callbacks,
      // variable initializers, and nested JSX expressions.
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
                this.options.transformBlockStatement(
                  this.options.keyedForCallbacks.has(node)
                    ? this.options.transformForCallbackItemParameter(node.params ?? [], body)
                    : body,
                  allocator,
                ),
              this.options.keyedForCallbacks.has(node),
            )
          : this.options.transformBlockStatement(body, allocator),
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
          this.options.assertJSXInitializerIsLazy(declaration);
          setNodeProperty(
            declaration,
            "init",
            this.options.transformExpression(declaration.init, this.options.createIdentifierAllocator()),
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


}
