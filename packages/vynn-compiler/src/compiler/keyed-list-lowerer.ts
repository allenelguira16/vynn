import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";
import { NamedMapCallbackLowerer } from "./named-map-callback-lowerer.ts";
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
  getNodeProperty,
  getVisitorKeys,
  identifier,
  isArrayPattern,
  isArrowFunctionExpression,
  isAssignmentPattern,
  isBlockStatement,
  isCallExpression,
  isComponentElement,
  isExpression,
  isFunctionExpression,
  isFunctionLike,
  isIdentifier,
  isJSXAttribute,
  isJSXElement,
  isJSXEmptyExpression,
  isJSXExpressionContainer,
  isJSXFragment,
  isLiteralString,
  isMemberExpression,
  isNode,
  isNodeArray,
  isObjectPattern,
  isRestElement,
  isReturnStatement,
  isSpreadElement,
  isType,
  memberExpression,
  returnStatement,
  setNodeProperty,
  stringLiteral,
  voidZero,
} from "../ast.ts";

type IdentifierAllocator = {
  nextElement(): NodeOfType<"Identifier">;
};

type ComponentPropsOptions = {
  allowAdditionalParameters?: boolean;
  stateItem?: boolean;
};

export type KeyedListLowererOptions = {
  program: NodeOfType<"Program">;
  jsxKeyAttributes: WeakSet<object>;
  keyedForCallbacks: WeakSet<object>;
  specializedForCallbacks: WeakSet<object>;
  generatedForExpressions: WeakSet<object>;
  generatedForIndexReferences: WeakSet<object>;
  generatedForItemReferences: WeakSet<object>;
  namedMapCallbacks: WeakMap<object, Node>;
  namedMapCallbackKeys: WeakMap<object, Node>;
  namedMapCallbackSources: WeakMap<object, Node>;
  generateUidIdentifier(hint: string): NodeOfType<"Identifier">;
  getRuntimeHelper(name: "$for"): NodeOfType<"Identifier">;
  throwLocatedError(node: Node | null | undefined, message: string): never;
  transformExpression(expression: ExpressionNode, allocator: IdentifierAllocator): ExpressionNode;
  transformBlockStatement(block: NodeOfType<"BlockStatement">, allocator: IdentifierAllocator): NodeOfType<"BlockStatement">;
  transformComponentPropsParameter(params: Node[], body: Node, options?: ComponentPropsOptions): Node;
  isSupportedComponentPropPattern(pattern: Node): boolean;
  isFragmentElement(node: Node): boolean;
  getEventAttribute(name: string): { name: string; capture: boolean } | null;
  isTypeOnlyPropRewriteKey(key: string): boolean;
};

export class KeyedListLowerer {
  private readonly program: NodeOfType<"Program">;
  private readonly jsxKeyAttributes: WeakSet<object>;
  private readonly keyedForCallbacks: WeakSet<object>;
  private readonly specializedForCallbacks: WeakSet<object>;
  private readonly generatedForExpressions: WeakSet<object>;
  private readonly generatedForIndexReferences: WeakSet<object>;
  private readonly generatedForItemReferences: WeakSet<object>;
  private readonly namedMapCallbacks: WeakMap<object, Node>;
  private readonly namedMapCallbackKeys: WeakMap<object, Node>;
  private readonly namedMapCallbackSources: WeakMap<object, Node>;
  private readonly namedMapCallbackLowerer: NamedMapCallbackLowerer;
  private readonly generateUidIdentifier: KeyedListLowererOptions["generateUidIdentifier"];
  private readonly getRuntimeHelper: KeyedListLowererOptions["getRuntimeHelper"];
  private readonly throwLocatedError: KeyedListLowererOptions["throwLocatedError"];
  private readonly transformBlockStatement: KeyedListLowererOptions["transformBlockStatement"];
  private readonly transformComponentPropsParameter: KeyedListLowererOptions["transformComponentPropsParameter"];
  private readonly isSupportedComponentPropPattern: KeyedListLowererOptions["isSupportedComponentPropPattern"];
  private readonly isFragmentElement: KeyedListLowererOptions["isFragmentElement"];
  private readonly getEventAttribute: KeyedListLowererOptions["getEventAttribute"];
  private readonly isTypeOnlyPropRewriteKey: KeyedListLowererOptions["isTypeOnlyPropRewriteKey"];
  private readonly expressionLowerer: { transform: KeyedListLowererOptions["transformExpression"] };
  private activeForIndexNames: string[] = [];
  private activeForItemNames: string[] = [];

