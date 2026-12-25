import type { Node, NodeOfType } from "../ast.ts";
import {
  arrowFunctionExpression,
  binaryExpression,
  blockStatement,
  callExpression,
  cloneNode,
  conditionalExpression,
  generatedNode,
  getNodeProperty,
  identifier,
  inheritSourceLocation,
  isArrayPattern,
  isAssignmentPattern,
  isBlockStatement,
  isExpressionStatement,
  isIdentifier,
  isNode,
  isObjectPattern,
  isRestElement,
  isType,
  memberExpression,
  objectProperty,
  returnStatement,
  setNodeProperty,
  variableDeclaration,
  variableDeclarator,
  voidZero,
} from "../ast.ts";

type ComponentPropAccessStep = {
  key: Node;
  computed: boolean;
  fallback?: Node;
};

export type ComponentPropsOptions = {
  allowAdditionalParameters?: boolean;
  stateItem?: boolean;
};

export type ComponentPropsLowererOptions = {
  usedNames: Set<string>;
  generateUidIdentifier(hint: string): NodeOfType<"Identifier">;
  getRuntimeHelper(name: "$cache"): NodeOfType<"Identifier">;
  collectBindingNames(node: Node | null | undefined, names?: Set<string>): Set<string>;
  collectDirectBlockBindings(block: Node, names: Set<string>): void;
  collectFunctionVarBindings(node: Node, names: Set<string>): void;
  collectWritableComponentPropReferences(
    node: Node,
    names: Set<string>,
    writes: Set<string>,
    shadowed: Set<string>,
  ): void;
  rewriteComponentPropReferences(
    node: Node,
    replacements: Map<string, Node>,
    shadowed: Set<string>,
  ): Node;
  forwardedChildrenReferences: WeakSet<object>;
};

/**
 * Lowers destructured component props into lazy accessors and local bindings.
 * Lexical-scope analysis and reference rewriting are delegated to the
 * component-prop reference pass.
 */
export class ComponentPropsLowerer {
  constructor(private readonly options: ComponentPropsLowererOptions) {}

  isSupportedComponentPropPattern(pattern: Node): boolean {
    if (isIdentifier(pattern)) return true;
    if (isAssignmentPattern(pattern)) return this.isSupportedComponentPropPattern(pattern.left);
    if (isRestElement(pattern)) return isIdentifier(pattern.argument);
    if (!isObjectPattern(pattern)) return false;
    return pattern.properties.every((property) => {
      if (isRestElement(property)) return isIdentifier(property.argument);
      return isType(property, "Property") && this.isSupportedComponentPropPattern(property.value);
    });
  }

