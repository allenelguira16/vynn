import { describe, expect, it } from "vitest";
import { $template } from "@vynn/render";
import {
  createMiddlewareHandler,
  getRequestContext,
  renderToServer,
  setServerResponseStatus,
  type VynnMiddleware,
} from "../src";

describe("@vynn/server middleware", () => {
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
      async (context, next) => {
        events.push("second:before");
        expect(getRequestContext()).toBe(context);
        const response = await next();
        events.push("second:after");
        return response;
      },
    ];

    const handler = createMiddlewareHandler(middleware, async (request, context) => {
      events.push("handler");
      expect(context.request).toBe(request);
      expect(context.locals.get<string>("trace")).toBe("middleware");
      expect(getRequestContext()).toBe(context);
      await Promise.resolve();
      return new Response("handled");
    });
    const response = await handler(new Request("https://app.test/"));

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("handled");
    expect(events).toEqual([
      "first:before", "second:before", "handler",
      "second:after", "first:after",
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
        throw new Response("redirect", { status: 302, headers: { location: "/login" } });
      },
      () => { throw new Error("The request handler should not run."); },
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
    const invalid = createMiddlewareHandler(
      (() => "not a response") as unknown as VynnMiddleware,
      () => new Response("handled"),
    );
    await expect(invalid(new Request("https://app.test/"))).rejects.toThrow(
      "must return a Fetch Response",
    );

    const invalidHandler = createMiddlewareHandler(undefined, () => null as unknown as Response);
    await expect(invalidHandler(new Request("https://app.test/"))).rejects.toThrow(
      "must return a Fetch Response",
    );
  });

  it("applies response status, headers, cookies, and preserves downstream redirects", async () => {
    const handler = createMiddlewareHandler(
      (context, next) => {
        context.response.headers.set("x-middleware", "applied");
        context.cookies.set("session", "fresh", { httpOnly: true });
        return next();
      },
      (_request, context) => {
        context.response.status = 202;
        return new Response("accepted");
      },
    );
    const response = await handler(new Request("https://app.test/"));
    expect(response.status).toBe(202);
    expect(response.headers.get("x-middleware")).toBe("applied");
    expect(response.headers.get("set-cookie")).toContain("session=fresh");
    expect(await response.text()).toBe("accepted");

    const redirect = await createMiddlewareHandler(undefined, () =>
      new Response("redirect", { status: 302, headers: { location: "/target" } }),
    )(new Request("https://app.test/"));
    expect(redirect.status).toBe(302);
  });

  it("supports setServerResponseStatus() inside middleware Owner execution", async () => {
    const handler = createMiddlewareHandler(
      (context, next) => {
        expect(setServerResponseStatus(404)).toBe(true);
        expect(context.response.status).toBe(404);
        return next();
      },
      () => new Response("not found"),
    );
    const response = await handler(new Request("https://app.test/missing"));
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("not found");
  });

  it("keeps request locals isolated between concurrent requests", async () => {
    const handler = createMiddlewareHandler(
      async (context, next) => {
        const url = new URL(context.request.url);
        context.locals.set("requestId", url.pathname);
        await Promise.resolve();
        return next();
      },
      (_request, context) => new Response(context.locals.get<string>("requestId")),
    );
    const [first, second] = await Promise.all([
      handler(new Request("https://app.test/first")),
      handler(new Request("https://app.test/second")),
    ]);
    expect(await first.text()).toBe("/first");
    expect(await second.text()).toBe("/second");
  });

  it("shares middleware context with renderToServer and the outgoing Response", async () => {
    const request = new Request("https://app.test/shared-context");
    const handler = createMiddlewareHandler(
      (context, next) => {
        context.locals.set("tenant", "north");
        return next();
      },
      async (currentRequest, context) => {
        const rendered = await renderToServer(() => {
          const renderContext = getRequestContext();
          expect(renderContext).toBe(context);
          expect(renderContext.request).toBe(currentRequest);
          expect(renderContext.locals.get<string>("tenant")).toBe("north");
          renderContext.response.status = 201;
          renderContext.response.headers.set("x-rendered", "from-app");
          return $template("<main>Shared context</main>")();
        }, "string", { request: currentRequest, requestContext: context });
        return new Response(rendered.body, {
          status: rendered.response.status,
          headers: rendered.response.headers,
        });
      },
    );

    const response = await handler(request);
    expect(response.status).toBe(201);
    expect(response.headers.get("x-rendered")).toBe("from-app");
    await expect(response.text()).resolves.toBe("<main>Shared context</main>");
  });

  it("uses the explicit context parameter after native await", async () => {
    let received: object | undefined;
    const handler = createMiddlewareHandler(
      async (context, next) => {
        received = context;
        await Promise.resolve();
        context.locals.set("after-await", "available");
        return next();
      },
      (_request, context) => {
        expect(context).toBe(received);
        return new Response(context.locals.get<string>("after-await"));
      },
    );
    const response = await handler(new Request("https://app.test/"));
    expect(await response.text()).toBe("available");
  });
});
