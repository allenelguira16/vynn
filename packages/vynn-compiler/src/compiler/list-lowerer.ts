import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";
import {
  arrowFunctionExpression,
  binaryExpression,
  blockStatement,
  booleanLiteral,
  callExpression,
  cloneNode,
  conditionalExpression,
  forEachChild,
  functionExpression,
  getJSXAttributeName,
  identifier,
  isArrowFunctionExpression,
  isAssignmentPattern,
  isBlockStatement,
  isComponentElement,
  isExpression,
  isFunctionExpression,
  isFunctionLike,
  isIdentifier,
  isJSXAttribute,
  isJSXSpreadAttribute,
  isJSXElement,
  isJSXEmptyExpression,
  isJSXExpressionContainer,
  isLiteralString,
  isMemberExpression,
  isObjectPattern,
  isReturnStatement,
  isType,
  memberExpression,
  returnStatement,
  setNodeProperty,
  stringLiteral,
  voidZero,
} from "../ast.ts";
import type { ComponentPropsLowerer } from "./component-props-lowerer.ts";

export type ListLowererAllocator = {
  nextElement(): NodeOfType<"Identifier">;
};

export type ListLowererOptions = {
  componentPropsLowerer: ComponentPropsLowerer;
  generatedForExpressions: WeakSet<object>;
  generatedForIndexReferences: WeakSet<object>;
  generatedForItemReferences: WeakSet<object>;
  jsxKeyAttributes: WeakSet<object>;
  keyedForCallbacks: WeakSet<object>;
  specializedForCallbacks: WeakSet<object>;
  namedMapCallbacks: WeakMap<object, Node>;
  namedMapCallbackKeys: WeakMap<object, Node>;
  namedMapCallbackSources: WeakMap<object, Node>;
  getRuntimeHelper(name: "$for"): NodeOfType<"Identifier">;
  generateUidIdentifier(hint: string): NodeOfType<"Identifier">;
  collectBindingNames(node: Node | null | undefined, names?: Set<string>): Set<string>;
  transformExpression(expression: ExpressionNode, allocator: ListLowererAllocator): ExpressionNode;
  transformBlockStatement(
    block: NodeOfType<"BlockStatement">,
    allocator: ListLowererAllocator,
  ): NodeOfType<"BlockStatement">;
  getEventAttribute(name: string): { name: string; capture: boolean } | null;
  throwLocatedError(node: Node | null | undefined, message: string): never;
};

/**
 * Lowers JSX-producing map callbacks into keyed reactive lists. This pass also
 * tracks item/index bindings while nested expressions are transformed.
 */
export class ListLowerer {
  private activeForIndexNames: string[] = [];
  private activeForItemNames: string[] = [];

  constructor(private readonly options: ListLowererOptions) {}

  private getForIndexName(parameter: Node | null | undefined): string | null {
    if (isIdentifier(parameter)) return parameter.name;
    if (isAssignmentPattern(parameter) && isIdentifier(parameter.left)) return parameter.left.name;
    return null;
  }

  private getForItemName(parameter: Node | null | undefined): string | null {
    return isIdentifier(parameter) ? parameter.name : null;
  }

  isSupportedForItemParameter(parameter: Node | null | undefined): boolean {
    return (
      isIdentifier(parameter) ||
      (isObjectPattern(parameter) && this.options.componentPropsLowerer.isSupportedComponentPropPattern(parameter))
    );
  }

  createMapKeySelector(callback: Node, expression: ExpressionNode): Node {
    if (!isFunctionLike(callback) || !callback.params[0]) {
      this.options.throwLocatedError(callback, "A keyed list callback must declare an item parameter.");
    }

    const parameters: Node[] = [cloneNode(callback.params[0])];
    const indexName = this.getForIndexName(callback.params[1]);
    if (
      callback.params[1] &&
      indexName &&
      this.referencesIdentifier(expression, indexName)
    ) {
      parameters.push(cloneNode(callback.params[1]));
    }

    let body: Node = blockStatement([returnStatement(cloneNode(expression))]);
    body = this.options.componentPropsLowerer.transformComponentPropsParameter(parameters, body, {
      allowAdditionalParameters: true,
    });

    return isArrowFunctionExpression(callback)
      ? arrowFunctionExpression(parameters, body)
      : functionExpression(null, parameters, body);
  }

  transformForCallbackItemParameter(
    parameters: Node[],
    body: NodeOfType<"BlockStatement">,
  ): NodeOfType<"BlockStatement">;
  transformForCallbackItemParameter(parameters: Node[], body: Node): Node;
  transformForCallbackItemParameter(parameters: Node[], body: Node): Node {
    const pattern = parameters[0];
    if (!isObjectPattern(pattern)) return body;

    if (!this.options.componentPropsLowerer.isSupportedComponentPropPattern(pattern)) {
      this.options.throwLocatedError(
        pattern,
        "Keyed list callbacks support identifier and object-pattern item parameters.",
      );
    }

    return this.options.componentPropsLowerer.transformComponentPropsParameter(parameters, body, {
      allowAdditionalParameters: true,
      stateItem: true,
    });
  }