  /**
   * Rewrite destructured component props to property access on a single props
   * parameter. Lazy accessors are generated only where destructuring semantics
   * need state (defaults, computed keys, and object rest).
   */
  transformComponentPropsParameter(
    params: Node[],
    body: Node,
    options: { allowAdditionalParameters?: boolean; stateItem?: boolean } = {},
  ): Node {
    const parameter = params[0];
    if (!parameter) return body;

    const hasDefault = isAssignmentPattern(parameter);
    const pattern = hasDefault ? parameter.left : parameter;
    if (!isObjectPattern(pattern) || !this.isSupportedComponentPropPattern(pattern)) return body;

    // Vynn components receive a single props object. If a function declares
    // later positional parameters, keep native destructuring so parameter
    // initializers can still reference the original parameter bindings.
    if (params.length > 1 && !options.allowAdditionalParameters) return body;

    const propsName = this.options.usedNames.has("props")
      ? this.options.generateUidIdentifier("props").name
      : "props";
    this.options.usedNames.add(propsName);

    const directBindings = new Set<string>();
    if (isBlockStatement(body)) this.options.collectDirectBlockBindings(body, directBindings);
    const patternBindings = this.options.collectBindingNames(pattern);
    if ([...patternBindings].some((name) => directBindings.has(name))) {
      // A parameter and a direct lexical declaration with the same name is
      // invalid JavaScript. Keep the source pattern untouched if Oxc has not
      // reported that semantic error instead of generating a different scope.
      return body;
    }

    const props = identifier(propsName);
    const propSource = options.stateItem
      ? memberExpression(cloneNode(props), identifier("value"))
      : props;
    const replacements = new Map<string, Node>();
    const prologue: NodeOfType<"VariableDeclaration">[] = [];
    if (
      !this.collectComponentPropBindings(
        pattern,
        propSource,
        replacements,
        prologue,
        !options.stateItem && !options.allowAdditionalParameters,
      )
    )
      return body;

    const functionVars = new Set<string>();
    if (isBlockStatement(body)) this.options.collectFunctionVarBindings(body, functionVars);

    const shadowed = new Set<string>(directBindings);
    for (const name of functionVars) shadowed.add(name);

    // Parameter bindings are mutable local bindings in JavaScript. If a prop
    // binding is written, keep that binding local instead of turning e.g.
    // `count++` into `props.count++`.
    const writes = new Set<string>();
    this.options.collectWritableComponentPropReferences(
      body,
      new Set(replacements.keys()),
      writes,
      shadowed,
    );
    const localBindings = new Set<string>(writes);
    for (const name of functionVars) {
      if (replacements.has(name)) localBindings.add(name);
    }

    const localDeclarations: NodeOfType<"VariableDeclaration">[] = [];
    for (const name of localBindings) {
      const access = replacements.get(name);
      if (!access) continue;
      localDeclarations.push(
        variableDeclaration(functionVars.has(name) ? "var" : "let", [
          variableDeclarator(identifier(name), cloneNode(access)),
        ]),
      );
      replacements.delete(name);
    }
    // Accessor declarations must precede locals that read those accessors.
    prologue.push(...localDeclarations);

    if (isBlockStatement(body)) {
      setNodeProperty(
        body,
        "body",
        body.body.map((statement: Node) =>
          this.options.rewriteComponentPropReferences(statement, replacements, shadowed),
        ),
      );
    } else {
      body = this.options.rewriteComponentPropReferences(body, replacements, shadowed);
    }

    // Keep the original TS annotation on the replacement props identifier.
    for (const key of ["typeAnnotation", "optional", "decorators"]) {
      const value = getNodeProperty(pattern, key) ?? getNodeProperty(parameter, key);
      if (value !== undefined)
        setNodeProperty(props, key, isNode(value) ? cloneNode(value) : value);
    }

    params[0] = hasDefault
      ? inheritSourceLocation(
          generatedNode({ type: "AssignmentPattern", left: props, right: parameter.right }),
          parameter,
        )
      : inheritSourceLocation(props, parameter);

    if (prologue.length === 0) return body;

    if (isBlockStatement(body)) {
      let insertionIndex = 0;
      // Directives must stay at the start of a function body.
      while (insertionIndex < body.body.length) {
        const statement = body.body[insertionIndex];
        if (
          !isExpressionStatement(statement) ||
          !isType(statement.expression, "Literal") ||
          typeof statement.expression.value !== "string"
        )
          break;
        insertionIndex++;
      }
      body.body.splice(insertionIndex, 0, ...prologue);
      return body;
    }

    // An expression-bodied arrow needs a block when generated lazy accessors
    // or mutable local bindings are required.
    return blockStatement([...prologue, returnStatement(body)]);
  }

  /** Build replacement expressions for bindings introduced by a props pattern. */
  private collectComponentPropBindings(
    pattern: Node,
    access: Node,
    replacements: Map<string, Node>,
    prologue: NodeOfType<"VariableDeclaration">[],
    markForwardedChildren: boolean,
  ): boolean {
    return this.collectComponentPropBindingsAtPath(
      pattern,
      access,
      [],
      replacements,
      prologue,
      markForwardedChildren,
    );
  }

