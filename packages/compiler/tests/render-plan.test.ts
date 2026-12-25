import { describe, expect, it } from "vitest";

import type { Node } from "../src/ast.ts";
import { createTemplatePlan } from "../src/compiler/render-plan.ts";

const identifier = (name: string) => ({ type: "Identifier", name }) as Node;

describe("compiler render plan", () => {
  it("separates static markup from source bindings and target paths", () => {
    const source = identifier("label");
    const plan = createTemplatePlan({
      markup: "<p><!--$v0--></p>",
      bindings: [
        {
          kind: "child",
          path: [0],
          node: source,
          slot: "v0",
        },
      ],
    });

    expect(plan.kind).toBe("template");
    expect(plan.markup).toBe("<p><!--$v0--></p>");
    expect(plan.isStatic).toBe(false);
    expect(plan.targets).toEqual([
      { id: 0, path: [] },
    ]);
    expect(plan.bindings).toEqual([
      {
        kind: "child",
        targetPath: [0],
        source,
        slot: "v0",
        parentTargetId: 0,
      },
    ]);
  });

  it("marks a template without dynamic bindings as static", () => {
    const plan = createTemplatePlan({
      markup: "<main><h1>Vynn</h1></main>",
      bindings: [],
    });

    expect(plan.isStatic).toBe(true);
    expect(plan.bindings).toHaveLength(0);
    expect(plan.targets).toEqual([{ id: 0, path: [] }]);
  });

  it("deduplicates shared target paths", () => {
    const plan = createTemplatePlan({
      markup: "<main><button></button></main>",
      bindings: [
        {
          kind: "attribute",
          path: [0],
          node: identifier("title"),
        },
        {
          kind: "attribute",
          path: [0],
          node: identifier("ariaLabel"),
        },
      ],
    });

    expect(plan.targets).toEqual([
      { id: 0, path: [] },
      { id: 1, path: [0] },
    ]);
    expect(plan.bindings.map((binding) =>
      binding.kind === "child" ? binding.parentTargetId : binding.targetId
    )).toEqual([1, 1]);
  });

  it("uses the parent element as the target for dynamic child bindings", () => {
    const plan = createTemplatePlan({
      markup: "<main><p><!--$v0--></p></main>",
      bindings: [
        {
          kind: "child",
          path: [0, 0],
          node: identifier("value"),
          slot: "v0",
        },
      ],
    });

    expect(plan.targets).toEqual([
      { id: 0, path: [] },
      { id: 1, path: [0] },
    ]);
    expect(plan.bindings[0]).toMatchObject({
      kind: "child",
      targetPath: [0, 0],
      parentTargetId: 1,
      slot: "v0",
    });
  });

  it("copies target paths so later serializer mutations cannot change the plan", () => {
    const path = [0, 1];
    const plan = createTemplatePlan({
      markup: "<div><span></span><b></b></div>",
      bindings: [
        {
          kind: "attribute",
          path,
          node: identifier("value"),
        },
      ],
    });

    path[1] = 99;

    expect(plan.bindings[0]?.targetPath).toEqual([0, 1]);
    expect(plan.targets.at(-1)?.path).toEqual([0, 1]);
  });

  it("rejects invalid target paths", () => {
    expect(() =>
      createTemplatePlan({
        markup: "<div></div>",
        bindings: [
          {
            kind: "attribute",
            path: [0, -1],
            node: identifier("value"),
          },
        ],
      }),
    ).toThrow("Invalid template target path");
  });

  it("rejects dynamic child bindings without an anchor", () => {
    expect(() =>
      createTemplatePlan({
        markup: "<div></div>",
        bindings: [
          {
            kind: "child",
            path: [0],
            node: identifier("value"),
          } as never,
        ],
      }),
    ).toThrow("A dynamic child binding is missing its slot id");
  });

  it("rejects dynamic children without a parent template node", () => {
    expect(() =>
      createTemplatePlan({
        markup: "<div></div>",
        bindings: [
          {
            kind: "child",
            path: [],
            node: identifier("value"),
            slot: "v0",
          },
        ],
      }),
    ).toThrow("A dynamic child binding must have a parent target");
  });
});
