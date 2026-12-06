import type { Node, NodeOfType } from "../ast.ts";
import { ComponentPropReferenceRewriter } from "./component-prop-reference-rewriter.ts";
import {
  arrowFunctionExpression,
  binaryExpression,
  blockStatement,
  callExpression,
  cloneNode,
  conditionalExpression,
  forEachChild,
  generatedNode,
  getNodeProperty,
  identifier,
  inheritSourceLocation,
  isArrayPattern,
  isAssignmentPattern,
  isBlockStatement,
  isExpressionStatement,
  isFunctionDeclaration,
  isFunctionLike,
  isIdentifier,
  isNode,
  isObjectPattern,
  isRestElement,
  isType,
  isVariableDeclaration,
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
};

/**
 * Rewrites destructured component parameters into lazy property access.
 * This pass owns parameter-pattern conversion and lazy accessor generation.
 * Scope-aware rewriting is delegated to ComponentPropReferenceRewriter.
 */
export class ComponentPropsLowerer {
  private readonly usedNames: Set<string>;
  private readonly generateUidIdentifier: ComponentPropsLowererOptions["generateUidIdentifier"];
  private readonly getRuntimeHelper: ComponentPropsLowererOptions["getRuntimeHelper"];
  private readonly referenceRewriter: ComponentPropReferenceRewriter;

  constructor(options: ComponentPropsLowererOptions) {
    this.usedNames = options.usedNames;
    this.generateUidIdentifier = options.generateUidIdentifier;
    this.getRuntimeHelper = options.getRuntimeHelper;
    this.referenceRewriter = new ComponentPropReferenceRewriter({
      collectBindingNames: (node, names) => this.collectBindingNames(node, names),
      collectDirectBlockBindings: (block, names) => this.collectDirectBlockBindings(block, names),
      collectSwitchBindings: (statement, names) => this.collectSwitchBindings(statement, names),
      collectFunctionVarBindings: (node, names) => this.collectFunctionVarBindings(node, names),
      isTypeOnlyPropRewriteKey: (key) => this.isTypeOnlyPropRewriteKey(key),
    });
  }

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
    options: ComponentPropsOptions = {},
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

    const propsName = this.usedNames.has("props")
      ? this.generateUidIdentifier("props").name
      : "props";
    this.usedNames.add(propsName);

    const directBindings = new Set<string>();
    if (isBlockStatement(body)) this.collectDirectBlockBindings(body, directBindings);
    const patternBindings = this.collectBindingNames(pattern);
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
    if (!this.collectComponentPropBindings(pattern, propSource, replacements, prologue)) return body;

    const functionVars = new Set<string>();
    if (isBlockStatement(body)) this.collectFunctionVarBindings(body, functionVars);

    const shadowed = new Set<string>(directBindings);
    for (const name of functionVars) shadowed.add(name);

    // Parameter bindings are mutable local bindings in JavaScript. If a prop
    // binding is written, keep that binding local instead of turning e.g.
    // `count++` into `props.count++`.
    const writes = new Set<string>();
    this.referenceRewriter.collectWritableComponentPropReferences(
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
          this.referenceRewriter.rewriteComponentPropReferences(statement, replacements, shadowed),
        ),
      );
    } else {
      body = this.referenceRewriter.rewriteComponentPropReferences(body, replacements, shadowed);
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
  ): boolean {
    return this.collectComponentPropBindingsAtPath(pattern, access, [], replacements, prologue);
  }

  private collectComponentPropBindingsAtPath(
    pattern: Node,
    baseAccess: Node,
    path: ComponentPropAccessStep[],
    replacements: Map<string, Node>,
    prologue: NodeOfType<"VariableDeclaration">[],
  ): boolean {
    if (isIdentifier(pattern)) {
      const capitalized = pattern.name.charAt(0).toUpperCase() + pattern.name.slice(1);

      replacements.set(
        pattern.name,
        this.createComponentPropPathAccess(baseAccess, path, prologue, `get${capitalized}`),
      );

      return true;
    }

    if (isAssignmentPattern(pattern)) {
      if (path.length === 0) return false;

      const fallbackExpression = this.referenceRewriter.rewriteComponentPropReferences(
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
          key = this.referenceRewriter.rewriteComponentPropReferences(key, replacements, new Set());

          const cachedKey = this.generateUidIdentifier("propKey");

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
    const getter = this.generateUidIdentifier(hint);

    prologue.push(
      variableDeclaration("const", [
        variableDeclarator(
          cloneNode(getter),
          callExpression(this.getRuntimeHelper("$cache"), [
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

    const getter = this.generateUidIdentifier(hint);
    const statements: Node[] = [];

    let current = cloneNode(baseAccess);

    for (const step of path) {
      const value = this.generateUidIdentifier(`${hint}Value`);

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
        const resolved = this.generateUidIdentifier(`${hint}Resolved`);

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
    const getter = this.generateUidIdentifier(`${hint}Getter`);

    prologue.push(
      variableDeclaration("const", [
        variableDeclarator(
          cloneNode(getter),
          callExpression(this.getRuntimeHelper("$cache"), [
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
    const rest = this.generateUidIdentifier("rest");
    const properties: Node[] = [];

    for (const property of excludedProperties) {
      if (!isType(property, "Property")) continue;
      const key = property.computed
        ? this.referenceRewriter.rewriteComponentPropReferences(cloneNode(property.key), replacements, new Set())
        : cloneNode(property.key);
      properties.push(
        objectProperty(key, this.generateUidIdentifier("excluded"), {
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

  private collectBindingNames(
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

  private collectDirectBlockBindings(block: Node, names: Set<string>): void {
    if (!isBlockStatement(block)) return;
    for (const statement of block.body) {
      if (isVariableDeclaration(statement) && statement.kind !== "var") {
        for (const declaration of statement.declarations)
          this.collectBindingNames(declaration.id, names);
      } else if (
        (isFunctionDeclaration(statement) || isType(statement, "ClassDeclaration")) &&
        statement.id &&
        isIdentifier(statement.id)
      ) {
        names.add(statement.id.name);
      }
    }
  }

  private collectSwitchBindings(statement: Node, names: Set<string>): void {
    if (!isType(statement, "SwitchStatement")) return;
    for (const switchCase of statement.cases) {
      for (const child of switchCase.consequent) {
        if (isVariableDeclaration(child) && child.kind !== "var") {
          for (const declaration of child.declarations)
            this.collectBindingNames(declaration.id, names);
        } else if (
          (isFunctionDeclaration(child) || isType(child, "ClassDeclaration")) &&
          child.id &&
          isIdentifier(child.id)
        ) {
          names.add(child.id.name);
        }
      }
    }
  }

  private collectFunctionVarBindings(node: Node, names: Set<string>): void {
    const visit = (current: Node): void => {
      if (!isNode(current) || isFunctionLike(current)) return;
      if (isVariableDeclaration(current) && current.kind === "var") {
        for (const declaration of current.declarations)
          this.collectBindingNames(declaration.id, names);
      }
      forEachChild(current, visit);
    };
    visit(node);
  }

  isTypeOnlyPropRewriteKey(key: string): boolean {
    return (
      key === "typeAnnotation" ||
      key === "returnType" ||
      key === "typeParameters" ||
      key === "typeArguments" ||
      key === "superTypeArguments" ||
      key === "implements" ||
      key === "predicate" ||
      key === "constraint" ||
      key === "defaultType"
    );
  }


}