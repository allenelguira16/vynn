import { describe, expect, it } from "vitest";
import { createSSRPortalTarget } from "../src/ssr/portal-target.js";
import { Portal } from "../src/components/portal.js";
import { renderToServer } from "../src/server.js";
import { ssrElement } from "../src/ssr/nodes.js";
import { renderValueToAsyncChunks } from "../src/ssr/async.js";

describe("VRE2 SSR Portal", () => {
  it("emits a transport template for a ref-backed target", async () => {
    const result = await renderToServer(() => {
      const target = createSSRPortalTarget();
      const portal = Portal({ mount: target, children: ssrElement("strong", {}, "Dialog") });
      return (async function* () {
        yield* renderValueToAsyncChunks(
          ssrElement("aside", { "data-vynn-portal-target": target.id })
        );
        yield* renderValueToAsyncChunks(portal);
      })();
    }, "string");

    expect(result.body).toContain('data-vynn-portal="' + "r.0" + '"');
    expect(result.body).toContain("<!--vynn:portal-content:r.0-->");
    expect(result.body).toContain("<strong>Dialog</strong>");
    expect(result.body).toContain("data-vynn-portal-bootstrap");
    expect(result.body).toContain("data-vynn-portal-complete");
  });

  it("rejects targets that were not created by an SSR ref", async () => {
    await expect(renderToServer(() => Portal({
      mount: {} as Element,
      children: "Invalid"
    }), "string")).rejects.toThrow(
      "SSR Portal mount must reference an element rendered in the same app tree."
    );
  });
});


describe("VRE2 streamed Portal bootstrap", () => {
  it("injects the bootstrap before a Portal transport template in stream mode", async () => {
    const result = renderToServer(() => {
      const target = createSSRPortalTarget();
      const portal = Portal({ mount: target, children: ssrElement("strong", {}, "Streamed dialog") });
      return (async function* () {
        yield* renderValueToAsyncChunks(ssrElement("aside", { "data-vynn-portal-target": target.id }));
        yield* renderValueToAsyncChunks(portal);
      })();
    }, "stream");
    const html = await new Response(result.body).text();
    const bootstrap = html.indexOf("data-vynn-portal-bootstrap");
    const transport = html.indexOf('<template data-vynn-portal="');
    expect(bootstrap).toBeGreaterThanOrEqual(0);
    expect(transport).toBeGreaterThanOrEqual(0);
    expect(bootstrap).toBeLessThan(transport);
    expect(html).toContain("data-vynn-portal-complete");
  });
});