  /**
   * A simple component root can own its keyed row directly. Component props
   * are emitted as lazy getters, so the component's render bindings subscribe
   * to the row item source without a second row-level render computation.
   *
   * Keep callback-time behavior such as event handlers, refs, and spread props
   * on the conservative row-range path.
   */
  /**
   * A callback is safe to lower as a stable row only when its body is exactly
   * one JSX return. That ensures all item-dependent work lives in compiled
   * bindings, rather than in callback-local values that would need rerunning.
   */
  getSimpleJSXCallbackRoot(callback: Node): NodeOfType<"JSXElement"> | null {
    if (!isFunctionLike(callback)) return null;

    if (isJSXElement(callback.body)) return callback.body;
    if (!isBlockStatement(callback.body) || callback.body.body.length !== 1) {
      return null;
    }

    const statement = callback.body.body[0];
    return isReturnStatement(statement) && isJSXElement(statement.argument)
      ? statement.argument
      : null;
  }

  canUseStableComponentRow(node: Node): boolean {
    if (!isJSXElement(node) || !isComponentElement(node) || node.children.length > 0) {
      return false;
    }

    for (const attribute of node.openingElement.attributes) {
      if (isJSXSpreadAttribute(attribute)) return false;
      if (!isJSXAttribute(attribute)) continue;

      const name = getJSXAttributeName(attribute.name);
      if (name === "ref" || this.options.getEventAttribute(name)) {
        return false;
      }
    }

    return true;
  }

  /**
   * Event handlers, refs, and spreads can capture callback-time values or
   * register row lifecycle work, so keep those callbacks on the conservative
   * row-range path. Nested components use lazy props and remain under the row
   * Owner, so they do not require the extra row computation by themselves.
   */
  hasRowLifecycleBindings(node: Node): boolean {
    let found = false;

    const visit = (current: Node): void => {
      if (found) return;

      if (isJSXElement(current)) {
        // Component calls execute under the row Owner and receive lazy props.
        // Their own compiled bindings track item/index cells, so a nested
        // component does not by itself require rerunning the row callback.
        for (const attribute of current.openingElement.attributes) {
          if (isJSXSpreadAttribute(attribute)) {
            found = true;
            return;
          }
          if (!isJSXAttribute(attribute)) continue;

          const name = getJSXAttributeName(attribute.name);
          if (name === "ref" || this.options.getEventAttribute(name)) {
            found = true;
            return;
          }
        }
      }

      forEachChild(current, visit);
    };

    visit(node);
    return found;
  }

  /**
   * Extract a key only when the map callback directly returns one JSX element.
   * Conditional roots and fragments need a separate identity model, so they
   * are deliberately rejected rather than guessed.
   */
  getMapCallbackKey(
    callback: Node,
  ): { expression: ExpressionNode; attribute: Node } | null {
    if (!isFunctionLike(callback)) {
      return null;
    }

    let root: NodeOfType<"JSXElement"> | null = null;
    if (isBlockStatement(callback.body)) {
      const returns = callback.body.body.filter(isReturnStatement);
      if (returns.length === 1 && isJSXElement(returns[0].argument)) {
        root = returns[0].argument;
      }
    } else if (isJSXElement(callback.body)) {
      root = callback.body;
    }

    if (!root) return null;

    let keyAttribute: Node | undefined;
    for (const attribute of root.openingElement.attributes) {
      if (!isJSXAttribute(attribute) || getJSXAttributeName(attribute.name) !== "key") {
        continue;
      }
      if (keyAttribute) {
        this.options.throwLocatedError(attribute, "A list row can only declare one key attribute.");
      }
      keyAttribute = attribute;
    }

    if (!keyAttribute || !isJSXAttribute(keyAttribute)) return null;

    const value = keyAttribute.value;
    if (isJSXExpressionContainer(value)) {
      if (isJSXEmptyExpression(value.expression) || !isExpression(value.expression)) {
        this.options.throwLocatedError(value, "A list row key must contain an expression.");
      }
      return {
        expression: cloneNode(value.expression) as ExpressionNode,
        attribute: keyAttribute,
      };
    }

    if (isLiteralString(value)) {
      return { expression: stringLiteral(value.value), attribute: keyAttribute };
    }

    this.options.throwLocatedError(
      keyAttribute,
      "A list row key must be a string literal or a JSX expression.",
    );
  }

  referencesIdentifier(node: Node, name: string): boolean {
    if (isIdentifier(node) && node.name === name) return true;

    let found = false;
    forEachChild(node, (child) => {
      if (!found && this.referencesIdentifier(child, name)) found = true;
    });
    return found;
  }

