import { describe, expect, it } from "vitest";

import { generatedNode, identifier, stringLiteral } from "../../src/ast.ts";
import { deduplicateTemplateIR, optimizeTemplateIR } from "../../src/compiler/optimize.ts";
import type { TemplateIR, TemplateNodeIR } from "../../src/compiler/template-ir.ts";

const source = generatedNode({
  type: "Program",
  body: [],
  sourceType: "module",
});

function fragment(children: TemplateNodeIR[], key?: ReturnType<typeof identifier>): TemplateIR {
  return {
    root: key === undefined
      ? { kind: "fragment", children }
      : { kind: "fragment", children, key },
    bindings: [],
    source,
    static: false,
    shapeKey: "",
  };
}

describe("template IR optimizer", () => {
  it("flattens unkeyed fragments and merges adjacent text nodes", () => {
    const optimized = optimizeTemplateIR(fragment([
      { kind: "text", value: "Name: " },
      {
        kind: "fragment",
        children: [
          { kind: "text", value: "Ada" },
          { kind: "text", value: " Lovelace" },
        ],
      },
      { kind: "text", value: "!" },
    ]));

    expect(optimized.root.kind).toBe("fragment");
    if (optimized.root.kind !== "fragment") throw new Error("Expected fragment root");
    expect(optimized.root.children).toEqual([{ kind: "text", value: "Name: Ada Lovelace!" }]);
    expect(optimized.static).toBe(true);
  });

  it("preserves keyed fragments as atomic range boundaries", () => {
    const optimized = optimizeTemplateIR(fragment([
      {
        kind: "fragment",
        key: identifier("itemId"),
        children: [
          { kind: "text", value: "first" },
          { kind: "text", value: "second" },
        ],
      },
    ]));

    expect(optimized.root.kind).toBe("fragment");
    if (optimized.root.kind !== "fragment") throw new Error("Expected fragment root");
    expect(optimized.root.children).toHaveLength(1);
    expect(optimized.root.children[0]?.kind).toBe("fragment");
    // The key is external reconciliation metadata; the fragment's DOM shape
    // is still static and can use a pure shared template factory.
    expect(optimized.static).toBe(true);
  });

  it("deduplicates templates by shape, not expression identity", () => {
    const first = fragment([{ kind: "text", value: "Hello " }, {
      kind: "expression",
      expression: stringLiteral("Ada"),
      source,
    }]);
    const second = fragment([{ kind: "text", value: "Hello " }, {
      kind: "expression",
      expression: stringLiteral("Grace"),
      source,
    }]);

    const result = deduplicateTemplateIR([first, second]);
    expect(result.templates).toHaveLength(1);
    expect(result.indexes).toEqual([0, 0]);
  });
  it("recomputes binding paths after fragment flattening and text coalescing", () => {
    const expression = stringLiteral("Ada");
    const optimized = optimizeTemplateIR({
      root: {
        kind: "fragment",
        children: [
          { kind: "text", value: "Hello" },
          {
            kind: "fragment",
            children: [{ kind: "text", value: " " }],
          },
          {
            kind: "element",
            tag: "p",
            namespace: "html",
            attributes: [],
            children: [{ kind: "expression", expression, source }],
            source,
          },
        ],
      },
      bindings: [],
      source,
      static: false,
      shapeKey: "",
    });

    expect(optimized.bindings).toHaveLength(1);
    expect(optimized.bindings[0]?.kind).toBe("child");
    expect(optimized.bindings[0]?.targetPath).toEqual([1, 0]);
    expect(optimized.root.kind).toBe("fragment");
    if (optimized.root.kind !== "fragment") throw new Error("Expected fragment root");
    expect(optimized.root.children[0]).toEqual({ kind: "text", value: "Hello " });
  });

  it("keeps distinct component tags separate during structural deduplication", () => {
    const component = (name: string): TemplateIR => ({
      root: {
        kind: "fragment",
        children: [{
          kind: "component",
          tag: { type: "JSXIdentifier", name } as never,
          attributes: [],
          children: [],
          source,
        }],
      },
      bindings: [],
      source,
      static: false,
      shapeKey: "",
    });

    const result = deduplicateTemplateIR([component("Card"), component("Panel")]);
    expect(result.templates).toHaveLength(2);
    expect(result.indexes).toEqual([0, 1]);
  });


  it("calculates DOM paths through nested keyed fragments", () => {
    const expression = stringLiteral("Ada");
    const optimized = optimizeTemplateIR({
      root: {
        kind: "element",
        node: {
          kind: "element",
          tag: "div",
          namespace: "html",
          attributes: [],
          children: [
            {
              kind: "fragment",
              key: identifier("itemKey"),
              children: [
                {
                  kind: "element",
                  tag: "span",
                  namespace: "html",
                  attributes: [],
                  children: [{ kind: "expression", expression, source }],
                  source,
                },
                {
                  kind: "fragment",
                  key: identifier("nestedKey"),
                  children: [
                    {
                      kind: "element",
                      tag: "em",
                      namespace: "html",
                      attributes: [],
                      children: [],
                      source,
                    },
                  ],
                },
              ],
              source,
            },
            {
              kind: "element",
              tag: "p",
              namespace: "html",
              attributes: [],
              children: [],
              source,
            },
          ],
          source,
        },
      },
      bindings: [],
      source,
      static: false,
      shapeKey: "",
    });

    expect(optimized.bindings).toHaveLength(1);
    expect(optimized.bindings[0]?.targetPath).toEqual([0, 0]);
  });

});
