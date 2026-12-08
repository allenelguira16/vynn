import { describe, expect, it } from "vitest";
import { getSSRRequestContext, setSSRResponseStatus, applySSRResponse } from "../src/context/ssr-request-context";
import { renderToServer } from "../src/server/render-to-server";
import { createSSRText } from "../src/server/nodes";

describe("SSR request context edge cases", () => {
  it("handles missing and malformed request cookies without throwing", async () => {
    const request = new Request("https://example.test/", {
      headers: { cookie: "broken=%E0%A4%A; session=valid%20value" }
    });

    await renderToServer(() => {
      const context = getSSRRequestContext();

      expect(context.cookies.get("missing")).toBeUndefined();
      expect(context.cookies.get("broken")).toBe("%E0%A4%A");
      expect(context.cookies.get("session")).toBe("valid value");

      return createSSRText("ok");
    }, undefined, { request });
  });

  it("rejects unsafe cookie names and invalid cookie attributes", async () => {
    await renderToServer(() => {
      const { cookies } = getSSRRequestContext();

      expect(() => cookies.set("bad;name", "value")).toThrow(/cookie name/i);
      expect(() => cookies.set("name", "value", { maxAge: 1.5 })).toThrow(/maxAge/i);
      expect(() => cookies.set("name", "value", { expires: new Date(Number.NaN) })).toThrow(/date/i);
      expect(() => cookies.set("name", "value", { path: "/ok\r\nSet-Cookie: evil=1" })).toThrow(/path/i);
      expect(() => cookies.set("name", "value", { domain: "example.test;evil=1" })).toThrow(/domain/i);
      expect(() => cookies.set("name", "value", { sameSite: "Invalid" as "Lax" })).toThrow(/SameSite/i);
      expect(() => setSSRResponseStatus(600)).toThrow(/status/i);
      expect(() => setSSRResponseStatus(199)).toThrow(/status/i);

      return createSSRText("ok");
    });
  });

  it("applies bodyless response status codes without retaining a body", async () => {
    const result = await renderToServer(() => {
      setSSRResponseStatus(204);
      return createSSRText("rendered");
    });

    const response = applySSRResponse(new Response("downstream body"), result.response);

    expect(response.status).toBe(204);
    expect(response.body).toBeNull();
  });

  it("rejects an invalid initial response status", async () => {
    await expect(
      renderToServer(() => null, undefined, { response: { status: 199 } })
    ).rejects.toThrow(/status/i);
  });
});
