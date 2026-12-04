import { describe, expect, it } from "vitest";

import {
  createServerFunctionResponse,
  isAllowedServerFunctionOrigin,
  normalizeServerFunctionOrigin,
} from "../../src/server-functions/protocol";

describe("server-functions/protocol.ts", () => {
  it("preserves custom headers and Set-Cookie while enforcing response headers", () => {
    const response = createServerFunctionResponse(
      201,
      { ok: true, value: "created" },
      {
        "x-request-id": "request-1",
        "content-type": "text/plain",
        "cache-control": "public",
        "x-content-type-options": "nosniff",
        "set-cookie": "session=abc",
      },
    );

    expect(response.status).toBe(201);
    expect(response.headers.get("x-request-id")).toBe("request-1");
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("set-cookie")).toContain("session=abc");
    expect(response.headers.get("content-type")).toContain("json");
  });

  it("uses the Set-Cookie header fallback when getSetCookie is unavailable", () => {
    const descriptor = Object.getOwnPropertyDescriptor(Headers.prototype, "getSetCookie");
    Object.defineProperty(Headers.prototype, "getSetCookie", {
      configurable: true,
      value: undefined,
    });

    try {
      const response = createServerFunctionResponse(
        200,
        { ok: true },
        { "set-cookie": "fallback=enabled" },
      );

      expect(response.headers.get("set-cookie")).toContain("fallback=enabled");
    } finally {
      if (descriptor) {
        Object.defineProperty(Headers.prototype, "getSetCookie", descriptor);
      } else {
        Reflect.deleteProperty(Headers.prototype, "getSetCookie");
      }
    }
  });

  it("normalizes only valid HTTP and HTTPS allowed origins", () => {
    expect(normalizeServerFunctionOrigin("https://example.com/path")).toBe(
      "https://example.com",
    );
    expect(() => normalizeServerFunctionOrigin("not a URL")).toThrow(
      "Invalid allowed origin",
    );
    expect(() => normalizeServerFunctionOrigin("file:///tmp/app")).toThrow(
      "Allowed origins must use http or https",
    );
  });

  it("checks exact request origins and configured additional origins", () => {
    const allowed = new Set(["https://trusted.example"]);
    const requestUrl = "https://app.example/api/action";

    expect(isAllowedServerFunctionOrigin(null, requestUrl, allowed)).toBe(false);
    expect(isAllowedServerFunctionOrigin("https://app.example", requestUrl, allowed)).toBe(true);
    expect(isAllowedServerFunctionOrigin("https://trusted.example", requestUrl, allowed)).toBe(true);
    expect(isAllowedServerFunctionOrigin("https://app.example/path", requestUrl, allowed)).toBe(false);
    expect(isAllowedServerFunctionOrigin("not a URL", requestUrl, allowed)).toBe(false);
  });
});
