import { describe, expect, it } from "vitest";

import { renderToServer } from "@vynn/server";
import { createStateValue } from "@vynn/reactivity";

import { SVGTemplate } from "./svg-template.fixture";

describe("SVG foreignObject template SSR", () => {
  it("serializes HTML integration-point content and nested SVG namespaces", async () => {
    const result = await renderToServer(
      () => <SVGTemplate value={createStateValue("First")} />,
      "string",
    );

    expect(result.body).toContain('<svg viewBox="0 0 24 24" data-svg="First">');
    expect(result.body).toContain('<foreignObject><div data-html="First">');
    expect(result.body).toContain('<svg><circle cx="2" cy="2" r="1"></circle></svg>');
    expect(result.body).toContain("<!--$v0-->");
  });
});
