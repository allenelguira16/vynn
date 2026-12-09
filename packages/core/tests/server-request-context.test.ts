import { describe, expect, it } from "vitest";
import { getSSRRequestContext, setSSRResponseStatus, applySSRResponse, initializeSSRRequestContext } from "../src/context/ssr-request-context";
import { createOwner, disposeOwner, runWithOwner } from "../src/life-cycle/owner";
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

  it("rejects context reads and status updates outside an SSR owner", () => {
    expect(() => getSSRRequestContext()).toThrow(/No SSR request context/);
    expect(() => setSSRResponseStatus(404)).toThrow(/No SSR request context/);
  });

  it("inherits request context from the root owner", () => {
    const root = createOwner(null);
    const child = createOwner(root);
    const context = initializeSSRRequestContext(root, {
      nonce: "request-nonce",
      locals: new Map([["key", "value"]])
    });

    expect(runWithOwner(child, getSSRRequestContext)).toBe(context);
    expect(runWithOwner(child, () => getSSRRequestContext().locals.get("key"))).toBe("value");

    disposeOwner(root);
  });

  it("merges response metadata and cookies without replacing downstream headers", async () => {
    const result = await renderToServer(() => {
      const context = getSSRRequestContext();
      context.response.headers.set("x-ssr-context", "present");
      context.cookies.set("session", "abc value", {
        path: "/",
        maxAge: 60,
        httpOnly: true,
        secure: true,
        sameSite: "Lax"
      });
      context.cookies.delete("expired", { path: "/" });
      return createSSRText("body");
    }, undefined, {
      response: {
        status: 201,
        headers: {
          "x-initial": "initial",
          "set-cookie": "from-context=1"
        }
      }
    });

    const downstream = new Response("downstream body", {
      status: 202,
      headers: {
        "x-existing": "preserved",
        "set-cookie": "existing=1"
      }
    });
    const response = applySSRResponse(downstream, result.response);
    const cookieHeader = response.headers.get("set-cookie") ?? "";

    expect(response.status).toBe(201);
    expect(await response.text()).toBe("downstream body");
    expect(response.headers.get("x-existing")).toBe("preserved");
    expect(response.headers.get("x-initial")).toBe("initial");
    expect(response.headers.get("x-ssr-context")).toBe("present");
    expect(cookieHeader).toContain("existing=1");
    expect(cookieHeader).toContain("from-context=1");
    expect(cookieHeader).toContain("session=abc%20value");
    expect(cookieHeader).toContain("HttpOnly");
    expect(cookieHeader).toContain("Secure");
    expect(cookieHeader).toContain("SameSite=Lax");
    expect(cookieHeader).toContain("expired=");
    expect(cookieHeader).toContain("Max-Age=0");
  });

  it("rejects an invalid initial response status", async () => {
    await expect(
      renderToServer(() => null, undefined, { response: { status: 199 } })
    ).rejects.toThrow(/status/i);
  });
});
