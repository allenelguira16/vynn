import type { ExpressionNode, Node, NodeOfType } from "../ast.ts";
import {
  isComponentElement,
  isExpression,
  isJSXElement,
  isJSXEmptyExpression,
  isJSXExpressionContainer,
  isJSXFragment,
  isJSXText,
  normalizeJSXText,
} from "../ast.ts";

/**
 * Normalized child instruction for a component callsite.
 *
 * The source expression is preserved until code generation. The plan records
 * the semantic kind and whether an earlier value must be materialized before
 * a later host element emits setup statements.
 */
export type ComponentChildPlan =
  | {
      readonly kind: "text";
      readonly value: string;
      readonly source: Node;
      readonly captureBeforeLaterHost: boolean;
    }
  | {
      readonly kind: "expression";
      readonly expression: ExpressionNode;
      readonly source: Node;
      readonly captureBeforeLaterHost: boolean;
    }
  | {
      readonly kind: "component";
      readonly element: NodeOfType<"JSXElement">;
      readonly captureBeforeLaterHost: boolean;
    }
  | {
      readonly kind: "host";
      readonly element: NodeOfType<"JSXElement">;
      readonly captureBeforeLaterHost: boolean;
    }
  | {
      readonly kind: "fragment";
      readonly fragment: NodeOfType<"JSXFragment">;
      readonly captureBeforeLaterHost: boolean;
    };

/**
 * Produces a source-ordered, compiler-only plan for JSX children passed to a
 * component. Children remain deferred until the component reads props.children.
 */
export function createComponentChildrenPlan(
  sourceChildren: readonly Node[],
): ComponentChildPlan[] {
  const captureBeforeLaterHost = new Array<boolean>(sourceChildren.length).fill(false);
  let hasLaterHostElement = false;

  for (let index = sourceChildren.length - 1; index >= 0; index--) {
    captureBeforeLaterHost[index] = hasLaterHostElement;
    const child = sourceChildren[index];
    if (child && isJSXElement(child) && !isComponentElement(child)) {
      hasLaterHostElement = true;
    }
  }

  const plan: ComponentChildPlan[] = [];

  for (let index = 0; index < sourceChildren.length; index++) {
    const source = sourceChildren[index]!;
    const capture = captureBeforeLaterHost[index]!;

    if (isJSXText(source)) {
      const value = normalizeJSXText(source.value);
      if (value) {
        plan.push({
          kind: "text",
          value,
          source,
          captureBeforeLaterHost: capture,
        });
      }
      continue;
    }

    if (isJSXExpressionContainer(source)) {
      const expression = source.expression;
      if (isJSXEmptyExpression(expression) || !isExpression(expression)) continue;

      plan.push({
        kind: "expression",
        expression,
        source,
        captureBeforeLaterHost: capture,
      });
      continue;
    }

    if (isJSXElement(source)) {
      plan.push({
        kind: isComponentElement(source) ? "component" : "host",
        element: source,
        captureBeforeLaterHost: capture,
      });
      continue;
    }

    if (isJSXFragment(source)) {
      plan.push({
        kind: "fragment",
        fragment: source,
        captureBeforeLaterHost: capture,
      });
    }
  }

  return plan;
}
