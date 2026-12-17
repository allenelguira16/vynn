import { describe, expect, it } from "vitest";

import { $insert } from "@vynn/render/internal/render/$insert";
import {
  createSSRComment,
  createSSRNode,
  SSR_TEXT,
} from "@vynn/render/internal/render/resolve-node";
import { renderToServer } from "../../src/server/render-to-server";
import type { JSX } from "@vynn/render/internal/types/jsx";

describe("server render/$insert.ts", () => {
  it("renders title children as a single RCDATA text node", async () => {
    const result = await renderToServer(() => {
      const title = createSSRNode("title");
      $insert(title as unknown as Element, () => ["Vynn", " framework"]);
      return title as unknown as JSX.Element;
    }, "string");

    expect(result.body).toBe("<title>Vynn framework</title>");
  });

  it("inserts SSR children before an existing slot marker", async () => {
    const root = createSSRNode("main");
    const marker = createSSRComment("$v~slot");
    root.appendChild(marker);

    const result = await renderToServer(() => {
      $insert(root as unknown as Element, () => "before slot", "slot");
      return root as unknown as JSX.Element;
    }, "string");

    expect(result.body).toBe("<main>before slot<!--$v~slot--></main>");
    expect(root.children[0]).toBeInstanceOf(SSR_TEXT);
    expect(root.children[1]).toBe(marker);
  });

  it("does not append an empty title text node", async () => {
    const result = await renderToServer(() => {
      const title = createSSRNode("title");
      $insert(title as unknown as Element, () => [null, false, undefined]);
      return title as unknown as JSX.Element;
    }, "string");

    expect(result.body).toBe("<title></title>");
  });

  it("rejects children when the SSR element already has raw HTML", async () => {
    const root = createSSRNode("main");
    root.innerHTML = "<strong>raw</strong>";

    await expect(
      renderToServer(() => {
        $insert(root as unknown as Element, "child");
        return root as unknown as JSX.Element;
      }, "string"),
    ).rejects.toThrow("[vynn]: An element cannot have both the `html` prop and children.");
  });

  it("resolves children in the parent's namespace", async () => {
    const result = await renderToServer(() => {
      const svg = createSSRNode("svg");
      const circle = createSSRNode("circle");
      $insert(svg as unknown as Element, circle as unknown as JSX.Element);
      return svg as unknown as JSX.Element;
    }, "string");

    expect(result.body).toBe("<svg><circle></circle></svg>");
  });
});
