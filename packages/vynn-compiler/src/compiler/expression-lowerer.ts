import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";
import {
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
  isTemplateLiteral,
  isTSAsExpression,
  isTSNonNullExpression,
  isType,
  isUnaryExpression,
  isUpdateExpression,
  setNodeProperty,
} from "../ast.ts";
export type ExpressionIdentifierAllocator = {
  nextElement(): NodeOfType<"Identifier">;
};

export type ExpressionLoweringContext = {
  generatedForExpressions: WeakSet<object>;
  generatedIfExpressions: WeakSet<object>;
  generatedForIndexReferences: WeakSet<object>;
  generatedForItemReferences: WeakSet<object>;
  specializedForCallbacks: WeakSet<object>;
  keyedForCallbacks: WeakSet<object>;
  transformForItemReference(expression: ExpressionNode): ExpressionNode;
  transformForIndexReference(expression: ExpressionNode): ExpressionNode;
  isJSXMapExpression(expression: Node): boolean;
  createMapFor(
    expression: NodeOfType<"CallExpression">,
    allocator: ExpressionIdentifierAllocator,
  ): ExpressionNode;
  containsJSX(node: Node | null | undefined): boolean;
  createArrayIdentityFor(array: ExpressionNode): ExpressionNode;
  isFragmentElement(node: Node): boolean;
  createComponentCall(
    node: NodeOfType<"JSXElement">,
    allocator: ExpressionIdentifierAllocator,
  ): ExpressionNode;
  createElement(
    node: NodeOfType<"JSXElement">,
    allocator: ExpressionIdentifierAllocator,
  ): ExpressionNode;
  createNestedFragment(
    node: NodeOfType<"JSXFragment"> | NodeOfType<"JSXElement">,
    allocator: ExpressionIdentifierAllocator,
    dynamicExpressions?: boolean,
  ): ExpressionNode;
  createIfExpression(
    test: ExpressionNode,
    consequent: ExpressionNode,
    alternate: ExpressionNode | null,
    consequentSource: ExpressionNode,
    alternateSource: ExpressionNode,
  ): ExpressionNode;
  createRenderableDynamicExpression(expression: ExpressionNode): ExpressionNode;
  transformForCallbackItemParameter(parameters: Node[], body: Node): Node;
  transformBlockStatement(
    block: NodeOfType<"BlockStatement">,
    allocator: ExpressionIdentifierAllocator,
  ): NodeOfType<"BlockStatement">;
  withForCallback<T>(parameters: Node[], callback: () => T, keyed?: boolean): T;
  withShadowedForIndices<T>(parameters: Node[], callback: () => T): T;
  isTypeOnlyPropRewriteKey(key: string): boolean;
};

export class ExpressionLowerer {
  constructor(private readonly context: ExpressionLoweringContext) {}

  transform(
    expression: ExpressionNode,
    allocator: ExpressionIdentifierAllocator,
  ): ExpressionNode {
    if (isCallExpression(expression) && this.context.generatedForExpressions.has(expression))
      return expression;
    if (isCallExpression(expression) && this.context.generatedIfExpressions.has(expression))
      return expression;
    if (isMemberExpression(expression) && this.context.generatedForIndexReferences.has(expression))
      return expression;
    if (isMemberExpression(expression) && this.context.generatedForItemReferences.has(expression))
      return expression;

    const transformedForItem = this.context.transformForItemReference(expression);
    if (transformedForItem !== expression) return transformedForItem;

    const transformedForIndex = this.context.transformForIndexReference(expression);
    if (transformedForIndex !== expression) return transformedForIndex;

    if (isCallExpression(expression) && this.context.isJSXMapExpression(expression)) {
      return inheritSourceLocation(this.context.createMapFor(expression, allocator), expression);
    }

    if (isArrayExpression(expression) && this.context.containsJSX(expression)) {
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
      return inheritSourceLocation(this.context.createArrayIdentityFor(expression), expression);
    }

    if (isJSXElement(expression)) {
      if (this.context.isFragmentElement(expression)) {
        return this.context.createNestedFragment(expression, allocator, true);
      }
      return isComponentElement(expression)
        ? this.context.createComponentCall(expression, allocator)
        : this.context.createElement(expression, allocator);
    }

    if (isJSXFragment(expression)) {
      return this.context.createNestedFragment(expression, allocator, true);
    }

    if (isLogicalExpression(expression)) {
      const sourceLeft = expression.left;
      const sourceRight = expression.right;
      const hasJSX = this.context.containsJSX(sourceLeft) || this.context.containsJSX(sourceRight);

      const left = this.transform(sourceLeft, allocator);
      const right = this.transform(sourceRight, allocator);

      if (hasJSX && expression.operator === "&&") {
        // A two-argument $if preserves the short-circuit result: the runtime
        // renders a falsy, non-boolean left operand when no alternate is
        // supplied, while boolean false produces no content.
        return inheritSourceLocation(
          this.context.createIfExpression(left, right, null, sourceRight, sourceLeft),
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
          this.context.createRenderableDynamicExpression(expression),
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
      const hasJSX = this.context.containsJSX(consequentSource) || this.context.containsJSX(alternateSource);

      const test = this.transform(expression.test, allocator);
      const consequent = this.transform(consequentSource, allocator);
      const alternate = this.transform(alternateSource, allocator);

      if (hasJSX) {
        return inheritSourceLocation(
          this.context.createIfExpression(test, consequent, alternate, consequentSource, alternateSource),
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
        const body = this.context.specializedForCallbacks.has(expression) &&
          this.context.keyedForCallbacks.has(expression)
          ? this.context.transformForCallbackItemParameter(expression.params, expression.body)
          : expression.body;
        if (isBlockStatement(body)) {
          setNodeProperty(expression, "body", this.context.transformBlockStatement(body, allocator));
        } else if (isExpression(body)) {
          setNodeProperty(expression, "body", this.transform(body, allocator));
        }
        return expression;
      };

      return this.context.specializedForCallbacks.has(expression)
        ? this.context.withForCallback(
            expression.params,
            transformBody,
            this.context.keyedForCallbacks.has(expression),
          )
        : this.context.withShadowedForIndices(expression.params, transformBody);
    }
    if (isFunctionExpression(expression)) {
      const transformBody = () => {
        const body = this.context.specializedForCallbacks.has(expression) &&
          this.context.keyedForCallbacks.has(expression)
          ? this.context.transformForCallbackItemParameter(expression.params, expression.body)
          : expression.body;
        if (!isBlockStatement(body)) {
          throw new Error("[Vynn compiler] Expected a function expression body to be a block statement.");
        }

        setNodeProperty(expression, "body", this.context.transformBlockStatement(body, allocator));
        return expression;
      };

      return this.context.specializedForCallbacks.has(expression)
        ? this.context.withForCallback(
            expression.params,
            transformBody,
            this.context.keyedForCallbacks.has(expression),
          )
        : this.context.withShadowedForIndices(expression.params, transformBody);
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
                this.context.withShadowedForIndices(value.params, () =>
                  this.context.transformBlockStatement(value.body, allocator),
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
    allocator: ExpressionIdentifierAllocator,
  ): T {
    for (const key of getVisitorKeys(node)) {
      if (this.context.isTypeOnlyPropRewriteKey(key)) continue;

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
    allocator: ExpressionIdentifierAllocator,
  ): Node {
    return isExpression(node)
      ? this.transform(node, allocator)
      : this.transformNestedExpressionChildren(node, allocator);
  }


}
