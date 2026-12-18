import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";
import {
  arrowFunctionExpression,
  binaryExpression,
  blockStatement,
  booleanLiteral,
  callExpression,
  cloneNode,
  conditionalExpression,
  getNodeProperty,
  getVisitorKeys,
  inheritSourceLocation,
  isArrayExpression,
  isArrowFunctionExpression,
  isAssignmentExpression,
  isAwaitExpression,
  isBinaryExpression,
  isBlockStatement,
  isCallExpression,
  isComponentElement,
  isConditionalExpression,
  isExpression,
  isFunctionExpression,
  isJSXElement,
  isJSXFragment,
  isLogicalExpression,
  isMemberExpression,
  isNode,
  isNodeArray,
  isObjectExpression,
  isObjectMethod,
  isObjectProperty,
  isSequenceExpression,
  isSpreadElement,
  isTSAsExpression,
  isTSNonNullExpression,
  isTemplateLiteral,
  isType,
  isUnaryExpression,
  isUpdateExpression,
  returnStatement,
  setNodeProperty,
  stringLiteral,
  unaryExpression,
  variableDeclaration,
  variableDeclarator,
  voidZero,
} from "../ast.ts";

export type ExpressionLowererAllocator = {
  nextElement(): NodeOfType<"Identifier">;
};

export type ExpressionRuntimeHelperName = "$nodes" | "$if" | "$bindContext";

export type ExpressionLowererOptions = {
  generatedForExpressions: WeakSet<object>;
  generatedIfExpressions: WeakSet<object>;
  generatedForIndexReferences: WeakSet<object>;
  generatedForItemReferences: WeakSet<object>;
  specializedForCallbacks: WeakSet<object>;
  keyedForCallbacks: WeakSet<object>;
  getRuntimeHelper(name: ExpressionRuntimeHelperName): NodeOfType<"Identifier">;
  generateUidIdentifier(hint: string): NodeOfType<"Identifier">;
  transformForItemReference(expression: ExpressionNode): ExpressionNode;
  transformForIndexReference(expression: ExpressionNode): ExpressionNode;
  isJSXMapExpression(expression: Node): boolean;
  createMapFor(expression: NodeOfType<"CallExpression">, allocator: ExpressionLowererAllocator): ExpressionNode;
  containsJSX(node: Node | null | undefined): boolean;
  createArrayIdentityFor(array: ExpressionNode): ExpressionNode;
  createComponentCall(node: NodeOfType<"JSXElement">, allocator: ExpressionLowererAllocator): ExpressionNode;
  createElement(node: NodeOfType<"JSXElement">, allocator: ExpressionLowererAllocator): ExpressionNode;
  transformFragment(fragment: NodeOfType<"JSXFragment">, allocator: ExpressionLowererAllocator, dynamicExpressions: boolean): ExpressionNode;
  isForExpression(expression: Node): boolean;
  isIfExpression(expression: Node): boolean;
  isNodesExpression(expression: Node): boolean;
  transformForCallbackItemParameter(parameters: Node[], body: Node): Node;
  transformBlockStatement(block: NodeOfType<"BlockStatement">, allocator: ExpressionLowererAllocator): NodeOfType<"BlockStatement">;
  withForCallback<T>(parameters: Node[], callback: () => T, keyed?: boolean): T;
  withShadowedForIndices<T>(parameters: Node[], callback: () => T): T;
  isTypeOnlyPropRewriteKey(key: string): boolean;
};

/**
 * Transforms expression AST nodes containing JSX and Vynn render constructs.
 * Keyed-list binding scopes and statement lowering are injected from the
 * compiler state, while recursive expression traversal stays within this pass.
 */
export class ExpressionLowerer {
  constructor(private readonly options: ExpressionLowererOptions) {}

  createDynamicExpression(expression: ExpressionNode): ExpressionNode {
    // Fragment accessors may be evaluated later by an ancestor child slot.
    // Capture their lexical Provider lookup scope without changing the active
    // lifecycle Owner used by the slot's render generation.
    return callExpression(this.options.getRuntimeHelper("$bindContext"), [
      arrowFunctionExpression([], expression),
    ]);
  }

  createDynamicRangeExpression(expression: ExpressionNode): ExpressionNode {
    return callExpression(this.options.getRuntimeHelper("$nodes"), [
      arrowFunctionExpression([], expression),
    ]);
  }