  private collectComponentPropBindingsAtPath(
    pattern: Node,
    baseAccess: Node,
    path: ComponentPropAccessStep[],
    replacements: Map<string, Node>,
    prologue: NodeOfType<"VariableDeclaration">[],
    markForwardedChildren: boolean,
  ): boolean {
    if (isIdentifier(pattern)) {
      const capitalized = pattern.name.charAt(0).toUpperCase() + pattern.name.slice(1);
      const access = this.createComponentPropPathAccess(
        baseAccess,
        path,
        prologue,
        `get${capitalized}`,
      );
      const step = path[0];
      const isDirectChildrenProp =
        markForwardedChildren &&
        path.length === 1 &&
        step !== undefined &&
        ((isIdentifier(step.key) && step.key.name === "children") ||
          (isType(step.key, "Literal") && step.key.value === "children"));

      if (isDirectChildrenProp) this.options.forwardedChildrenReferences.add(access);
      replacements.set(pattern.name, access);

      return true;
    }

    if (isAssignmentPattern(pattern)) {
      if (path.length === 0) return false;

      const fallbackExpression = this.options.rewriteComponentPropReferences(
        cloneNode(pattern.right),
        replacements,
        new Set(),
      );

      const fallback = this.createCachedFallbackGetter(
        fallbackExpression,
        prologue,
        "propDefaultFallback",
      );

      const nextPath = path.slice();
      const lastIndex = nextPath.length - 1;

      nextPath[lastIndex] = {
        ...nextPath[lastIndex],
        fallback,
      };

      return this.collectComponentPropBindingsAtPath(
        pattern.left,
        baseAccess,
        nextPath,
        replacements,
        prologue,
        markForwardedChildren,
      );
    }

    if (isObjectPattern(pattern)) {
      for (let index = 0; index < pattern.properties.length; index++) {
        const property = pattern.properties[index] as Node;

        if (isRestElement(property)) {
          const restSource = this.createComponentPropPathAccess(
            baseAccess,
            path,
            prologue,
            "getRestSource",
          );

          const restExpression = this.createComponentObjectRest(
            restSource,
            pattern.properties.slice(0, index),
            replacements,
          );

          const restAccess = this.createCachedExpressionAccess(
            restExpression,
            prologue,
            "propRest",
          );

          if (
            !this.collectComponentPropBindingsAtPath(
              property.argument,
              restAccess,
              [],
              replacements,
              prologue,
              false,
            )
          ) {
            return false;
          }

          continue;
        }

        if (!isType(property, "Property") || !property.value) {
          return false;
        }

        let key: Node = cloneNode(property.key);
        const computed = !!property.computed;

        if (computed && !isType(key, "Literal")) {
          key = this.options.rewriteComponentPropReferences(key, replacements, new Set());

          const cachedKey = this.options.generateUidIdentifier("propKey");

          prologue.push(
            variableDeclaration("const", [variableDeclarator(cloneNode(cachedKey), key)]),
          );

          // Keep the cached key available to object-rest exclusions.
          setNodeProperty(property, "key", cloneNode(cachedKey));
          key = cachedKey;
        }

        const nextPath: ComponentPropAccessStep[] = [
          ...path,
          {
            key: cloneNode(key),
            computed: computed || !isIdentifier(key),
          },
        ];

        if (
          !this.collectComponentPropBindingsAtPath(
            property.value,
            baseAccess,
            nextPath,
            replacements,
            prologue,
            markForwardedChildren,
          )
        ) {
          return false;
        }
      }

      return true;
    }

    // Array patterns retain native iterator-based destructuring semantics.
    if (isArrayPattern(pattern)) return false;

    return false;
  }

  /**
   * Creates a cached fallback factory.
   *
   * The fallback expression itself is evaluated only when its value is needed.
   * Its result is reused by every access to this fallback.
   */
  private createCachedFallbackGetter(
    expression: Node,
    prologue: NodeOfType<"VariableDeclaration">[],
    hint: string,
  ): Node {
    const getter = this.options.generateUidIdentifier(hint);

    prologue.push(
      variableDeclaration("const", [
        variableDeclarator(
          cloneNode(getter),
          callExpression(this.options.getRuntimeHelper("$cache"), [
            arrowFunctionExpression([], expression),
          ]),
        ),
      ]),
    );

    return getter;
  }