  constructor(options: KeyedListLowererOptions) {
    this.program = options.program;
    this.jsxKeyAttributes = options.jsxKeyAttributes;
    this.keyedForCallbacks = options.keyedForCallbacks;
    this.specializedForCallbacks = options.specializedForCallbacks;
    this.generatedForExpressions = options.generatedForExpressions;
    this.generatedForIndexReferences = options.generatedForIndexReferences;
    this.generatedForItemReferences = options.generatedForItemReferences;
    this.namedMapCallbacks = options.namedMapCallbacks;
    this.namedMapCallbackKeys = options.namedMapCallbackKeys;
    this.namedMapCallbackSources = options.namedMapCallbackSources;
    this.generateUidIdentifier = options.generateUidIdentifier;
    this.getRuntimeHelper = options.getRuntimeHelper;
    this.throwLocatedError = options.throwLocatedError;
    this.transformBlockStatement = options.transformBlockStatement;
    this.transformComponentPropsParameter = options.transformComponentPropsParameter;
    this.isSupportedComponentPropPattern = options.isSupportedComponentPropPattern;
    this.isFragmentElement = options.isFragmentElement;
    this.getEventAttribute = options.getEventAttribute;
    this.isTypeOnlyPropRewriteKey = options.isTypeOnlyPropRewriteKey;
    this.expressionLowerer = { transform: options.transformExpression };
    this.namedMapCallbackLowerer = new NamedMapCallbackLowerer({
      program: this.program,
      jsxKeyAttributes: this.jsxKeyAttributes,
      keyedForCallbacks: this.keyedForCallbacks,
      specializedForCallbacks: this.specializedForCallbacks,
      namedMapCallbacks: this.namedMapCallbacks,
      namedMapCallbackKeys: this.namedMapCallbackKeys,
      namedMapCallbackSources: this.namedMapCallbackSources,
      generateUidIdentifier: this.generateUidIdentifier,
      throwLocatedError: this.throwLocatedError,
      collectBindingNames: (node) => this.collectBindingNames(node),
      containsJSXInReturns: (node) => this.containsJSXInReturns(node),
      containsJSX: (node) => this.containsJSX(node),
      isSupportedForItemParameter: (parameter) => this.isSupportedForItemParameter(parameter),
      getMapCallbackKey: (callback) => this.getMapCallbackKey(callback),
      createMapKeySelector: (callback, expression) => this.createMapKeySelector(callback, expression),
    });
  }


  prepareNamedMapCallbacks(): void {
    this.namedMapCallbackLowerer.prepare();
  }

  private getForIndexName(parameter: Node | null | undefined): string | null {
    if (isIdentifier(parameter)) return parameter.name;
    if (isAssignmentPattern(parameter) && isIdentifier(parameter.left)) return parameter.left.name;
    return null;
  }

  private getForItemName(parameter: Node | null | undefined): string | null {
    return isIdentifier(parameter) ? parameter.name : null;
  }

  private isSupportedForItemParameter(parameter: Node | null | undefined): boolean {
    return (
      isIdentifier(parameter) ||
      (isObjectPattern(parameter) && this.isSupportedComponentPropPattern(parameter))
    );
  }