  private createRenderableDynamicExpression(expression: ExpressionNode): ExpressionNode {
    const value = this.options.generateUidIdentifier("logicalValue");
    const body = blockStatement([
      variableDeclaration("const", [variableDeclarator(value, expression)]),
      returnStatement(
        conditionalExpression(
          binaryExpression(
            "===",
            unaryExpression("typeof", cloneNode(value)),
            stringLiteral("boolean"),
          ),
          voidZero(),
          cloneNode(value),
        ),
      ),
    ]);

    return arrowFunctionExpression([], body);
  }

  /**
   * Creates a compiler-managed conditional boundary.
   *
   * Branches stay lazy. The selected branch owns its own render effect and
   * generation Owner, so scalar values update without a generic $nodes range.
   * Existing structural helpers retain their own lifecycle.
   */
  private createIfExpression(
    test: ExpressionNode,
    consequent: ExpressionNode,
    alternate: ExpressionNode | null = null,
    consequentSource: ExpressionNode = consequent,
    alternateSource: ExpressionNode = alternate ?? voidZero(),
  ): ExpressionNode {
    const createBranch = (expression: ExpressionNode, source: ExpressionNode): ExpressionNode => {
      if (
        this.options.isForExpression(expression) ||
        this.options.isIfExpression(expression) ||
        this.options.isNodesExpression(expression) ||
        this.options.containsJSX(source)
      ) {
        // JSX, lists, conditionals and existing dynamic ranges already
        // produce renderable nodes; another $nodes wrapper is redundant.
        return expression;
      }

      if (isType(source, "Literal")) {
        if (typeof source.value === "string" || typeof source.value === "number") {
          // Static primitives should be text nodes, not reactive ranges.
          return stringLiteral(String(source.value));
        }

        if (typeof source.value === "boolean") {
          // Both booleans render no JSX content. Normalize true to false so
          // resolveNode never receives the unsupported JSX.Element value true.
          return booleanLiteral(false);
        }

        if (source.value === null) {
          // A static null branch cannot change reactively.
          return expression;
        }
      }

      // Unknown scalar expressions may depend on reactive state. Pass
      // them as accessors; $if owns the selected branch's render effect.
      return this.createDynamicExpression(expression);
    };

    const args = [
      arrowFunctionExpression([], test),
      arrowFunctionExpression([], createBranch(consequent, consequentSource)),
    ];

    // $if defaults the alternate to undefined. Omit the callback entirely
    // when this logical expression's false branch renders nothing.
    if (alternate !== null) {
      args.push(arrowFunctionExpression([], createBranch(alternate, alternateSource)));
    }

    const result = callExpression(this.options.getRuntimeHelper("$if"), args);

    this.options.generatedIfExpressions.add(result);
    return result;
  }

