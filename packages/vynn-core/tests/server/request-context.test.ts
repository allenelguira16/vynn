import { describe, expect, it } from "vitest";

import {
  applyRequestContextResponse,
  createServerFunctionContext,
  getCurrentRequestContext,
  getRequestContext,
  runWithRequestContext,
  runWithServerFunctionContext,
  runWithServerFunctionInvocation,
} from "../../src/server/request-context";
import { setServerResponseStatus } from "../../src/context/server-response";
import { $computed } from "../../src/reactivity/computed";

describe("server/request-context.ts", () => {
  it("throws when request context is read outside a server request", () => {
    expect(() => getRequestContext()).toThrow("No request context is active");
    expect(getCurrentRequestContext()).toBeUndefined();
  });

  it("creates isolated request locals and preserves the request signal", () => {
    const controller = new AbortController();
    const request = new Request("https://app.test/", { signal: controller.signal });
    const context = createServerFunctionContext({
      request,
      functionId: "vynn_0123456789abcdef0123",
      locals: new Map([["userId", 42]]),
    });

    expect(context.request).toBe(request);
    expect(context.functionId).toBe("vynn_0123456789abcdef0123");
    expect(context.signal).toBe(request.signal);
    expect(context.signal).not.toBe(controller.signal);
    expect(context.locals.get<number>("userId")).toBe(42);
  });

  it("stores a request-scoped CSP nonce with response metadata", () => {
    const context = createServerFunctionContext({
      request: new Request("https://app.test/"),
      response: { nonce: "nonce-value" },
    });

    expect(context.response.nonce).toBe("nonce-value");
  });

  it("reads incoming cookies and writes encoded, configurable response cookies", () => {
    const request = new Request("https://app.test/", {
      headers: { cookie: "session=hello%20world; theme=dark; malformed=%E0%A4%A" },
    });
    const context = createServerFunctionContext({ request });

    expect(context.cookies.get("session")).toBe("hello world");
    expect(context.cookies.get("theme")).toBe("dark");
    expect(context.cookies.get("missing")).toBeUndefined();
    expect(context.cookies.get("malformed")).toBe("%E0%A4%A");

    context.cookies.set("session", "hello world", {
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
      path: "/",
      maxAge: 60,
    });
    context.cookies.delete("expired", { path: "/" });

    const cookieHeader = context.response.headers.get("set-cookie") ?? "";
    expect(cookieHeader).toContain("session=hello%20world");
    expect(cookieHeader).toContain("HttpOnly");
    expect(cookieHeader).toContain("Secure");
    expect(cookieHeader).toContain("SameSite=Lax");
    expect(cookieHeader).toContain("Max-Age=60");
    expect(cookieHeader).toContain("expired=");
    expect(cookieHeader).toContain("Max-Age=0");
  });

  it("validates cookie names, options, and response status values", () => {
    const context = createServerFunctionContext({
      request: new Request("https://app.test/"),
    });

    expect(() => context.cookies.set("bad;name", "value")).toThrow("Invalid cookie name");
    expect(() => context.cookies.set("session", "value", { maxAge: 1.5 })).toThrow(
      "maxAge must be an integer",
    );
    expect(() => context.cookies.set("session", "value", { path: "/; Secure" })).toThrow(
      "Invalid cookie path",
    );
    expect(() => {
      context.response.status = 302;
    }).toThrow("body-bearing 2xx status");
    expect(() => {
      context.response.status = 204;
    }).toThrow("body-bearing 2xx status");
    expect(() => createServerFunctionContext({
      request: new Request("https://app.test/"),
      response: { status: 500 },
    })).toThrow("body-bearing 2xx status");
  });

  it("requires explicit context after await boundaries", async () => {
    const request = new Request("https://app.test/");
    const context = createServerFunctionContext({ request });

    const result = await runWithServerFunctionContext(context, async activeContext => {
      expect(getRequestContext()).toBe(context);

      runWithServerFunctionInvocation("vynn_0123456789abcdef0123", invocationContext => {
        expect(invocationContext?.functionId).toBe("vynn_0123456789abcdef0123");
        expect(getRequestContext().functionId).toBe("vynn_0123456789abcdef0123");
      });

      await Promise.resolve();
      expect(getCurrentRequestContext()).toBeUndefined();
      expect(() => getRequestContext()).toThrow("Pass the RequestContext argument");
      return activeContext;
    });

    expect(result).toBe(context);

    expect(getCurrentRequestContext()).toBeUndefined();
  });

  it("runs server-function invocations inside computed getters without creating Owners", () => {
    const functionId = "vynn_0123456789abcdef0123";
    const context = createServerFunctionContext({
      request: new Request("https://app.test/"),
    });

    const result = runWithServerFunctionContext(context, () => {
      const value = $computed(() =>
        runWithServerFunctionInvocation(functionId, invocationContext => {
          expect(invocationContext?.functionId).toBe(functionId);
          expect(getRequestContext().functionId).toBe(functionId);
          return getRequestContext().functionId;
        }),
      );

      expect(value.value).toBe(functionId);
      // The invocation overlay must be restored after the nested call.
      expect(getRequestContext()).toBe(context);
      return value.value;
    });

    expect(result).toBe(functionId);
    expect(getCurrentRequestContext()).toBeUndefined();
  });

  it("reuses the active context when the same request is entered again", () => {
    const request = new Request("https://app.test/");
    let firstContext: ReturnType<typeof createServerFunctionContext> | undefined;

    runWithRequestContext(request, (context) => {
      firstContext = context;
      context.locals.set("trace", "shared");

      runWithRequestContext(request, (nested) => {
        expect(nested).toBe(context);
        expect(nested.locals.get<string>("trace")).toBe("shared");
      });
    });

    expect(firstContext).toBeDefined();
  });

  it("allows server integrations to set HTTP error statuses without widening the public response setter", async () => {
    const context = createServerFunctionContext({
      request: new Request("https://app.test/not-found"),
    });

    const response = runWithServerFunctionContext(context, () => {
      expect(setServerResponseStatus(404)).toBe(true);
      expect(context.response.status).toBe(404);

      expect(() => {
        context.response.status = 404;
      }).toThrow("body-bearing 2xx status");

      return applyRequestContextResponse(new Response("not found"), context);
    });

    expect(response.status).toBe(404);
    await expect(response.text()).resolves.toBe("not found");
  });

  it("does not set a response status outside a server request", () => {
    expect(setServerResponseStatus(404)).toBe(false);
  });

  it("applies response status, headers, and cookies to the returned response", async () => {
    const request = new Request("https://app.test/");
    const context = createServerFunctionContext({ request });
    context.response.status = 201;
    context.response.headers.set("x-request-id", "request-123");
    context.cookies.set("session", "active", { httpOnly: true });

    const response = applyRequestContextResponse(
      new Response("created", { headers: { "x-existing": "keep" } }),
      context,
    );

    expect(response.status).toBe(201);
    expect(response.headers.get("x-request-id")).toBe("request-123");
    expect(response.headers.get("x-existing")).toBe("keep");
    expect(response.headers.get("set-cookie")).toContain("session=active");
    expect(await response.text()).toBe("created");
  });

  it("returns the original response when no request metadata changed", () => {
    const context = createServerFunctionContext({
      request: new Request("https://app.test/"),
    });
    const response = new Response("unchanged");

    expect(applyRequestContextResponse(response, context)).toBe(response);
  });
});
