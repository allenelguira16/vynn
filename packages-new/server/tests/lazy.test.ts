import { describe, expect, it } from "vitest";
import { ssrElement } from "../src/ssr/nodes.js";
import { lazy } from "../src/components/lazy.js";
import { Await } from "../src/components/await.js";
import { renderToServer } from "../src/server.js";

describe("VRE2 SSR lazy()", () => {
  it("renders a lazy module and records its module ID", async () => {
    const Lazy = lazy(
      () => Promise.resolve({
        default: () => ssrElement("strong", {}, "Lazy content")
      }),
      undefined,
      "src/components/lazy-content.tsx"
    );

    const result = await renderToServer(() => Lazy(), "string");
    expect(result.body).toContain("<!--vynn:lazy:r.0-->");
    expect(result.body).toContain("<strong>Lazy content</strong>");
    expect(result.body).toContain("<!--/vynn:lazy:r.0-->");
    expect([...result.modules]).toEqual(["src/components/lazy-content.tsx"]);
  });

  it("integrates pending imports with Await", async () => {
    const Lazy = lazy(
      () => Promise.resolve({
        default: () => ssrElement("strong", {}, "Resolved lazy content")
      })
    );

    const result = await renderToServer(() => Await({
      fallback: ssrElement("span", {}, "Loading"),
      children: () => Lazy()
    }), "string");

    expect(result.body).toContain("Resolved lazy content");
    expect(result.body).toContain("vynn:async-");
  });
});