  transform(
    expression: ExpressionNode,
    allocator: ExpressionLowererAllocator,
  ): ExpressionNode {
    if (isCallExpression(expression) && this.options.generatedForExpressions.has(expression))
      return expression;
    if (isCallExpression(expression) && this.options.generatedIfExpressions.has(expression))
      return expression;
    if (isMemberExpression(expression) && this.options.generatedForIndexReferences.has(expression))
      return expression;
    if (isMemberExpression(expression) && this.options.generatedForItemReferences.has(expression))
      return expression;

    const transformedForItem = this.options.transformForItemReference(expression);
    if (transformedForItem !== expression) return transformedForItem;

    const transformedForIndex = this.options.transformForIndexReference(expression);
    if (transformedForIndex !== expression) return transformedForIndex;

    if (isCallExpression(expression) && this.options.isJSXMapExpression(expression)) {
      return inheritSourceLocation(this.options.createMapFor(expression, allocator), expression);
    }

    if (isArrayExpression(expression) && this.options.containsJSX(expression)) {
      setNodeProperty(
        expression,
        "elements",
        expression.elements.map((element) => {
          if (!element) return null;
          if (isSpreadElement(element)) {
            setNodeProperty(
              element,
              "argument",
              this.transform(element.argument, allocator),
            );
            return element;
          }
          return isExpression(element)
            ? this.transform(element, allocator)
            : element;
        }),
      );
      return inheritSourceLocation(this.options.createArrayIdentityFor(expression), expression);
    }

    if (isJSXElement(expression)) {
      return isComponentElement(expression)
        ? this.options.createComponentCall(expression, allocator)
        : this.options.createElement(expression, allocator);
    }

    if (isJSXFragment(expression)) {
      return this.options.transformFragment(expression, allocator, true);
    }

    if (isLogicalExpression(expression)) {
      const sourceLeft = expression.left;
      const sourceRight = expression.right;
      const hasJSX = this.options.containsJSX(sourceLeft) || this.options.containsJSX(sourceRight);

      const left = this.transform(sourceLeft, allocator);
      const right = this.transform(sourceRight, allocator);

      if (hasJSX && expression.operator === "&&") {
        // A two-argument $if preserves the short-circuit result: the runtime
        // renders a falsy, non-boolean left operand when no alternate is
        // supplied, while boolean false produces no content.
        return inheritSourceLocation(
          this.createIfExpression(left, right, null, sourceRight, sourceLeft),
          expression,
        );
      }

      if (hasJSX) {
        // || and ?? can return either operand. Preserve their native JavaScript
        // result inside a dynamic range rather than adding an alternate branch
        // to $if for a logical expression.
        setNodeProperty(expression, "left", left);
        setNodeProperty(expression, "right", right);
        return inheritSourceLocation(
          this.createRenderableDynamicExpression(expression),
          expression,
        );
      }

      setNodeProperty(expression, "left", left);
      setNodeProperty(expression, "right", right);
      return expression;
    }
    if (isConditionalExpression(expression)) {
      // Keep the original branches available for deciding whether the
      // transformed result already produces JSX nodes. Transforming
      // <Fallback /> to Fallback(props) erases the JSX syntax itself.
      const consequentSource = expression.consequent;
      const alternateSource = expression.alternate;
      const hasJSX = this.options.containsJSX(consequentSource) || this.options.containsJSX(alternateSource);

      const test = this.transform(expression.test, allocator);
      const consequent = this.transform(consequentSource, allocator);
      const alternate = this.transform(alternateSource, allocator);

      if (hasJSX) {
        return inheritSourceLocation(
          this.createIfExpression(test, consequent, alternate, consequentSource, alternateSource),
          expression,
        );
      }

      setNodeProperty(expression, "test", test);
      setNodeProperty(expression, "consequent", consequent);
      setNodeProperty(expression, "alternate", alternate);
      return expression;
    }
    if (isCallExpression(expression)) {
      // A call's callee can contain keyed list item references too, including
      // member calls (item.format()) and immediately invoked callbacks
      // (() => item.name)(). Transform it before the arguments, preserving
      // the original evaluation order and method receiver.
      if (isExpression(expression.callee)) {
        setNodeProperty(
          expression,
          "callee",
          this.transform(expression.callee, allocator),
        );
      }
      setNodeProperty(
        expression,
        "arguments",
        expression.arguments.map((argument: Node) => {
          if (isSpreadElement(argument)) {
            setNodeProperty(
              argument,
              "argument",
              this.transform(argument.argument, allocator),
            );
            return argument;
          }
          return isExpression(argument)
            ? this.transform(argument, allocator)
            : argument;
        }),
      );
      return expression;
    }
    if (isArrowFunctionExpression(expression)) {
      const transformBody = () => {
        const body = this.options.specializedForCallbacks.has(expression)
          ? this.options.transformForCallbackItemParameter(expression.params, expression.body)
          : expression.body;
        if (isBlockStatement(body)) {
          setNodeProperty(expression, "body", this.options.transformBlockStatement(body, allocator));
        } else if (isExpression(body)) {
          setNodeProperty(expression, "body", this.transform(body, allocator));
        }
        return expression;
      };

      return this.options.specializedForCallbacks.has(expression)
        ? this.options.withForCallback(
            expression.params,
            transformBody,
            this.options.keyedForCallbacks.has(expression),
          )
        : this.options.withShadowedForIndices(expression.params, transformBody);
    }
    if (isFunctionExpression(expression)) {
      const transformBody = () => {
        const body = this.options.specializedForCallbacks.has(expression)
          ? this.options.transformForCallbackItemParameter(expression.params, expression.body)
          : expression.body;
        if (!isBlockStatement(body)) {
          throw new Error("[Vynn compiler] Expected a function expression body to be a block statement.");
        }

        setNodeProperty(expression, "body", this.options.transformBlockStatement(body, allocator));
        return expression;
      };

      return this.options.specializedForCallbacks.has(expression)
        ? this.options.withForCallback(
            expression.params,
            transformBody,
            this.options.keyedForCallbacks.has(expression),
          )
        : this.options.withShadowedForIndices(expression.params, transformBody);
    }
    if (isArrayExpression(expression)) {
      setNodeProperty(
        expression,
        "elements",
        expression.elements.map((element) => {
          if (!element) return null;
          if (isSpreadElement(element)) {
            setNodeProperty(
              element,
              "argument",
              this.transform(element.argument, allocator),
            );
            return element;
          }
          return isExpression(element)
            ? this.transform(element, allocator)
            : element;
        }),
      );
      return expression;
    }
    if (isObjectExpression(expression)) {
      setNodeProperty(
        expression,
        "properties",
        expression.properties.map((property: Node) => {
          if (isSpreadElement(property)) {
            setNodeProperty(
              property,
              "argument",
              this.transform(property.argument, allocator),
            );
            return property;
          }
          if (isObjectProperty(property)) {
            if (isExpression(property.value)) {
              const originalValue = property.value;
              const transformedValue = this.transform(originalValue, allocator);
              if (property.shorthand && transformedValue !== originalValue)
                setNodeProperty(property, "shorthand", false);
              setNodeProperty(property, "value", transformedValue);
            }
            return property;
          }
          if (isObjectMethod(property)) {
            const value = getNodeProperty(property, "value");
            if (isFunctionExpression(value)) {
              setNodeProperty(
                value,
                "body",
                this.options.withShadowedForIndices(value.params, () =>
                  this.options.transformBlockStatement(value.body, allocator),
                ),
              );
            }
            return property;
          }
          return property;
        }),
      );
      return expression;
    }
    if (isSequenceExpression(expression)) {
      setNodeProperty(
        expression,
        "expressions",
        expression.expressions.map((item) => this.transform(item, allocator)),
      );
      return expression;
    }
    if (isUnaryExpression(expression) || isAwaitExpression(expression)) {
      setNodeProperty(
        expression,
        "argument",
        this.transform(expression.argument, allocator),
      );
      return expression;
    }
    if (isUpdateExpression(expression)) return expression;
    if (isAssignmentExpression(expression)) {
      setNodeProperty(
        expression,
        "right",
        this.transform(expression.right, allocator),
      );
      return expression;
    }
    if (isBinaryExpression(expression)) {
      if (isExpression(expression.left))
        setNodeProperty(
          expression,
          "left",
          this.transform(expression.left, allocator),
        );
      if (isExpression(expression.right))
        setNodeProperty(
          expression,
          "right",
          this.transform(expression.right, allocator),
        );
      return expression;
    }
    if (isTemplateLiteral(expression)) {
      setNodeProperty(
        expression,
        "expressions",
        expression.expressions.map((item) => this.transform(item, allocator)),
      );
      return expression;
    }
    if (isMemberExpression(expression)) {
      if (isExpression(expression.object))
        setNodeProperty(
          expression,
          "object",
          this.transform(expression.object, allocator),
        );
      if (expression.computed && isExpression(expression.property))
        setNodeProperty(
          expression,
          "property",
          this.transform(expression.property, allocator),
        );
      return expression;
    }
    // Oxc's ESTree AST represents optional chains as ChainExpression, unlike
    // Babel's OptionalMemberExpression / OptionalCallExpression nodes.
    if (isType(expression, "ChainExpression")) {
      setNodeProperty(
        expression,
        "expression",
        this.transform(expression.expression, allocator),
      );
      return expression;
    }
    if (
      isTSAsExpression(expression) ||
      isTSNonNullExpression(expression) ||
      isType(expression, "TSSatisfiesExpression") ||
      isType(expression, "TSTypeAssertion")
    ) {
      setNodeProperty(
        expression,
        "expression",
        this.transform(expression.expression, allocator),
      );
      return expression;
    }
    return this.transformNestedExpressionChildren(expression, allocator);
  }

  /**
   * Recursively transforms JSX nested in expression containers that do not
   * need a dedicated lowering strategy (for example, new expressions,
   * tagged templates, and class expressions).
   */
  private transformNestedExpressionChildren<T extends Node>(
    node: T,
    allocator: ExpressionLowererAllocator,
  ): T {
    for (const key of getVisitorKeys(node)) {
      if (this.options.isTypeOnlyPropRewriteKey(key)) continue;

      const value = getNodeProperty(node, key);

      if (isNodeArray(value)) {
        setNodeProperty(
          node,
          key,
          value.map((child) =>
            child ? this.transformNestedExpressionNode(child, allocator) : child,
          ),
        );
      } else if (isNode(value)) {
        setNodeProperty(node, key, this.transformNestedExpressionNode(value, allocator));
      }
    }

    return node;
  }

  private transformNestedExpressionNode(
    node: Node,
    allocator: ExpressionLowererAllocator,
  ): Node {
    return isExpression(node)
      ? this.transform(node, allocator)
      : this.transformNestedExpressionChildren(node, allocator);
  }


}
