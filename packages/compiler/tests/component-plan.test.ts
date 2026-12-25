import { describe, expect, it } from "vitest";

import type { Node } from "../src/ast.ts";
import { createComponentChildrenPlan } from "../src/compiler/component-plan.ts";

const jsxText = (value: string) => ({ type: "JSXText", value }) as Node;
const jsxExpression = (name: string) => ({
  type: "JSXExpressionContainer",
  expression: { type: "Identifier", name },
}) as Node;
const jsxElement = (name: string) => ({
  type: "JSXElement",
  openingElement: { name: { type: "JSXIdentifier", name } },
  children: [],
}) as unknown as Node;
const jsxFragment = () => ({
  type: "JSXFragment",
  children: [],
}) as unknown as Node;

describe("compiler component child plan", () => {
  it("normalizes text and preserves authored child order", () => {
    const plan = createComponentChildrenPlan([
      jsxText("\n  before\n  "),
      jsxExpression("value"),
      jsxElement("Child"),
      jsxFragment(),
      jsxText("\n  after\n"),
    ]);

    expect(plan.map((child) => child.kind)).toEqual([
      "text",
      "expression",
      "component",
      "fragment",
      "text",
    ]);
    expect(plan[0]).toMatchObject({ kind: "text", value: "before" });
    expect(plan[1]).toMatchObject({ kind: "expression" });
    expect(plan[2]).toMatchObject({ kind: "component" });
    expect(plan[3]).toMatchObject({ kind: "fragment" });
    expect(plan[4]).toMatchObject({ kind: "text", value: "after" });
  });

  it("marks earlier child values that must be evaluated before a later host element", () => {
    const plan = createComponentChildrenPlan([
      jsxText("before"),
      jsxExpression("value"),
      jsxElement("Child"),
      jsxElement("div"),
      jsxText("after"),
    ]);

    expect(plan.map((child) => child.captureBeforeLaterHost)).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
  });

  it("does not treat component children as host-element setup boundaries", () => {
    const plan = createComponentChildrenPlan([
      jsxText("before"),
      jsxElement("Child"),
      jsxText("after"),
    ]);

    expect(plan.map((child) => child.captureBeforeLaterHost)).toEqual([
      false,
      false,
      false,
    ]);
  });

  it("ignores empty JSX expressions and whitespace-only text", () => {
    const plan = createComponentChildrenPlan([
      jsxText("\n   \n"),
      {
        type: "JSXExpressionContainer",
        expression: { type: "JSXEmptyExpression" },
      } as Node,
    ]);

    expect(plan).toEqual([]);
  });
});