  /**
   * Builds the complete property path.
   *
   * Plain paths become ordinary member expressions. If any path segment has a
   * default, create one getter that resolves the entire path from left to right.
   */
  private createComponentPropPathAccess(
    baseAccess: Node,
    path: ComponentPropAccessStep[],
    prologue: NodeOfType<"VariableDeclaration">[],
    hint: string,
  ): Node {
    const hasFallback = path.some((step) => step.fallback !== undefined);

    if (!hasFallback) {
      let access = cloneNode(baseAccess);

      for (const step of path) {
        access = memberExpression(access, cloneNode(step.key), step.computed);
      }

      return access;
    }

    const getter = this.options.generateUidIdentifier(hint);
    const statements: Node[] = [];

    let current = cloneNode(baseAccess);

    for (const step of path) {
      const value = this.options.generateUidIdentifier(`${hint}Value`);

      statements.push(
        variableDeclaration("const", [
          variableDeclarator(
            cloneNode(value),
            memberExpression(cloneNode(current), cloneNode(step.key), step.computed),
          ),
        ]),
      );

      current = cloneNode(value);

      if (step.fallback) {
        const resolved = this.options.generateUidIdentifier(`${hint}Resolved`);

        statements.push(
          variableDeclaration("const", [
            variableDeclarator(
              cloneNode(resolved),
              conditionalExpression(
                binaryExpression("!==", cloneNode(value), voidZero()),
                cloneNode(value),
                callExpression(cloneNode(step.fallback), []),
              ),
            ),
          ]),
        );

        current = cloneNode(resolved);
      }
    }

    statements.push(returnStatement(cloneNode(current)));

    prologue.push(
      variableDeclaration("const", [
        variableDeclarator(
          cloneNode(getter),
          arrowFunctionExpression([], blockStatement(statements)),
        ),
      ]),
    );

    return callExpression(cloneNode(getter), []);
  }

  /**
   * Build a lazy, per-component accessor. When sourceAccess is supplied, the
   * current prop wins whenever defined and the fallback is cached on first use.
   * Without it, the computed value itself is cached on first use (object rest).
   */
  private createCachedExpressionAccess(
    expression: Node,
    prologue: NodeOfType<"VariableDeclaration">[],
    hint: string,
  ): Node {
    const getter = this.options.generateUidIdentifier(`${hint}Getter`);

    prologue.push(
      variableDeclaration("const", [
        variableDeclarator(
          cloneNode(getter),
          callExpression(this.options.getRuntimeHelper("$cache"), [
            arrowFunctionExpression([], expression),
          ]),
        ),
      ]),
    );

    return callExpression(cloneNode(getter), []);
  }

  /** Preserve the object-rest exclusion semantics of the original pattern. */
  private createComponentObjectRest(
    access: Node,
    excludedProperties: Node[],
    replacements: Map<string, Node>,
  ): Node {
    const rest = this.options.generateUidIdentifier("rest");
    const properties: Node[] = [];

    for (const property of excludedProperties) {
      if (!isType(property, "Property")) continue;
      const key = property.computed
        ? this.options.rewriteComponentPropReferences(cloneNode(property.key), replacements, new Set())
        : cloneNode(property.key);
      properties.push(
        objectProperty(key, this.options.generateUidIdentifier("excluded"), {
          computed: !!property.computed,
        }),
      );
    }
    properties.push(generatedNode({ type: "RestElement", argument: cloneNode(rest) }));
    const pattern = generatedNode({ type: "ObjectPattern", properties: [] });
    setNodeProperty(pattern, "properties", properties);
    return callExpression(
      arrowFunctionExpression([pattern], blockStatement([returnStatement(cloneNode(rest))])),
      [cloneNode(access)],
    );
  }


}
