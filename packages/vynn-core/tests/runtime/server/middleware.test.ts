import { describe, expect, it } from "vitest";

import {
  createMiddlewareHandler,
  type VynnMiddleware,
} from "../../../src/runtime/server/middleware";
import { getRequestContext } from "../../../src/runtime/server/function-context";

describe("runtime/server/middleware.ts", () => {
  it("runs middleware in order around the request handler", async () => {
    const events: string[] = [];
    const middleware: VynnMiddleware[] = [
      async (context, next) => {
        events.push("first:before");
        context.locals.set("trace", "middleware");
        const response = await next();
        events.push("first:after");
        return response;
      },
      async (_context, next) => {
        events.push("second:before");
        const response = await next();
        events.push("second:after");
        return response;
      },
    ];

    const handler = createMiddlewareHandler(middleware, async (request) => {
      events.push("handler");
      expect(getRequestContext().request).toBe(request);
      expect(getRequestContext().locals.get<string>("trace")).toBe("middleware");
      await Promise.resolve();
      return new Response("handled");
    });

    const response = await handler(new Request("https://app.test/"));

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("handled");
    expect(events).toEqual([
      "first:before",
      "second:before",
      "handler",
      "second:after",
      "first:after",
    ]);
  });

  it("supports an empty middleware stack", async () => {
    const handler = createMiddlewareHandler(undefined, () => new Response("direct"));
    const response = await handler(new Request("https://app.test/"));

    expect(await response.text()).toBe("direct");
  });

  it("allows middleware to short-circuit by throwing a Response", async () => {
    const handler = createMiddlewareHandler(
      (_context, _next) => {
        throw new Response("redirect", {
          status: 302,
          headers: { location: "/login" },
        });
      },
      () => {
        throw new Error("The request handler should not run.");
      },
    );

    const response = await handler(new Request("https://app.test/private"));

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/login");
    expect(await response.text()).toBe("redirect");
  });

  it("rejects a middleware that calls next more than once", async () => {
    const handler = createMiddlewareHandler(
      async (_context, next) => {
        await next();
        return next();
      },
      () => new Response("handled"),
    );

    await expect(handler(new Request("https://app.test/"))).rejects.toThrow(
      "Middleware called next() more than once",
    );
  });

  it("rejects middleware and handlers that do not return a Response", async () => {
    const invalidMiddleware = createMiddlewareHandler(
      (() => "not a response") as unknown as VynnMiddleware,
      () => new Response("handled"),
    );

    await expect(invalidMiddleware(new Request("https://app.test/"))).rejects.toThrow(
      "must return a Fetch Response",
    );

    const invalidHandler = createMiddlewareHandler(undefined, () => null as unknown as Response);

    await expect(invalidHandler(new Request("https://app.test/"))).rejects.toThrow(
      "must return a Fetch Response",
    );
  });

  it("applies request response metadata written by middleware", async () => {
    const handler = createMiddlewareHandler(
      (context, next) => {
        context.response.status = 202;
        context.response.headers.set("x-middleware", "applied");
        context.cookies.set("session", "fresh", { httpOnly: true });
        return next();
      },
      () => new Response("accepted"),
    );

    const response = await handler(new Request("https://app.test/"));

    expect(response.status).toBe(202);
    expect(response.headers.get("x-middleware")).toBe("applied");
    expect(response.headers.get("set-cookie")).toContain("session=fresh");
    expect(await response.text()).toBe("accepted");
  });

  it("keeps request locals isolated between concurrent requests", async () => {
    const handler = createMiddlewareHandler(
      async (context, next) => {
        const url = new URL(context.request.url);
        context.locals.set("requestId", url.pathname);
        await new Promise((resolve) => setTimeout(resolve, 1));
        return next();
      },
      () => new Response(getRequestContext().locals.get<string>("requestId")),
    );

    const [first, second] = await Promise.all([
      handler(new Request("https://app.test/first")),
      handler(new Request("https://app.test/second")),
    ]);

    expect(await first.text()).toBe("/first");
    expect(await second.text()).toBe("/second");
  });
});
