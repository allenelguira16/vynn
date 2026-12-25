import type { Node } from "../ast.ts";

import {
  cloneNode,
  getNodeProperty,
  getVisitorKeys,
  inheritSourceLocation,
  isArrayPattern,
  isAssignmentPattern,
  isBlockStatement,
  isFunctionLike,
  isIdentifier,
  isMemberExpression,
  isNode,
  isNodeArray,
  isObjectPattern,
  isRestElement,
  isType,
  isUpdateExpression,
  isVariableDeclaration,
  setNodeProperty,
} from "../ast.ts";

export type ComponentPropReferenceRewriterOptions = {
  collectBindingNames(node: Node | null | undefined, names?: Set<string>): Set<string>;
  collectDirectBlockBindings(block: Node, names: Set<string>): void;
  collectSwitchBindings(statement: Node, names: Set<string>): void;
  collectFunctionVarBindings(node: Node, names: Set<string>): void;
  isTypeOnlyPropRewriteKey(key: string): boolean;
  forwardedChildrenReferences: WeakSet<object>;
};

/**
 * Handles lexical-scope-aware rewriting of destructured component props.
 * This includes writable binding detection, shadowing, default expressions,
 * computed keys, and references within nested scopes.
 */
export class ComponentPropReferenceRewriter {
  constructor(private readonly options: ComponentPropReferenceRewriterOptions) {}

  private isComponentPropReference(parent: Node | undefined, key: string | undefined): boolean {
    if (!parent || !key) return true;
    if (isMemberExpression(parent) && key === "property" && !parent.computed) return false;
    if (isType(parent, "Property") && key === "key" && !parent.computed) return false;
    if (isType(parent, "MethodDefinition") && key === "key" && !parent.computed) return false;
    if (
      (isType(parent, "LabeledStatement") ||
        isType(parent, "BreakStatement") ||
        isType(parent, "ContinueStatement")) &&
      key === "label"
    )
      return false;
    if (
      isType(parent, "ImportSpecifier") ||
      isType(parent, "ExportSpecifier") ||
      isType(parent, "MetaProperty")
    )
      return false;
    return true;
  }

  /** Rewrite default expressions and computed keys inside a binding pattern. */
  private rewriteComponentPropPatternExpressions(
    pattern: Node,
    replacements: Map<string, Node>,
    shadowed: Set<string>,
  ): Node {
    if (isAssignmentPattern(pattern)) {
      setNodeProperty(
        pattern,
        "left",
        this.rewriteComponentPropPatternExpressions(pattern.left, replacements, shadowed),
      );
      setNodeProperty(
        pattern,
        "right",
        this.rewriteComponentPropReferences(pattern.right, replacements, shadowed),
      );
      return pattern;
    }
    if (isRestElement(pattern)) {
      setNodeProperty(
        pattern,
        "argument",
        this.rewriteComponentPropPatternExpressions(pattern.argument, replacements, shadowed),
      );
      return pattern;
    }
    if (isArrayPattern(pattern)) {
      setNodeProperty(
        pattern,
        "elements",
        pattern.elements.map((element: Node | null) =>
          element
            ? this.rewriteComponentPropPatternExpressions(element, replacements, shadowed)
            : null,
        ),
      );
      return pattern;
    }
    if (isObjectPattern(pattern)) {
      for (const property of pattern.properties) {
        if (isRestElement(property)) {
          this.rewriteComponentPropPatternExpressions(property, replacements, shadowed);
          continue;
        }
        if (!isType(property, "Property")) continue;
        if (property.computed) {
          setNodeProperty(
            property,
            "key",
            this.rewriteComponentPropReferences(
              property.key,
              replacements,
              shadowed,
              property,
              "key",
            ),
          );
        }
        setNodeProperty(
          property,
          "value",
          this.rewriteComponentPropPatternExpressions(property.value, replacements, shadowed),
        );
      }
    }
    return pattern;
  }

