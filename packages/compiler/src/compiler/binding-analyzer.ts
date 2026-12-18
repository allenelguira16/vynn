import type { Node } from "../ast.ts";
import {
  forEachChild,
  isBlockStatement,
  isFunctionDeclaration,
  isFunctionLike,
  isIdentifier,
  isNode,
  isType,
  isVariableDeclaration,
  isArrayPattern,
  isAssignmentPattern,
  isObjectPattern,
  isRestElement,
} from "../ast.ts";

/**
 * Shared binding-pattern and lexical-scope collection used by component props,
 * component prop reference rewriting, named map callbacks, and module lowering.
 */
export class BindingAnalyzer {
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

  collectDirectBlockBindings(block: Node, names: Set<string>): void {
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

  collectSwitchBindings(statement: Node, names: Set<string>): void {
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

  collectFunctionVarBindings(node: Node, names: Set<string>): void {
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
