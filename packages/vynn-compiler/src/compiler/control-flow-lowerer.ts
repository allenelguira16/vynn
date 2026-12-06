import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";
import {
  arrowFunctionExpression,
  binaryExpression,
  blockStatement,
  booleanLiteral,
  callExpression,
  cloneNode,
  conditionalExpression,
  isCallExpression,
  isIdentifier,
  isType,
  returnStatement,
  stringLiteral,
  unaryExpression,
  variableDeclaration,
  variableDeclarator,
  voidZero,
} from "../ast.ts";

export type ControlFlowHelperName = "$for" | "$if" | "$nodes";

export type ControlFlowLowererOptions = {
  generatedIfExpressions: WeakSet<object>;
  getRuntimeHelper(name: ControlFlowHelperName): NodeOfType<"Identifier">;
  getRegisteredRuntimeHelper(name: ControlFlowHelperName): NodeOfType<"Identifier"> | undefined;
  generateUidIdentifier(hint: string): NodeOfType<"Identifier">;
  containsJSX(node: Node | null | undefined): boolean;
};

/**
 * Emits compiler-managed dynamic ranges, conditional branches, and runtime
 * helper recognition. The component/list passes decide when to invoke these
 * primitives; this pass owns their generated expression shape.
 */
export class ControlFlowLowerer {
  constructor(private readonly options: ControlFlowLowererOptions) {}

  isRuntimeHelperCall(expression: Node, name: ControlFlowHelperName): boolean {
    const helper = this.options.getRegisteredRuntimeHelper(name);
    return (
      !!helper &&
      isCallExpression(expression) &&
      isIdentifier(expression.callee) &&
      expression.callee.name === helper.name
    );
  }

  isForExpression(expression: Node): boolean {
    return this.isRuntimeHelperCall(expression, "$for");
  }

  isIfExpression(expression: Node): boolean {
    return this.isRuntimeHelperCall(expression, "$if");
  }

  isNodesExpression(expression: Node): boolean {
    return this.isRuntimeHelperCall(expression, "$nodes");
  }

  createDynamicExpression(expression: ExpressionNode): ExpressionNode {
    return callExpression(this.options.getRuntimeHelper("$nodes"), [
      arrowFunctionExpression([], expression),
    ]);
  }

  createRenderableDynamicExpression(expression: ExpressionNode): ExpressionNode {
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

    return callExpression(this.options.getRuntimeHelper("$nodes"), [
      arrowFunctionExpression([], body),
    ]);
  }

  createIfExpression(
    test: ExpressionNode,
    consequent: ExpressionNode,
    alternate: ExpressionNode | null = null,
    consequentSource: ExpressionNode = consequent,
    alternateSource: ExpressionNode = alternate ?? voidZero(),
  ): ExpressionNode {
    const createBranch = (
      expression: ExpressionNode,
      source: ExpressionNode,
    ): ExpressionNode => {
      if (
        this.isForExpression(expression) ||
        this.isIfExpression(expression) ||
        this.isNodesExpression(expression) ||
        this.options.containsJSX(source)
      ) {
        return expression;
      }

      if (isType(source, "Literal")) {
        if (typeof source.value === "string" || typeof source.value === "number") {
          return stringLiteral(String(source.value));
        }

        if (typeof source.value === "boolean") {
          return booleanLiteral(false);
        }

        if (source.value === null) {
          return expression;
        }
      }

      return this.createDynamicExpression(expression);
    };

    const args = [
      arrowFunctionExpression([], test),
      arrowFunctionExpression([], createBranch(consequent, consequentSource)),
    ];

    if (alternate !== null) {
      args.push(arrowFunctionExpression([], createBranch(alternate, alternateSource)));
    }

    const result = callExpression(this.options.getRuntimeHelper("$if"), args);
    this.options.generatedIfExpressions.add(result);
    return result;
  }
}