  /** Find writes to prop bindings before rewriting reads to props.property. */
  collectWritableComponentPropReferences(
    node: Node,
    propNames: Set<string>,
    writes: Set<string>,
    shadowed: Set<string>,
    writeTarget = false,
  ): void {
    if (!isNode(node)) return;

    if (isIdentifier(node)) {
      if (writeTarget && propNames.has(node.name) && !shadowed.has(node.name))
        writes.add(node.name);
      return;
    }

    if (isFunctionLike(node)) {
      // Parameter initializers execute in the parameter environment, before
      // body-scoped var bindings are created.
      const parameterScope = new Set(shadowed);
      if (node.id && isIdentifier(node.id)) parameterScope.add(node.id.name);
      for (const parameter of node.params ?? [])
        this.options.collectBindingNames(parameter, parameterScope);
      for (const parameter of node.params ?? [])
        this.collectWritablePatternExpressions(parameter, propNames, writes, parameterScope);

      const local = new Set(parameterScope);
      if (isBlockStatement(node.body)) {
        this.options.collectDirectBlockBindings(node.body, local);
        this.options.collectFunctionVarBindings(node.body, local);
      }
      if (isNode(node.body))
        this.collectWritableComponentPropReferences(node.body, propNames, writes, local);
      return;
    }

    if (isBlockStatement(node)) {
      const local = new Set(shadowed);
      this.options.collectDirectBlockBindings(node, local);
      node.body.forEach((statement: Node) =>
        this.collectWritableComponentPropReferences(statement, propNames, writes, local),
      );
      return;
    }

    if (isType(node, "AssignmentExpression")) {
      this.collectWritableComponentPropReferences(node.left, propNames, writes, shadowed, true);
      this.collectWritableComponentPropReferences(node.right, propNames, writes, shadowed);
      return;
    }
    if (isUpdateExpression(node)) {
      this.collectWritableComponentPropReferences(node.argument, propNames, writes, shadowed, true);
      return;
    }

    if (
      isType(node, "ForStatement") ||
      isType(node, "ForInStatement") ||
      isType(node, "ForOfStatement")
    ) {
      const local = new Set(shadowed);
      const binding = getNodeProperty(node, "init") ?? getNodeProperty(node, "left");
      const isDeclaration = isVariableDeclaration(binding);
      if (isDeclaration && binding.kind !== "var") {
        for (const declaration of binding.declarations)
          this.options.collectBindingNames(declaration.id, local);
      }
      for (const key of getVisitorKeys(node)) {
        const value = getNodeProperty(node, key);
        if (key === "left" && isDeclaration) {
          if (isVariableDeclaration(value)) {
            for (const declaration of value.declarations) {
              if (declaration.init)
                this.collectWritableComponentPropReferences(
                  declaration.init,
                  propNames,
                  writes,
                  local,
                );
            }
          }
          continue;
        }
        if (isNodeArray(value)) {
          for (const child of value)
            if (isNode(child))
              this.collectWritableComponentPropReferences(
                child,
                propNames,
                writes,
                local,
                key === "left",
              );
        } else if (isNode(value)) {
          this.collectWritableComponentPropReferences(
            value,
            propNames,
            writes,
            local,
            key === "left",
          );
        }
      }
      return;
    }

    if (isType(node, "VariableDeclarator")) {
      if (node.init)
        this.collectWritableComponentPropReferences(node.init, propNames, writes, shadowed);
      return;
    }

    if (isType(node, "CatchClause")) {
      const local = new Set(shadowed);
      if (node.param) this.options.collectBindingNames(node.param, local);
      if (node.body)
        this.collectWritableComponentPropReferences(node.body, propNames, writes, local);
      return;
    }

    if (isType(node, "SwitchStatement")) {
      // The discriminant runs outside the switch's lexical case scope.
      this.collectWritableComponentPropReferences(node.discriminant, propNames, writes, shadowed);
      const local = new Set(shadowed);
      this.options.collectSwitchBindings(node, local);
      for (const switchCase of node.cases) {
        if (switchCase.test)
          this.collectWritableComponentPropReferences(switchCase.test, propNames, writes, local);
        for (const statement of switchCase.consequent)
          this.collectWritableComponentPropReferences(statement, propNames, writes, local);
      }
      return;
    }

    if (isType(node, "Property")) {
      if (node.computed)
        this.collectWritableComponentPropReferences(node.key, propNames, writes, shadowed);
      this.collectWritableComponentPropReferences(
        node.value,
        propNames,
        writes,
        shadowed,
        writeTarget,
      );
      return;
    }
    if (isType(node, "MemberExpression") && writeTarget) {
      // `value.field = x` mutates the referenced object, not the value binding.
      this.collectWritableComponentPropReferences(node.object, propNames, writes, shadowed);
      if (node.computed)
        this.collectWritableComponentPropReferences(node.property, propNames, writes, shadowed);
      return;
    }
    if (writeTarget && isType(node, "ObjectPattern")) {
      for (const property of node.properties)
        this.collectWritableComponentPropReferences(property, propNames, writes, shadowed, true);
      return;
    }
    if (writeTarget && isArrayPattern(node)) {
      for (const element of node.elements as Array<Node | null>)
        if (element)
          this.collectWritableComponentPropReferences(element, propNames, writes, shadowed, true);
      return;
    }
    if (writeTarget && isRestElement(node)) {
      this.collectWritableComponentPropReferences(node.argument, propNames, writes, shadowed, true);
      return;
    }
    if (writeTarget && isAssignmentPattern(node)) {
      this.collectWritableComponentPropReferences(node.left, propNames, writes, shadowed, true);
      this.collectWritableComponentPropReferences(node.right, propNames, writes, shadowed);
      return;
    }

    for (const key of getVisitorKeys(node)) {
      if (this.options.isTypeOnlyPropRewriteKey(key)) continue;
      const value = getNodeProperty(node, key);
      if (isNodeArray(value)) {
        for (const child of value)
          if (isNode(child))
            this.collectWritableComponentPropReferences(child, propNames, writes, shadowed);
      } else if (isNode(value)) {
        this.collectWritableComponentPropReferences(value, propNames, writes, shadowed);
      }
    }
  }

