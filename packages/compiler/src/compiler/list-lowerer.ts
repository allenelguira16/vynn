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
  isCallExpression,
  isComponentElement,
  isComponentName,
  isExpression,
  isFunctionExpression,
  isFunctionLike,
  isIdentifier,
  isJSXAttribute,
  isJSXElement,
  isJSXFragment,
  isJSXEmptyExpression,
  isJSXExpressionContainer,
  isJSXSpreadAttribute,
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
  getRuntimeHelper(name: "$for" | "$forItemProps"): NodeOfType<"Identifier">;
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
 * Lowers JSX-producing map callbacks into positional or explicitly keyed reactive lists. This pass also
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
        "List callbacks support identifier and object-pattern item parameters.",
      );
    }

    return this.options.componentPropsLowerer.transformComponentPropsParameter(parameters, body, {
      allowAdditionalParameters: true,
      stateItem: true,
    });
  }

  /**
   * Find a row callback's direct JSX root when invoking it once under the row
   * Owner is equivalent to evaluating it through a row-level range effect.
   * Block callbacks are accepted only when their entire body is a single
   * return statement; other statements may carry callback-time side effects.
   */
  private getStableRowRoot(callback: Node): Node | null {
    if (!isFunctionLike(callback)) return null;

    const body = callback.body;
    if (isJSXElement(body) || isJSXFragment(body)) return body;

    if (isBlockStatement(body) && body.body.length === 1) {
      const statement = body.body[0];
      if (
        isReturnStatement(statement) &&
        (isJSXElement(statement.argument) || isJSXFragment(statement.argument))
      ) {
        return statement.argument;
      }
    }

    return null;
  }

  /**
   * A simple component root can own its row directly. Component props are
   * emitted as lazy getters, so the component's own render bindings subscribe
   * to the keyed item cell without a second row-level $nodes computation.
   *
   * Keep the conservative range path when the invocation has callback-time
   * behavior that cannot be refreshed through those getters.
   */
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
   * Calls, constructors, nested callbacks, events, refs, spreads, and nested
   * components remain on the ordinary row-range path. Their callback-time
   * work may create lifecycle scopes outside the row's direct root nodes.
   */
  hasRowLifecycleBindings(node: Node): boolean {
    let found = false;

    const visit = (current: Node): void => {
      if (found) return;

      // Dynamic calls, constructors, and nested callbacks may create lifecycle
      // scopes that are not represented by the row's direct DOM root nodes.
      // Keep those rows on the ordinary range path.
      if (
        isCallExpression(current) ||
        current.type === "NewExpression" ||
        isArrowFunctionExpression(current) ||
        isFunctionExpression(current)
      ) {
        found = true;
        return;
      }

      if (isJSXElement(current)) {
        if (isComponentElement(current)) {
          found = true;
          return;
        }

        for (const attribute of current.openingElement.attributes) {
          // A spread can carry refs or event handlers that cannot be proven
          // safe from syntax alone. Keep these rows behind their own range.
          if (isJSXSpreadAttribute(attribute)) {
            found = true;
            return;
          }
          if (!isJSXAttribute(attribute)) continue;

          const name = getJSXAttributeName(attribute.name);
          const tag = current.openingElement.name;
          if (
            (tag.type === "JSXIdentifier" && tag.name.includes("-")) ||
            name === "ref" ||
            this.options.getEventAttribute(name) ||
            name === "innerHTML" ||
            name === "outerHTML" ||
            name === "textContent" ||
            name === "dangerouslySetInnerHTML"
          ) {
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

  referencesIdentifierOutsideKeyAttribute(
    node: Node,
    name: string,
    keyAttribute: Node,
  ): boolean {
    if (node === keyAttribute) return false;
    if (isIdentifier(node) && node.name === name) return true;

    let found = false;
    forEachChild(node, (child) => {
      if (!found && this.referencesIdentifierOutsideKeyAttribute(child, name, keyAttribute)) {
        found = true;
      }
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
    const indexName = keyed ? this.getForIndexName(parameters[1]) : null;
    const itemName = this.isSupportedForItemParameter(parameters[0])
      ? this.getForItemName(parameters[0])
      : null;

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
      arrowFunctionExpression([item], memberExpression(cloneNode(item), identifier("value"))),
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
    const rowRoot = this.getStableRowRoot(callbackSource);
    const stableRow =
      rowRoot !== null &&
      (isJSXElement(rowRoot) && isComponentElement(rowRoot)
        ? this.canUseStableComponentRow(rowRoot)
        : !this.hasRowLifecycleBindings(rowRoot));
    // Component implementations are opaque here. Only static intrinsic or
    // fragment rows can elide per-element NodeCleanup registrations.
    const elideSlotCleanup =
      stableRow && !(isJSXElement(rowRoot) && isComponentElement(rowRoot));
    const hasCustomKey = listKey !== null || this.options.namedMapCallbackKeys.has(expression);
    // Only explicitly keyed rows can move between positions, so only those
    // callbacks need a reactive index accessor. Imported callback companions
    // carry their key selector in the calling module, so their index usage is
    // not visible here and must conservatively receive a reactive index.
    const trackIndex = hasCustomKey && (
      !isFunctionLike(callbackSource) ||
      (() => {
        const indexName = this.getForIndexName(callbackSource.params[1]);
        return indexName !== null && (
          listKey
            ? this.referencesIdentifierOutsideKeyAttribute(
                callbackSource.body,
                indexName,
                listKey.attribute,
              )
            : this.referencesIdentifier(callbackSource.body, indexName)
        );
      })()
    );
    // Ordinary callbacks receive a reactive item accessor. A direct component
    // callback such as items.map(Row) receives the original props object and
    // is recreated at its position when that object is replaced.
    const directComponentPropertyName = isMemberExpression(callbackSource)
      ? isIdentifier(callbackSource.property)
        ? callbackSource.property.name
        : isLiteralString(callbackSource.property)
          ? callbackSource.property.value
          : null
      : null;
    const isDirectComponentCallback =
      (isIdentifier(callbackSource) && isComponentName(callbackSource.name)) ||
      (directComponentPropertyName !== null && isComponentName(directComponentPropertyName));
    const trackItem = isDirectComponentCallback ||
      (!isFunctionLike(callbackSource) ||
        this.isSupportedForItemParameter(callbackSource.params[0]));
    const trackRawItem = !isFunctionLike(callbackSource) || !!callbackSource.params[0];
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

      if (isDirectComponentCallback) {
        const item = this.options.generateUidIdentifier("item");
        const props = callExpression(this.options.getRuntimeHelper("$forItemProps"), [
          cloneNode(item),
        ]);
        transformedCallback = arrowFunctionExpression(
          [item],
          callExpression(transformedCallback, [props]),
        );
      }
    } else {
      if (!isArrowFunctionExpression(callback) && !isFunctionExpression(callback)) {
        this.options.throwLocatedError(callback, "Vynn `$for` requires a function callback.");
      }

      transformedCallback = this.withForCallback(callback.params, () => {
        if (trackItem) {
          setNodeProperty(
            callback,
            "body",
            this.transformForCallbackItemParameter(callback.params, callback.body),
          );
        }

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

    // A lifecycle-safe JSX element or fragment can be owned directly. Its
    // compiled bindings read the row item accessor without a second $nodes
    // range, marker nodes, or a row-level render computation.
    args.push(booleanLiteral(stableRow));
    args.push(booleanLiteral(trackIndex));
    args.push(booleanLiteral(trackItem));
    args.push(booleanLiteral(trackRawItem));
    args.push(booleanLiteral(elideSlotCleanup));

    const result = callExpression(this.options.getRuntimeHelper("$for"), args);
    this.options.generatedForExpressions.add(result);
    return result;
  }


}
