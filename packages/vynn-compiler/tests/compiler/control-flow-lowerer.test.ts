import { describe, expect, it } from "vitest";

import { callExpression, identifier } from "../../src/ast.ts";
import { ControlFlowLowerer } from "../../src/compiler/control-flow-lowerer.ts";

describe("control-flow lowering", () => {
  it("recognizes generated list, conditional, and dynamic-range calls", () => {
    const helpers = {
      "$for": identifier("_$for"),
      "$if": identifier("_$if"),
      "$nodes": identifier("_$nodes"),
    };
    const lowerer = new ControlFlowLowerer({
      generatedIfExpressions: new WeakSet<object>(),
      getRuntimeHelper: (name) => helpers[name],
      getRegisteredRuntimeHelper: (name) => helpers[name],
      generateUidIdentifier: (hint) => identifier("_" + hint),
      containsJSX: () => false,
    });

    expect(lowerer.isForExpression(callExpression(identifier("_$for"), []))).toBe(true);
    expect(lowerer.isIfExpression(callExpression(identifier("_$if"), []))).toBe(true);
    expect(lowerer.isNodesExpression(callExpression(identifier("_$nodes"), []))).toBe(true);
    expect(lowerer.isForExpression(callExpression(identifier("map"), []))).toBe(false);
  });

  it("does not recognize helper calls that are not registered in the module", () => {
    const lowerer = new ControlFlowLowerer({
      generatedIfExpressions: new WeakSet<object>(),
      getRuntimeHelper: (name) => identifier("_" + name.slice(1)),
      getRegisteredRuntimeHelper: () => undefined,
      generateUidIdentifier: (hint) => identifier("_" + hint),
      containsJSX: () => false,
    });

    expect(lowerer.isIfExpression(callExpression(identifier("_$if"), []))).toBe(false);
  });
});
