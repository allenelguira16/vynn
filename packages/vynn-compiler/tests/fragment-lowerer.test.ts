import { describe, expect, it } from "vitest";

import {
  arrayExpression,
  identifier,
  isArrayExpression,
  isIdentifier,
  type Node,
} from "../src/ast.ts";
import { FragmentLowerer } from "../src/compiler/fragment-lowerer.ts";

function createFragment(children: Node[]): Node {
  return {
    type: "JSXFragment",
    openingFragment: { type: "JSXOpeningFragment" },
    closingFragment: { type: "JSXClosingFragment" },
    children,
  } as unknown as Node;
}

function createHostElement(): Node {
  return {
    type: "JSXElement",
    openingElement: {
      type: "JSXOpeningElement",
      name: { type: "JSXIdentifier", name: "div" },
      attributes: [],
      selfClosing: true,
    },
    closingElement: null,
    children: [],
  } as unknown as Node;
}

function createExpressionContainer(expression: Node): Node {
  return {
    type: "JSXExpressionContainer",
    expression,
  } as unknown as Node;
}

function createLowerer() {
  let hostIndex = 0;

  return new FragmentLowerer({
    getRuntimeHelper: (name) => identifier(name),
    createComponentCall: () => identifier("component"),
    createElement: () => identifier(`host${++hostIndex}`),
    transformEmbeddedExpression: (expression) => expression,
    isForExpression: () => false,
    isIfExpression: () => false,
    isNodesExpression: () => false,
    createDynamicExpression: (expression) => expression,
  });
}

describe("FragmentLowerer", () => {
  it("flattens nested JSX fragments into a single child array", () => {
    const lowerer = createLowerer();
    const fragment = createFragment([
      createHostElement(),
      createFragment([
        createHostElement(),
        createFragment([createHostElement()]),
      ]),
      createHostElement(),
    ]);

    const result = lowerer.transform(
      fragment as unknown as Parameters<FragmentLowerer["transform"]>[0],
      { nextElement: () => identifier("element") },
    );

    expect(isArrayExpression(result)).toBe(true);
    if (!isArrayExpression(result)) return;

    expect(
      result.elements.map((child) => (isIdentifier(child) ? child.name : null)),
    ).toEqual(["host1", "host2", "host3", "host4"]);
  });

  it("keeps arrays returned by expressions as individual fragment children", () => {
    const lowerer = createLowerer();
    const expressionArray = arrayExpression([identifier("first"), identifier("second")]);
    const fragment = createFragment([
      createHostElement(),
      createFragment([
        createExpressionContainer(expressionArray),
        createHostElement(),
      ]),
    ]);

    const result = lowerer.transform(
      fragment as unknown as Parameters<FragmentLowerer["transform"]>[0],
      { nextElement: () => identifier("element") },
    );

    expect(isArrayExpression(result)).toBe(true);
    if (!isArrayExpression(result)) return;

    expect(result.elements).toHaveLength(3);
    expect(result.elements[0]).toMatchObject({ type: "Identifier", name: "host1" });
    expect(result.elements[1]).toBe(expressionArray);
    expect(result.elements[2]).toMatchObject({ type: "Identifier", name: "host2" });
  });
});
