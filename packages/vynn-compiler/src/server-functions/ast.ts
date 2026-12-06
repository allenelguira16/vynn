import { visitorKeys } from "oxc-parser";
import type { AstNode } from "./types.ts";

export function isNode(value: unknown): value is AstNode {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    typeof (value as AstNode).type === "string"
  );
}

export function childrenOf(node: AstNode, visit: (child: AstNode) => void): void {
  const keys = (visitorKeys as Record<string, string[]>)[node.type] ?? [];
  for (const key of keys) {
    const value = node[key];
    if (Array.isArray(value)) {
      for (const child of value) {
        if (isNode(child)) visit(child);
      }
    } else if (isNode(value)) {
      visit(value);
    }
  }
}

export function getDirectiveValue(statement: AstNode): string | undefined {
  if (typeof statement.directive === "string") return statement.directive;
  if (statement.type !== "ExpressionStatement") return undefined;

  const expression = statement.expression as AstNode | undefined;
  if (
    expression &&
    (expression.type === "Literal" || expression.type === "StringLiteral") &&
    typeof expression.value === "string"
  ) {
    return expression.value;
  }

  return undefined;
}

export function getUseServerDirective(fn: AstNode): AstNode | undefined {
  const body = fn.body as AstNode | undefined;
  if (body?.type !== "BlockStatement") return undefined;

  for (const statement of body.body as AstNode[]) {
    const value = getDirectiveValue(statement);
    if (value === "use server") return statement;
    if (value === undefined) break;
  }

  return undefined;
}

export function isFunctionNode(node: AstNode): boolean {
  return (
    node.type === "FunctionDeclaration" ||
    node.type === "FunctionExpression" ||
    node.type === "ArrowFunctionExpression"
  );
}