  private collectWritablePatternExpressions(
    pattern: Node,
    propNames: Set<string>,
    writes: Set<string>,
    shadowed: Set<string>,
  ): void {
    if (isAssignmentPattern(pattern)) {
      this.collectWritableComponentPropReferences(pattern.right, propNames, writes, shadowed);
      this.collectWritablePatternExpressions(pattern.left, propNames, writes, shadowed);
    } else if (isRestElement(pattern)) {
      this.collectWritablePatternExpressions(pattern.argument, propNames, writes, shadowed);
    } else if (isArrayPattern(pattern)) {
      for (const element of pattern.elements as Array<Node | null>)
        if (element) this.collectWritablePatternExpressions(element, propNames, writes, shadowed);
    } else if (isObjectPattern(pattern)) {
      for (const property of pattern.properties) {
        if (isRestElement(property)) {
          this.collectWritablePatternExpressions(property, propNames, writes, shadowed);
        } else if (isType(property, "Property")) {
          if (property.computed)
            this.collectWritableComponentPropReferences(property.key, propNames, writes, shadowed);
          this.collectWritablePatternExpressions(property.value, propNames, writes, shadowed);
        }
      }
    }
  }

  /** Rewrite references only; declaration/binding identifiers stay untouched. */
  rewriteComponentPropReferences(
    node: Node,
    replacements: Map<string, Node>,
    shadowed: Set<string>,
    parent?: Node,
    parentKey?: string,
  ): Node {
    if (!isNode(node)) return node;

    if (isIdentifier(node)) {
      const replacement = replacements.get(node.name);
      if (
        replacement &&
        !shadowed.has(node.name) &&
        this.isComponentPropReference(parent, parentKey)
      ) {
        if (parent && isType(parent, "Property") && parentKey === "value" && parent.shorthand)
          setNodeProperty(parent, "shorthand", false);

        const rewritten = inheritSourceLocation(cloneNode(replacement), node);
        if (this.options.forwardedChildrenReferences.has(replacement)) {
          this.options.forwardedChildrenReferences.add(rewritten);
        }
        return rewritten;
      }
      return node;
    }

    if (isFunctionLike(node)) {
      const parameterScope = new Set(shadowed);
      if (node.id && isIdentifier(node.id)) parameterScope.add(node.id.name);
      for (const parameter of node.params ?? [])
        this.options.collectBindingNames(parameter, parameterScope);
      for (const parameter of node.params ?? [])
        this.rewriteComponentPropPatternExpressions(parameter, replacements, parameterScope);

      const local = new Set(parameterScope);
      if (isBlockStatement(node.body)) {
        this.options.collectDirectBlockBindings(node.body, local);
        this.options.collectFunctionVarBindings(node.body, local);
      }

      for (const key of getVisitorKeys(node)) {
        if (key === "id" || key === "params" || this.options.isTypeOnlyPropRewriteKey(key))
          continue;
        const value = getNodeProperty(node, key);
        if (isNodeArray(value)) {
          setNodeProperty(
            node,
            key,
            value.map((child) =>
              isNode(child)
                ? this.rewriteComponentPropReferences(child, replacements, local, node, key)
                : child,
            ),
          );
        } else if (isNode(value)) {
          setNodeProperty(
            node,
            key,
            this.rewriteComponentPropReferences(value, replacements, local, node, key),
          );
        }
      }
      return node;
    }

    if (isType(node, "VariableDeclarator")) {
      if (isNode(node.init))
        setNodeProperty(
          node,
          "init",
          this.rewriteComponentPropReferences(node.init, replacements, shadowed, node, "init"),
        );
      return node;
    }

    if (isType(node, "Property")) {
      if (node.computed && isNode(node.key))
        setNodeProperty(
          node,
          "key",
          this.rewriteComponentPropReferences(node.key, replacements, shadowed, node, "key"),
        );
      const oldValue = node.value;
      if (isNode(oldValue))
        setNodeProperty(
          node,
          "value",
          this.rewriteComponentPropReferences(oldValue, replacements, shadowed, node, "value"),
        );
      if (node.shorthand && node.value !== oldValue)
        setNodeProperty(node, "shorthand", false);
      return node;
    }

    if (isBlockStatement(node)) {
      const local = new Set(shadowed);
      this.options.collectDirectBlockBindings(node, local);
      setNodeProperty(
        node,
        "body",
        node.body.map((statement: Node) =>
          this.rewriteComponentPropReferences(statement, replacements, local, node, "body"),
        ),
      );
      return node;
    }

    if (isType(node, "CatchClause")) {
      const local = new Set(shadowed);
      if (node.param) this.options.collectBindingNames(node.param, local);
      if (isNode(node.body))
        setNodeProperty(
          node,
          "body",
          this.rewriteComponentPropReferences(node.body, replacements, local, node, "body"),
        );
      return node;
    }

    if (isType(node, "SwitchStatement")) {
      setNodeProperty(
        node,
        "discriminant",
        this.rewriteComponentPropReferences(
          node.discriminant,
          replacements,
          shadowed,
          node,
          "discriminant",
        ),
      );
      const local = new Set(shadowed);
      this.options.collectSwitchBindings(node, local);
      setNodeProperty(
        node,
        "cases",
        node.cases.map((switchCase: Node) =>
          this.rewriteComponentPropReferences(switchCase, replacements, local, node, "cases"),
        ),
      );
      return node;
    }

    if (isType(node, "ClassDeclaration") || isType(node, "ClassExpression")) {
      const local = new Set(shadowed);
      if (node.id && isIdentifier(node.id)) local.add(node.id.name);
      for (const key of getVisitorKeys(node)) {
        if (key === "id" || this.options.isTypeOnlyPropRewriteKey(key)) continue;
        const value = getNodeProperty(node, key);
        if (isNodeArray(value)) {
          setNodeProperty(
            node,
            key,
            value.map((child) =>
              isNode(child)
                ? this.rewriteComponentPropReferences(child, replacements, local, node, key)
                : child,
            ),
          );
        } else if (isNode(value)) {
          setNodeProperty(
            node,
            key,
            this.rewriteComponentPropReferences(value, replacements, local, node, key),
          );
        }
      }
      return node;
    }

    if (
      isType(node, "ForStatement") ||
      isType(node, "ForInStatement") ||
      isType(node, "ForOfStatement")
    ) {
      const local = new Set(shadowed);
      const binding = getNodeProperty(node, "init") ?? getNodeProperty(node, "left");
      if (isVariableDeclaration(binding) && binding.kind !== "var") {
        for (const declaration of binding.declarations)
          this.options.collectBindingNames(declaration.id, local);
      }
      for (const key of getVisitorKeys(node)) {
        if (this.options.isTypeOnlyPropRewriteKey(key)) continue;
        const value = getNodeProperty(node, key);
        if (isNodeArray(value)) {
          setNodeProperty(
            node,
            key,
            value.map((child) =>
              isNode(child)
                ? this.rewriteComponentPropReferences(child, replacements, local, node, key)
                : child,
            ),
          );
        } else if (isNode(value)) {
          setNodeProperty(
            node,
            key,
            this.rewriteComponentPropReferences(value, replacements, local, node, key),
          );
        }
      }
      return node;
    }

    for (const key of getVisitorKeys(node)) {
      if (
        this.options.isTypeOnlyPropRewriteKey(key) ||
        ((isType(node, "LabeledStatement") ||
          isType(node, "BreakStatement") ||
          isType(node, "ContinueStatement")) &&
          key === "label") ||
        ((isType(node, "ImportSpecifier") || isType(node, "ExportSpecifier")) &&
          (key === "local" || key === "imported" || key === "exported"))
      )
        continue;

      const value = getNodeProperty(node, key);
      if (isNodeArray(value)) {
        setNodeProperty(
          node,
          key,
          value.map((child) =>
            isNode(child)
              ? this.rewriteComponentPropReferences(child, replacements, shadowed, node, key)
              : child,
          ),
        );
      } else if (isNode(value)) {
        setNodeProperty(
          node,
          key,
          this.rewriteComponentPropReferences(value, replacements, shadowed, node, key),
        );
      }
    }
    return node;
  }
}
