import { describe, expect, it } from "vitest";

import { $nodes, $region, replaceRenderedNode } from "../../src/render";

describe("render region compatibility", () => {
  it("keeps $nodes as an alias of the new region implementation", () => {
    expect($nodes).toBe($region);
    expect(replaceRenderedNode).toBeTypeOf("function");
  });
});