  containsJSXKey(node: Node): boolean {
    let found = false;

    const visit = (current: Node, isRoot = false): void => {
      if (found || (!isRoot && isFunctionLike(current))) return;

      if (isJSXElement(current)) {
        for (const attribute of current.openingElement.attributes) {
          if (isJSXAttribute(attribute) && getJSXAttributeName(attribute.name) === "key") {
            found = true;
            return;
          }
        }
      }

      forEachChild(current, (child) => visit(child));
    };

    visit(node, true);
    return found;
  }

  withForCallback<T>(
    parameters: Node[],
    callback: () => T,
    keyed = false,
  ): T {
    const previousIndices = this.activeForIndexNames;
    const previousItems = this.activeForItemNames;
    const shadowed = new Set<string>();
    for (const parameter of parameters) this.options.collectBindingNames(parameter, shadowed);

    const nextIndices = previousIndices.filter((name) => !shadowed.has(name));
    const nextItems = previousItems.filter((name) => !shadowed.has(name));
    // Unkeyed rows keep their positional index as a plain number. Only keyed
    // rows receive a reactive index State from the runtime, so only those
    // callbacks may rewrite index reads to `.value`.
    const indexName = keyed ? this.getForIndexName(parameters[1]) : null;
    const itemName = this.getForItemName(parameters[0]);

    this.activeForIndexNames = indexName ? [...nextIndices, indexName] : nextIndices;
    this.activeForItemNames = itemName ? [...nextItems, itemName] : nextItems;

    try {
      return callback();
    } finally {
      this.activeForIndexNames = previousIndices;
      this.activeForItemNames = previousItems;
    }
  }

  withShadowedForIndices<T>(parameters: Node[], callback: () => T): T {
    const previousIndices = this.activeForIndexNames;
    const previousItems = this.activeForItemNames;
    const shadowed = new Set<string>();
    for (const parameter of parameters) this.options.collectBindingNames(parameter, shadowed);

    this.activeForIndexNames = previousIndices.filter((name) => !shadowed.has(name));
    this.activeForItemNames = previousItems.filter((name) => !shadowed.has(name));

    try {
      return callback();
    } finally {
      this.activeForIndexNames = previousIndices;
      this.activeForItemNames = previousItems;
    }
  }

  transformForItemReference(expression: ExpressionNode): ExpressionNode {
    if (!isIdentifier(expression) || !this.activeForItemNames.includes(expression.name)) {
      return expression;
    }
    const result = memberExpression(identifier(expression.name), identifier("value"));
    this.options.generatedForItemReferences.add(result);
    return result;
  }

  transformForIndexReference(expression: ExpressionNode): ExpressionNode {
    if (!isIdentifier(expression) || !this.activeForIndexNames.includes(expression.name))
      return expression;
    const result = memberExpression(identifier(expression.name), identifier("value"));
    this.options.generatedForIndexReferences.add(result);
    return result;
  }

  createArrayIdentityFor(array: ExpressionNode): ExpressionNode {
    const item = this.options.generateUidIdentifier("item");
    const result = callExpression(this.options.getRuntimeHelper("$for"), [
      arrowFunctionExpression([], array),
      arrowFunctionExpression([item], cloneNode(item)),
    ]);
    this.options.generatedForExpressions.add(result);
    return result;
  }

