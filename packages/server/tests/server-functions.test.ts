import { describe, expect, it } from "vitest";
import { ServerFunctionError } from "@vynn/reactivity";
import {
  createMiddlewareHandler,
  createServerFunctionHandler,
  deserializeServerFunctionValue,
  getRequestContext,
  serializeServerFunctionValue,
} from "../src";

const functionId = "vynn_0123456789abcdefabcd";

function createRpcRequest(
  payload: Record<string, unknown>,
  options: { origin?: string; contentType?: string } = {},
): Request {
  const headers = new Headers({
    "content-type": options.contentType ?? "application/json",
    "sec-fetch-site": "same-origin",
    origin: options.origin ?? "https://app.test",
  });
  if (options.origin !== undefined) headers.set("origin", options.origin);

  return new Request("https://app.test/__vynn/server-function", {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
}

function createPayload(args: unknown[] = ["hello"], captures: unknown[] = [{ tenant: "north" }]) {
  return {
    version: 1,
    id: functionId,
    args: serializeServerFunctionValue(args),
    captures: serializeServerFunctionValue(captures),
  };
}

describe("@vynn/server compiled server functions", () => {
  it("resolves compiler references, captures, and the shared middleware request context", async () => {
    const requestBody = createRpcRequest(createPayload());
    const request = new Request(requestBody, {
      headers: new Headers({
        ...Object.fromEntries(requestBody.headers.entries()),
        cookie: "session=existing",
      }),
    });
    const handler = createServerFunctionHandler({
      resolveWithCaptures: true,
      resolve: id => id === functionId
        ? async (captures: unknown[], message: unknown) => {
            const context = getRequestContext();
            expect(context.request).toBe(request);
            expect(context.functionId).toBe(functionId);
            expect(context.locals.get<string>("tenant")).toBe("north");
            expect(context.cookies.get("session")).toBe("existing");
            await Promise.resolve();
            // Native await does not preserve Owner context; the captured context
            // remains the explicit request-local handle for async work.
            context.response.status = 202;
            context.response.headers.set("x-function", "completed");
            context.cookies.set("session", "rotated", { httpOnly: true, path: "/" });
            return {
              functionId: context.functionId,
              message,
              capture: captures[0],
            };
          }
        : undefined,
    });

    const app = createMiddlewareHandler(
      (context, next) => {
        context.locals.set("tenant", "north");
        expect(context.cookies.get("session")).toBe("existing");
        return next();
      },
      async (incoming, context) => {
        const response = await handler(incoming, context);
        return response ?? new Response("Not found", { status: 404 });
      },
    );

    const response = await app(request);

    expect(response.status).toBe(202);
    expect(response.headers.get("x-function")).toBe("completed");
    expect(response.headers.get("set-cookie")).toContain("session=rotated");
    const payload = await response.json() as { version: number; ok: boolean; value: unknown };
    expect(payload.version).toBe(1);
    expect(payload.ok).toBe(true);
    expect(deserializeServerFunctionValue(payload.value)).toEqual({
      functionId,
      message: "hello",
      capture: { tenant: "north" },
    });
  });

  it("rejects a request with no allowed Origin before resolving an implementation", async () => {
    let resolved = false;
    const handler = createServerFunctionHandler({
      endpoint: "/__vynn/server-function",
      resolve: () => {
        resolved = true;
        return () => "should not run";
      },
    });

    const response = await handler(createRpcRequest(createPayload(), { origin: "" }));
    expect(response?.status).toBe(403);
    expect(resolved).toBe(false);
    expect(response?.headers.get("cache-control")).toBe("no-store");
  });

  it("returns structured ServerFunctionError data using the shared serializer", async () => {
    const handler = createServerFunctionHandler({
      resolveWithCaptures: true,
      resolve: () => () => {
        throw new ServerFunctionError("Access denied", {
          code: "FORBIDDEN",
          status: 403,
          details: { role: "guest", retry: false },
        });
      },
    });

    const response = await handler(createRpcRequest(createPayload()));
    expect(response?.status).toBe(403);
    const payload = await response!.json() as {
      version: number;
      ok: boolean;
      error: { name: string; code: string; details: unknown };
    };
    expect(payload.version).toBe(1);
    expect(payload.ok).toBe(false);
    expect(payload.error.name).toBe("ServerFunctionError");
    expect(payload.error.code).toBe("FORBIDDEN");
    expect(deserializeServerFunctionValue(payload.error.details)).toEqual({
      role: "guest",
      retry: false,
    });
  });

  it("returns null for requests outside the configured endpoint", async () => {
    const handler = createServerFunctionHandler();
    await expect(handler(new Request("https://app.test/other"))).resolves.toBeNull();
  });
});
