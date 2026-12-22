import { describe, expect, it } from "vitest";
import {
  getOwner,
  registerSSRPreflight,
  setSSRResponseHeader,
  setSSRResponseStatus
} from "@vynn-new/reactivity";
import { renderToServer } from "../src/server.js";
import { SSR_ROUTER_PREFLIGHT } from "../src/ssr/async.js";
import { ssrElement } from "../src/ssr/nodes.js";

describe("SSR route preflight response metadata", () => {
  it("waits for preflight before returning string SSR response metadata", async () => {
    const request = new Request("https://example.test/private");
    const result = await renderToServer(() => {
      const owner = getOwner();
      if (!owner) throw new Error("Expected an active SSR root Owner.");
      registerSSRPreflight(Promise.resolve().then(() => {
        setSSRResponseStatus(404, owner);
        setSSRResponseHeader("x-route-preflight", "complete", owner);
      }), owner);
      return ssrElement("main", {}, "Route content");
    }, "string", request);

    expect(result.body).toContain("<main>Route content</main>");
    expect(result.response?.status).toBe(404);
    expect(result.response?.headers.get("x-route-preflight")).toBe("complete");
  });

  it("waits for preflight registered by a lazy SSR component generator", async () => {
    const request = new Request("https://example.test/private");
    const result = renderToServer(() => {
      const owner = getOwner();
      if (!owner) throw new Error("Expected an active SSR root Owner.");

      return (async function* () {
        registerSSRPreflight(Promise.resolve().then(() => {
          setSSRResponseStatus(302, owner);
          setSSRResponseHeader("location", "/login", owner);
        }), owner);
        yield "<!--vynn:0-->";
        yield SSR_ROUTER_PREFLIGHT;
        yield "<main>Redirected route</main>";
        yield "<!--/vynn:0-->";
      })();
    }, "stream", request);

    await result.ready;
    expect(result.response?.status).toBe(302);
    expect(result.response?.headers.get("location")).toBe("/login");
    await result.body.cancel();
  });

  it("exposes the same preflight barrier for streaming SSR", async () => {
    const request = new Request("https://example.test/redirect");
    const result = renderToServer(() => {
      const owner = getOwner();
      if (!owner) throw new Error("Expected an active SSR root Owner.");
      registerSSRPreflight(Promise.resolve().then(() => {
        setSSRResponseStatus(302, owner);
        setSSRResponseHeader("location", "/login", owner);
      }), owner);
      return ssrElement("main", {}, "This body must not be sent on redirect");
    }, "stream", request);

    await result.ready;
    expect(result.response?.status).toBe(302);
    expect(result.response?.headers.get("location")).toBe("/login");
    await result.body.cancel();
  });
});