  createMapFor(
    expression: NodeOfType<"CallExpression">,
    allocator: ListLowererAllocator,
  ): ExpressionNode {
    const callee = expression.callee;
    if (!isMemberExpression(callee)) {
      this.options.throwLocatedError(expression, "Vynn `$for` requires a `.map()` call.");
    }
    const source = callee.object;
    const callback = expression.arguments[0];
    if (!isExpression(source)) {
      this.options.throwLocatedError(source, "Vynn `$for` map source must be an expression.");
    }
    if (!isExpression(callback)) {
      this.options.throwLocatedError(expression, "Vynn `$for` requires a map callback expression.");
    }

    const transformedSource = this.options.transformExpression(source, allocator);

    // Local named callbacks retain their source node so the selector can be
    // generated even though the call site points at a specialized variant.
    const callbackSource = this.options.namedMapCallbackSources.get(expression) ?? callback;
    const listKey = this.getMapCallbackKey(callbackSource);
    // Determine this before transforming the callback body into runtime calls.
    // A direct JSX root can own its row without a second row-level render
    // computation when every dynamic read is emitted as a compiled binding.
    // Those bindings subscribe directly to the row item/index cells, so this
    // is safe for both keyed and positional lists. Lifecycle-sensitive shapes
    // retain the conservative row path.
    const rowRoot = this.getSimpleJSXCallbackRoot(callbackSource);
    const stableRow = rowRoot !== null &&
      (isComponentElement(rowRoot)
        ? this.canUseStableComponentRow(rowRoot)
        : !this.hasRowLifecycleBindings(rowRoot));
    // An omitted map index cannot be observed by the callback. Avoid creating
    // one reactive state cell per row when the callback has only an item arg.
    const trackIndex = !(
      isArrowFunctionExpression(callbackSource) &&
      callbackSource.params.length === 1 &&
      isIdentifier(callbackSource.params[0])
    );
    if (!listKey && isFunctionLike(callbackSource) && this.containsJSXKey(callbackSource)) {
      this.options.throwLocatedError(
        callbackSource,
        "A list key must be placed on the single JSX element directly returned by the .map() callback. Conditional and multiple roots are not supported yet.",
      );
    }
    const importedKeySelector = this.options.namedMapCallbackKeys.get(expression);
    let keySelector: Node | undefined = importedKeySelector
      ? cloneNode(importedKeySelector)
      : undefined;

    if (listKey) {
      if (
        !isFunctionLike(callbackSource) ||
        !this.isSupportedForItemParameter(callbackSource.params[0])
      ) {
        this.options.throwLocatedError(
          callbackSource,
          "Keyed list callbacks support identifier and object-pattern item parameters.",
        );
      }

      this.options.jsxKeyAttributes.add(listKey.attribute);
      keySelector = this.createMapKeySelector(callbackSource, listKey.expression);
      if (
        expression.arguments.length > 1 &&
        !isType(callbackSource, "ArrowFunctionExpression") &&
        isExpression(expression.arguments[1])
      ) {
        // Array#map's thisArg applies to ordinary function callbacks, not
        // arrows. Preserve the same receiver for the generated key selector.
        keySelector = callExpression(
          memberExpression(keySelector, identifier("bind")),
          [this.options.transformExpression(expression.arguments[1], allocator)],
        );
      }
    } else if (keySelector && expression.arguments.length > 1) {
      const thisArg = expression.arguments[1];
      if (isExpression(thisArg)) {
        const transformedThisArg = this.options.transformExpression(
          cloneNode(thisArg) as ExpressionNode,
          allocator,
        );
        keySelector = conditionalExpression(
          binaryExpression("!==", cloneNode(keySelector), voidZero()),
          callExpression(
            memberExpression(cloneNode(keySelector), identifier("bind")),
            [transformedThisArg],
          ),
          voidZero(),
        );
      }
    }

    // Named callbacks use a specialized sibling so ordinary calls to the
    // original function continue receiving ordinary numeric map indices.
    const namedCallback = this.options.namedMapCallbacks.get(expression);
    let transformedCallback: Node;

    if (namedCallback) {
      transformedCallback = cloneNode(namedCallback);
    } else {
      if (!isArrowFunctionExpression(callback) && !isFunctionExpression(callback)) {
        this.options.throwLocatedError(callback, "Vynn `$for` requires a function callback.");
      }

      transformedCallback = this.withForCallback(callback.params, () => {
        setNodeProperty(
          callback,
          "body",
          this.transformForCallbackItemParameter(callback.params, callback.body),
        );

        if (isArrowFunctionExpression(callback)) {
          const callbackBody = callback.body;
          if (isBlockStatement(callbackBody)) {
            setNodeProperty(
              callback,
              "body",
              this.options.transformBlockStatement(callbackBody, allocator),
            );
          } else if (isExpression(callbackBody)) {
            setNodeProperty(
              callback,
              "body",
              this.options.transformExpression(callbackBody, allocator),
            );
          }
        } else {
          setNodeProperty(callback, "body", this.options.transformBlockStatement(callback.body, allocator));
        }
        return callback;
      }, listKey !== null);
    }

    if (expression.arguments.length > 1) {
      const thisArg = expression.arguments[1];
      if (isExpression(thisArg)) {
        transformedCallback = callExpression(
          memberExpression(transformedCallback, identifier("bind")),
          [this.options.transformExpression(thisArg, allocator)],
        );
      }
    }

    const args = [
      arrowFunctionExpression([], transformedSource),
      transformedCallback,
    ];
    args.push(keySelector ?? voidZero());
    // The runtime decides whether the imported selector is defined. Keeping
    // this enabled for every compiler-generated map makes imported callbacks
    // participate in the same development-only missing-key warning.
    args.push(booleanLiteral(true));

    // A direct intrinsic JSX root has no callback-level reactive work outside
    // its own compiled bindings. Those bindings already subscribe to keyed
    // item state, so the runtime can render the row directly without a separate
    // row-level render memo computation.
    args.push(booleanLiteral(stableRow));
    args.push(booleanLiteral(trackIndex));

    const result = callExpression(this.options.getRuntimeHelper("$for"), args);
    this.options.generatedForExpressions.add(result);
    return result;
  }


}