  private createMapKeySelector(callback: Node, expression: ExpressionNode): Node {
    if (!isFunctionLike(callback) || !callback.params[0]) {
      this.throwLocatedError(callback, "A keyed list callback must declare an item parameter.");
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
    body = this.transformComponentPropsParameter(parameters, body, {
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

    if (!this.isSupportedComponentPropPattern(pattern)) {
      this.throwLocatedError(
        pattern,
        "Keyed list callbacks support identifier and object-pattern item parameters.",
      );
    }

    return this.transformComponentPropsParameter(parameters, body, {
      allowAdditionalParameters: true,
      stateItem: true,
    });
  }

  /**
   * Event handlers and refs are attached during callback evaluation rather
   * than through a reactive attribute effect. Keep the normal row range for
   * callbacks that declare either so item replacement can reevaluate them.
   */
  private hasRowLifecycleBindings(node: Node): boolean {
    let found = false;

    const visit = (current: Node): void => {
      if (found) return;

      if (isJSXElement(current)) {
        // Nested components must be reevaluated when a keyed row's item cell
        // changes. Keep those callbacks on the ordinary reactive row range.
        if (isComponentElement(current) && !this.isFragmentElement(current)) {
          found = true;
          return;
        }

        for (const attribute of current.openingElement.attributes) {
          if (!isJSXAttribute(attribute)) continue;

          const name = getJSXAttributeName(attribute.name);
          if (name === "ref" || this.getEventAttribute(name)) {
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
   * Extract a key from one directly returned JSX element. An imported Vynn
   * Fragment is also a valid single logical root; its key belongs to the full
   * sibling range rather than to any one DOM element.
   */
  private getMapCallbackKey(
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
        this.throwLocatedError(attribute, "A list row can only declare one key attribute.");
      }
      keyAttribute = attribute;
    }

    if (!keyAttribute || !isJSXAttribute(keyAttribute)) return null;

    const value = keyAttribute.value;
    if (isJSXExpressionContainer(value)) {
      if (isJSXEmptyExpression(value.expression) || !isExpression(value.expression)) {
        this.throwLocatedError(value, "A list row key must contain an expression.");
      }
      return {
        expression: cloneNode(value.expression) as ExpressionNode,
        attribute: keyAttribute,
      };
    }

    if (isLiteralString(value)) {
      return { expression: stringLiteral(value.value), attribute: keyAttribute };
    }

    this.throwLocatedError(
      keyAttribute,
      "A list row key must be a string literal or a JSX expression.",
    );
  }

  private referencesIdentifier(node: Node, name: string): boolean {
    if (isIdentifier(node) && node.name === name) return true;

    let found = false;
    forEachChild(node, (child) => {
      if (!found && this.referencesIdentifier(child, name)) found = true;
    });
    return found;
  }

  private containsJSXKey(node: Node): boolean {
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

  collectBindingNames(
    node: Node | null | undefined,
    names = new Set<string>(),
  ): Set<string> {
    if (!node) return names;
    if (isIdentifier(node)) {
      names.add(node.name);
      return names;
    }
    if (isRestElement(node)) return this.collectBindingNames(node.argument, names);
    if (isAssignmentPattern(node)) return this.collectBindingNames(node.left, names);
    if (isObjectPattern(node)) {
      for (const property of node.properties) {
        if (isRestElement(property)) this.collectBindingNames(property.argument, names);
        else if (isType(property, "Property")) this.collectBindingNames(property.value, names);
      }
      return names;
    }
    if (isArrayPattern(node)) {
      for (const element of node.elements as Array<Node | null>) {
        if (element) this.collectBindingNames(element, names);
      }
    }
    return names;
  }

  withForCallback<T>(
    parameters: Node[],
    callback: () => T,
    keyed = false,
  ): T {
    const previousIndices = this.activeForIndexNames;
    const previousItems = this.activeForItemNames;
    const shadowed = new Set<string>();
    for (const parameter of parameters) this.collectBindingNames(parameter, shadowed);

    const nextIndices = previousIndices.filter((name) => !shadowed.has(name));
    const nextItems = previousItems.filter((name) => !shadowed.has(name));
    const indexName = this.getForIndexName(parameters[1]);
    const itemName = keyed ? this.getForItemName(parameters[0]) : null;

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
    for (const parameter of parameters) this.collectBindingNames(parameter, shadowed);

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
    this.generatedForItemReferences.add(result);
    return result;
  }

  transformForIndexReference(expression: ExpressionNode): ExpressionNode {
    if (!isIdentifier(expression) || !this.activeForIndexNames.includes(expression.name))
      return expression;
    const result = memberExpression(identifier(expression.name), identifier("value"));
    this.generatedForIndexReferences.add(result);
    return result;
  }

  private containsJSXInReturns(node: Node | null | undefined): boolean {
    if (!node || isFunctionLike(node)) return false;
    if (isReturnStatement(node)) return this.containsJSX(node.argument);

    for (const key of getVisitorKeys(node)) {
      if (this.isTypeOnlyPropRewriteKey(key)) continue;
      const value = getNodeProperty(node, key);

      if (isNodeArray(value)) {
        for (const child of value) {
          if (isNode(child) && this.containsJSXInReturns(child)) return true;
        }
      } else if (isNode(value) && this.containsJSXInReturns(value)) {
        return true;
      }
    }
    return false;
  }

  containsJSX(node: Node | null | undefined): boolean {
    if (!node) return false;
    if (isJSXElement(node) || isJSXFragment(node)) return true;
    if (isCallExpression(node) && this.isJSXMapExpression(node)) return true;
    if (isFunctionLike(node)) return false;
    for (const key of getVisitorKeys(node)) {
      const value = getNodeProperty(node, key);
      if (isNodeArray(value)) {
        for (const child of value) if (isNode(child) && this.containsJSX(child)) return true;
      } else if (isNode(value) && this.containsJSX(value)) return true;
    }
    return false;
  }

  private mapCallbackReturnsJSX(callback: Node): boolean {
    if (!isArrowFunctionExpression(callback) && !isFunctionExpression(callback)) return false;
    if (callback.async || callback.generator) return false;

    return isBlockStatement(callback.body)
      ? this.containsJSXInReturns(callback.body)
      : this.containsJSX(callback.body);
  }

  isJSXMapExpression(expression: Node): boolean {
    if (
      !isCallExpression(expression) ||
      expression.arguments.length < 1 ||
      expression.arguments.some((argument) => isSpreadElement(argument))
    )
      return false;
    const callee = expression.callee;
    if (!isMemberExpression(callee)) return false;
    if (callee.computed) {
      if (!isLiteralString(callee.property) || callee.property.value !== "map") return false;
    } else if (!isIdentifier(callee.property) || callee.property.name !== "map") {
      return false;
    }
    if (this.namedMapCallbacks.has(expression)) return true;

    const callback = expression.arguments[0];
    return isExpression(callback) && this.mapCallbackReturnsJSX(callback);
  }

  createArrayIdentityFor(array: ExpressionNode): ExpressionNode {
    const item = this.generateUidIdentifier("item");
    const result = callExpression(this.getRuntimeHelper("$for"), [
      arrowFunctionExpression([], array),
      arrowFunctionExpression([item], cloneNode(item)),
    ]);
    this.generatedForExpressions.add(result);
    return result;
  }

  createMapFor(
    expression: NodeOfType<"CallExpression">,
    allocator: IdentifierAllocator,
  ): ExpressionNode {
    const callee = expression.callee;
    if (!isMemberExpression(callee)) {
      this.throwLocatedError(expression, "Vynn `$for` requires a `.map()` call.");
    }
    const source = callee.object;
    const callback = expression.arguments[0];
    if (!isExpression(source)) {
      this.throwLocatedError(source, "Vynn `$for` map source must be an expression.");
    }
    if (!isExpression(callback)) {
      this.throwLocatedError(expression, "Vynn `$for` requires a map callback expression.");
    }

    const transformedSource = this.expressionLowerer.transform(source, allocator);

    // Local named callbacks retain their source node so the selector can be
    // generated even though the call site points at a specialized variant.
    const callbackSource = this.namedMapCallbackSources.get(expression) ?? callback;
    const listKey = this.getMapCallbackKey(callbackSource);
    // Determine this before transforming the callback body into runtime calls.
    const stableIntrinsicRow =
      !!listKey &&
      isArrowFunctionExpression(callbackSource) &&
      isJSXElement(callbackSource.body) &&
      !isComponentElement(callbackSource.body) &&
      !this.hasRowLifecycleBindings(callbackSource.body);
    // An omitted map index cannot be observed by the callback. Avoid creating
    // one reactive state cell per row when the callback has only an item arg.
    const trackIndex = !(
      isArrowFunctionExpression(callbackSource) &&
      callbackSource.params.length === 1 &&
      isIdentifier(callbackSource.params[0])
    );
    if (!listKey && isFunctionLike(callbackSource) && this.containsJSXKey(callbackSource)) {
      this.throwLocatedError(
        callbackSource,
        "A list key must be placed on the single JSX element directly returned by the .map() callback. Conditional and multiple roots are not supported yet.",
      );
    }
    const importedKeySelector = this.namedMapCallbackKeys.get(expression);
    let keySelector: Node | undefined = importedKeySelector
      ? cloneNode(importedKeySelector)
      : undefined;

    if (listKey) {
      if (
        !isFunctionLike(callbackSource) ||
        !this.isSupportedForItemParameter(callbackSource.params[0])
      ) {
        this.throwLocatedError(
          callbackSource,
          "Keyed list callbacks support identifier and object-pattern item parameters.",
        );
      }

      this.jsxKeyAttributes.add(listKey.attribute);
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
          [this.expressionLowerer.transform(expression.arguments[1], allocator)],
        );
      }
    } else if (keySelector && expression.arguments.length > 1) {
      const thisArg = expression.arguments[1];
      if (isExpression(thisArg)) {
        const transformedThisArg = this.expressionLowerer.transform(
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
    const namedCallback = this.namedMapCallbacks.get(expression);
    let transformedCallback: Node;

    if (namedCallback) {
      transformedCallback = cloneNode(namedCallback);
    } else {
      if (!isArrowFunctionExpression(callback) && !isFunctionExpression(callback)) {
        this.throwLocatedError(callback, "Vynn `$for` requires a function callback.");
      }

      transformedCallback = this.withForCallback(callback.params, () => {
        if (listKey) {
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
              this.transformBlockStatement(callbackBody, allocator),
            );
          } else if (isExpression(callbackBody)) {
            setNodeProperty(
              callback,
              "body",
              this.expressionLowerer.transform(callbackBody, allocator),
            );
          }
        } else {
          setNodeProperty(callback, "body", this.transformBlockStatement(callback.body, allocator));
        }
        return callback;
      }, listKey !== null);
    }

    if (expression.arguments.length > 1) {
      const thisArg = expression.arguments[1];
      if (isExpression(thisArg)) {
        transformedCallback = callExpression(
          memberExpression(transformedCallback, identifier("bind")),
          [this.expressionLowerer.transform(thisArg, allocator)],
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
    // item state, so the runtime can render the row directly without allocating
    // a second $nodes range, two marker nodes, and an extra render computation.
    args.push(booleanLiteral(stableIntrinsicRow));
    args.push(booleanLiteral(trackIndex));

    const result = callExpression(this.getRuntimeHelper("$for"), args);
    this.generatedForExpressions.add(result);
    return result;
  }

}
