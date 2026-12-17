import { describe, expect, it } from "vitest";

import {
  createServerFunctionHandler as createServerFunctionHandlerCore,
  createServerReference,
  getServerFunctionImplementation,
  ServerFunctionError,
  serializeServerFunctionValue,
  type ServerFunctionHandlerOptions,
  type ServerFunctionImplementation,
} from "@vynn/server-function/server";
import {
  createServerFunctionContext,
  getCurrentRequestContext,
  getRequestContext,
  runWithServerFunctionContext,
  serverFunctionContextAdapter,
  type RequestContext,
} from "../../../src/server/request-context";

function createServerFunctionHandler(
  options: ServerFunctionHandlerOptions<RequestContext> = {},
) {
  return createServerFunctionHandlerCore({
    ...options,
    context: options.context ?? serverFunctionContextAdapter,
  });
}

const ENDPOINT = "https://app.test/__vynn/server-function";
const FUNCTION_ID = "vynn_0123456789abcdef0123";

function createRequest(
  payload: unknown,
  options: {
    method?: string;
    url?: string;
    origin?: string | null;
    contentType?: string;
    headers?: HeadersInit;
    raw?: boolean;
  } = {},
): Request {
  const method = options.method ?? "POST";
  const headers = new Headers(options.headers);

  if (options.origin === null) {
    headers.delete("origin");
  } else {
    headers.set("origin", options.origin ?? headers.get("origin") ?? "https://app.test");
  }

  if (options.contentType === "") {
    headers.delete("content-type");
  } else if (method !== "OPTIONS") {
    headers.set(
      "content-type",
      options.contentType ?? headers.get("content-type") ?? "application/json",
    );
  }

  const body = options.raw
    ? String(payload)
    : typeof payload === "string"
      ? payload
      : JSON.stringify(payload);

  return new Request(options.url ?? ENDPOINT, {
    method,
    headers,
    ...(method === "GET" || method === "HEAD" || method === "OPTIONS" ? {} : { body }),
  });
}

function createPayload(args: unknown[] = [], captures: unknown[] = []) {
  return {
    version: 1,
    id: FUNCTION_ID,
    args: serializeServerFunctionValue(args),
    captures: serializeServerFunctionValue(captures),
  };
}

describe("server/functions/handler.ts", () => {
  it("returns null when a request does not target the server-function endpoint", async () => {
    const handler = createServerFunctionHandler();

    await expect(
      handler(createRequest({}, { url: "https://app.test/other" })),
    ).resolves.toBeNull();
  });

  it("rejects unsupported methods and cross-origin requests", async () => {
    const handler = createServerFunctionHandler();

    const methodResponse = await handler(createRequest({}, { method: "GET" }));
    expect(methodResponse?.status).toBe(405);
    expect(methodResponse?.headers.get("allow")).toBe("POST, OPTIONS");
    expect(methodResponse?.headers.get("access-control-allow-origin")).toBe("https://app.test");

    const originResponse = await handler(createRequest(createPayload(), {
      origin: "https://attacker.test",
    }));
    expect(originResponse?.status).toBe(403);
    await expect(originResponse?.json()).resolves.toMatchObject({
      error: "Cross-origin request rejected.",
    });
  });

  it("allows explicitly configured origins and rejects missing origins", async () => {
    const handler = createServerFunctionHandler({
      allowedOrigins: ["https://trusted.test"],
      resolve: () => (value: unknown) => value,
    });

    const allowed = await handler(createRequest(createPayload(["ok"]), {
      origin: "https://trusted.test",
    }));
    expect(allowed?.status).toBe(200);
    expect(allowed?.headers.get("access-control-allow-origin")).toBe("https://trusted.test");
    expect(allowed?.headers.get("access-control-allow-credentials")).toBe("true");
    expect(allowed?.headers.get("vary")).toContain("Origin");

    const missing = await handler(createRequest(createPayload(), { origin: null }));
    expect(missing?.status).toBe(403);
  });


  it("uses Fetch Metadata as defense in depth for cross-site RPC requests", async () => {
    const handler = createServerFunctionHandler({
      resolve: () => (value: unknown) => value,
    });

    const untrusted = await handler(createRequest(createPayload(["blocked"]), {
      headers: { "sec-fetch-site": "cross-site" },
    }));
    expect(untrusted?.status).toBe(403);

    const explicitlyTrustedHandler = createServerFunctionHandler({
      allowedOrigins: ["https://trusted.test"],
      resolve: () => (value: unknown) => value,
    });
    const trusted = await explicitlyTrustedHandler(
      createRequest(createPayload(["allowed"]), {
        origin: "https://trusted.test",
        headers: { "sec-fetch-site": "cross-site" },
      }),
    );
    expect(trusted?.status).toBe(200);
  });

  it("handles exact-origin credentialed CORS preflights for POST JSON", async () => {
    const handler = createServerFunctionHandler({
      allowedOrigins: ["https://trusted.test"],
      resolve: () => (value: unknown) => value,
    });

    const preflight = await handler(createRequest(undefined, {
      method: "OPTIONS",
      origin: "https://trusted.test",
      headers: {
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type",
      },
    }));

    expect(preflight?.status).toBe(204);
    expect(preflight?.headers.get("access-control-allow-origin")).toBe("https://trusted.test");
    expect(preflight?.headers.get("access-control-allow-credentials")).toBe("true");
    expect(preflight?.headers.get("access-control-allow-methods")).toBe("POST");
    expect(preflight?.headers.get("access-control-allow-headers")).toBe("content-type");
    expect(preflight?.headers.get("access-control-max-age")).toBe("600");
    expect(preflight?.headers.get("vary")).toContain("Origin");
  });

  it("rejects unapproved preflight methods and headers", async () => {
    const handler = createServerFunctionHandler({ allowedOrigins: ["https://trusted.test"] });
    const method = await handler(createRequest(undefined, {
      method: "OPTIONS",
      origin: "https://trusted.test",
      headers: { "access-control-request-method": "DELETE" },
    }));
    expect(method?.status).toBe(405);

    const headers = await handler(createRequest(undefined, {
      method: "OPTIONS",
      origin: "https://trusted.test",
      headers: {
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type, x-admin-token",
      },
    }));
    expect(headers?.status).toBe(403);
  });

  it("does not return CORS permission for an untrusted preflight origin", async () => {
    const handler = createServerFunctionHandler({ allowedOrigins: ["https://trusted.test"] });
    const response = await handler(createRequest(undefined, {
      method: "OPTIONS",
      origin: "https://attacker.test",
      headers: { "access-control-request-method": "POST" },
    }));

    expect(response?.status).toBe(403);
    expect(response?.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("validates JSON content type and malformed request bodies", async () => {
    const handler = createServerFunctionHandler();

    const contentType = await handler(createRequest({}, { contentType: "text/plain" }));
    expect(contentType?.status).toBe(415);

    const malformed = await handler(createRequest("{broken-json"));
    expect(malformed?.status).toBe(400);
    await expect(malformed?.json()).resolves.toMatchObject({
      error: "Invalid JSON request body.",
    });
  });

  it("rejects invalid IDs, unsupported versions, and malformed argument payloads", async () => {
    const handler = createServerFunctionHandler();

    const invalidId = await handler(createRequest({
      ...createPayload(),
      id: "not-a-generated-id",
    }));
    expect(invalidId?.status).toBe(400);

    const invalidVersion = await handler(createRequest({
      ...createPayload(),
      version: 2,
    }));
    expect(invalidVersion?.status).toBe(400);

    const invalidArgs = await handler(createRequest({
      version: 1,
      id: FUNCTION_ID,
      args: ["not", "a", "tagged", "tuple"],
      captures: serializeServerFunctionValue([]),
    }));
    expect(invalidArgs?.status).toBe(400);
  });

  it("enforces the configured request body size limit", async () => {
    const handler = createServerFunctionHandler({ maxRequestBytes: 16 });
    const response = await handler(
      createRequest('{"payload":"' + "x".repeat(100) + '"}'),
    );

    expect(response?.status).toBe(413);
    await expect(response?.json()).resolves.toMatchObject({
      error: "Request body too large.",
    });
  });

  it("runs resolved implementations and serializes their return values", async () => {
    const handler = createServerFunctionHandler({
      resolve: (id) =>
        id === FUNCTION_ID
          ? (left: unknown, right: unknown) => ({
              total: Number(left) + Number(right),
              label: "sum",
            })
          : undefined,
    });

    const response = await handler(createRequest(createPayload([20, 22])));
    expect(response?.status).toBe(200);

    const payload = (await response?.json()) as {
      version: number;
      ok: boolean;
      value: unknown;
    };

    expect(payload.version).toBe(1);
    expect(payload.ok).toBe(true);
    expect(payload.value).toEqual(serializeServerFunctionValue({
      total: 42,
      label: "sum",
    }));
  });

  it("passes compiler captures before arguments when capture-aware resolution is enabled", async () => {
    const handler = createServerFunctionHandler({
      resolveWithCaptures: true,
      resolve: () =>
        (captures: unknown[], value: unknown) => ({
          prefix: captures[0],
          value,
        }),
    });

    const response = await handler(createRequest(createPayload(["item"], ["captured"])));
    const payload = (await response?.json()) as { value: unknown };

    expect(payload.value).toEqual(
      serializeServerFunctionValue({ prefix: "captured", value: "item" }),
    );
  });

  it("uses the resolver as an allowlist and returns 404 for unknown functions", async () => {
    const handler = createServerFunctionHandler({
      resolve: () => undefined,
    });

    const response = await handler(createRequest(createPayload()));
    expect(response?.status).toBe(404);
    await expect(response?.json()).resolves.toMatchObject({
      error: "Unknown Vynn server function.",
    });
  });

  it("supports legacy JSON-only request and response payloads", async () => {
    const handler = createServerFunctionHandler({
      resolve: () => (value: unknown) => ({ echoed: value }),
    });

    const response = await handler(
      createRequest({ id: FUNCTION_ID, args: ["legacy"] }),
    );
    const payload = (await response?.json()) as {
      version?: number;
      ok: boolean;
      value: unknown;
    };

    expect(response?.status).toBe(200);
    expect(payload.version).toBeUndefined();
    expect(payload.ok).toBe(true);
    expect(payload.value).toEqual({ echoed: "legacy" });
  });

  it("shares request context with the implementation and applies response metadata", async () => {
    const handler = createServerFunctionHandler({
      resolve: () => async (value: unknown) => {
        const context = getRequestContext();
        const request = context.request;
        expect(context.functionId).toBe(FUNCTION_ID);
        context.response.status = 201;
        context.response.headers.set("x-function", "created");
        context.response.headers.set("vary", "Accept-Encoding");
        context.cookies.set("session", "active", { httpOnly: true });
        context.cookies.set("theme", "dark", { sameSite: "Lax" });
        await Promise.resolve();
        // RequestContext is explicit across await boundaries; retain the
        // captured object instead of relying on implicit Owner activation.
        expect(context.request).toBe(request);
        expect(getCurrentRequestContext()).toBeUndefined();

        return { value };
      },
    });

    const response = await handler(createRequest(createPayload(["record"])));
    expect(response?.status).toBe(201);
    expect(response?.headers.get("x-function")).toBe("created");
    expect(response?.headers.get("vary")).toContain("Accept-Encoding");
    expect(response?.headers.get("vary")).toContain("Origin");
    expect(response?.headers.get("set-cookie")).toContain("session=active");
    expect(response?.headers.get("set-cookie")).toContain("theme=dark");
    const getSetCookie = (response?.headers as Headers & { getSetCookie?: () => string[] } | undefined)
      ?.getSetCookie;
    if (typeof getSetCookie === "function" && response) {
      expect(getSetCookie.call(response.headers)).toEqual([
        "session=active; HttpOnly",
        "theme=dark; SameSite=Lax",
      ]);
    }

    const payload = (await response?.json()) as { value: unknown };
    expect(payload.value).toEqual(serializeServerFunctionValue({ value: "record" }));
  });

  it("returns safe errors for thrown errors unless development details are enabled", async () => {
    const implementation: ServerFunctionImplementation = () => {
      throw new Error("database password leaked");
    };
    const productionHandler = createServerFunctionHandler({
      resolve: () => implementation,
    });
    const developmentHandler = createServerFunctionHandler({
      resolve: () => implementation,
      exposeErrors: true,
    });

    const productionResponse = await productionHandler(createRequest(createPayload()));
    const productionPayload = (await productionResponse?.json()) as {
      error: { message: string };
    };
    expect(productionResponse?.status).toBe(500);
    expect(productionPayload.error.message).toBe("Server function failed.");

    const developmentResponse = await developmentHandler(createRequest(createPayload()));
    const developmentPayload = (await developmentResponse?.json()) as {
      error: { message: string };
    };
    expect(developmentPayload.error.message).toBe("database password leaked");
  });

  it("preserves explicitly exposed ServerFunctionError details", async () => {
    const handler = createServerFunctionHandler({
      resolve: () => () => {
        throw new ServerFunctionError("Record is locked", {
          code: "RECORD_LOCKED",
          status: 409,
          details: { id: 7 },
        });
      },
    });

    const response = await handler(createRequest(createPayload()));
    const payload = (await response?.json()) as {
      error: { message: string; code: string; status: number; details: unknown };
    };

    expect(response?.status).toBe(409);
    expect(payload.error).toMatchObject({
      message: "Record is locked",
      code: "RECORD_LOCKED",
      status: 409,
    });
    expect(payload.error.details).toEqual(serializeServerFunctionValue({ id: 7 }));
  });

  it("returns a serialization error when an implementation returns a cyclic value", async () => {
    const cyclic: { self?: unknown } = {};
    cyclic.self = cyclic;

    const handler = createServerFunctionHandler({
      resolve: () => () => cyclic,
    });

    const response = await handler(createRequest(createPayload()));
    const payload = (await response?.json()) as {
      error: { code: string; message: string };
    };

    expect(response?.status).toBe(500);
    expect(payload.error.code).toBe("SERIALIZATION_ERROR");
    expect(payload.error.message).toBe("Server function returned a non-serializable value.");
  });


  it("validates handler options before accepting requests", () => {
    for (const endpoint of ["rpc", "//other.test/rpc", "/rpc?mode=1", "/rpc#fragment"]) {
      expect(() => createServerFunctionHandler({ endpoint })).toThrow(
        "endpoint must be an absolute pathname without a query or hash",
      );
    }

    for (const maxRequestBytes of [0, -1, 1.5, Number.MAX_SAFE_INTEGER]) {
      expect(() => createServerFunctionHandler({ maxRequestBytes })).toThrow(RangeError);
    }

    expect(() => createServerFunctionHandler({ allowedOrigins: ["ftp://app.test"] }))
      .toThrow("Allowed origins must use http or https");
  });

  it("registers direct server references and exposes their implementation", () => {
    const id = "vynn_1123456789abcdef0123";
    const implementation = ((value: unknown) => ({ value })) as (...args: never[]) => unknown;
    const reference = createServerReference(implementation, id);

    expect(reference).toBe(implementation);
    expect(getServerFunctionImplementation(id)).toBe(implementation);
    expect((reference as unknown as (value: unknown) => unknown)("direct"))
      .toEqual({ value: "direct" });

    expect(() => createServerReference(implementation, "invalid-id")).toThrow(TypeError);
    expect(() => createServerReference(null as never, id)).toThrow(TypeError);
  });

  it("registers capture-aware implementations and reads captures for each call", () => {
    const id = "vynn_2123456789abcdef0123";
    let capture = "first";
    const implementation = ((captures: unknown[], value: unknown) => ({
      capture: captures[0],
      value,
    })) as unknown as (...args: never[]) => unknown;

    const reference = createServerReference(implementation, id, () => [capture]);
    const directCall = reference as unknown as (value: unknown) => unknown;

    expect(directCall("one")).toEqual({ capture: "first", value: "one" });

    capture = "second";
    expect(directCall("two")).toEqual({ capture: "second", value: "two" });

    const serverImplementation = getServerFunctionImplementation(id);
    expect(serverImplementation?.("three")).toEqual({
      capture: "second",
      value: "three",
    });
  });

  it("runs a registered implementation when no custom resolver is configured", async () => {
    const id = "vynn_3123456789abcdef0123";
    const implementation = ((value: unknown) => ({ echo: value })) as (...args: never[]) => unknown;
    createServerReference(implementation, id);

    const responseHandler = createServerFunctionHandler();
    const response = await responseHandler(createRequest({
      ...createPayload(["registered"]),
      id,
    }));

    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toMatchObject({
      ok: true,
      value: serializeServerFunctionValue({ echo: "registered" }),
    });
  });

  it("rejects non-object payloads and missing or invalid argument lists", async () => {
    const handler = createServerFunctionHandler();

    for (const body of ["null", "[]", '"text"']) {
      const result = await handler(createRequest(body, { raw: true }));
      expect(result?.status).toBe(400);
      await expect(result?.json()).resolves.toMatchObject({
        error: "Invalid server-function request.",
      });
    }

    const invalidArgs = await handler(createRequest({
      version: 1,
      id: FUNCTION_ID,
      args: serializeServerFunctionValue({ not: "an array" }),
      captures: serializeServerFunctionValue([]),
    }));
    expect(invalidArgs?.status).toBe(400);

    const invalidCaptures = await handler(createRequest({
      version: 1,
      id: FUNCTION_ID,
      args: serializeServerFunctionValue([]),
      captures: serializeServerFunctionValue("not an array"),
    }));
    expect(invalidCaptures?.status).toBe(400);
  });

  it("rejects argument and capture arrays longer than the supported limit", async () => {
    const handler = createServerFunctionHandler();

    const tooManyArguments = await handler(createRequest(createPayload(Array.from({ length: 101 }, (_, i) => i))));
    expect(tooManyArguments?.status).toBe(400);

    const tooManyCaptures = await handler(createRequest(createPayload([], Array.from({ length: 101 }, (_, i) => i))));
    expect(tooManyCaptures?.status).toBe(400);
  });

  it("returns 400 for invalid UTF-8 and a body with no JSON payload", async () => {
    const handler = createServerFunctionHandler();
    const headers = {
      origin: "https://app.test",
      "content-type": "application/json",
    };

    const invalidUtf8 = await handler(new Request(ENDPOINT, {
      method: "POST",
      headers,
      body: Buffer.from([0xff, 0xfe]) as unknown as BodyInit,
    }));
    expect(invalidUtf8?.status).toBe(400);

    const empty = await handler(new Request(ENDPOINT, {
      method: "POST",
      headers,
    }));
    expect(empty?.status).toBe(400);
  });

  it("checks the declared content length before consuming a request body", async () => {
    const handler = createServerFunctionHandler({ maxRequestBytes: 32 });
    const response = await handler(new Request(ENDPOINT, {
      method: "POST",
      headers: {
        origin: "https://app.test",
        "content-type": "application/json",
        "content-length": "100",
      },
      body: "{}",
    }));

    expect(response?.status).toBe(413);
    await expect(response?.json()).resolves.toMatchObject({
      error: "Request body too large.",
    });
  });

  it("supports legacy ServerFunctionError responses without a version envelope", async () => {
    const handler = createServerFunctionHandler({
      resolve: () => () => {
        throw new ServerFunctionError("Legacy conflict", {
          status: 409,
          code: "CONFLICT",
        });
      },
    });
    const response = await handler(createRequest({
      id: FUNCTION_ID,
      args: [],
    }));
    const result = await response?.json() as { version?: number; ok: boolean; error: string };

    expect(response?.status).toBe(409);
    expect(result.version).toBeUndefined();
    expect(result).toMatchObject({ ok: false, error: "Legacy conflict" });
  });

  it("does not expose non-Error thrown values or details that cannot be serialized", async () => {
    const primitiveFailure = createServerFunctionHandler({
      resolve: () => () => {
        throw "sensitive";
      },
      exposeErrors: true,
    });
    const primitiveResponse = await primitiveFailure(createRequest(createPayload()));
    await expect(primitiveResponse?.json()).resolves.toMatchObject({
      error: { name: "ServerFunctionError", message: "Server function failed." },
    });

    const cyclic: { self?: unknown } = {};
    cyclic.self = cyclic;
    const detailsFailure = createServerFunctionHandler({
      resolve: () => () => {
        throw new ServerFunctionError("No details", {
          status: 422,
          code: "INVALID",
          details: cyclic,
        });
      },
    });
    const detailsResponse = await detailsFailure(createRequest(createPayload()));
    const detailsBody = await detailsResponse?.json() as { error: Record<string, unknown> };

    expect(detailsResponse?.status).toBe(422);
    expect(detailsBody.error).not.toHaveProperty("details");
  });

  it("uses a matching active request context instead of creating another one", async () => {
    const incoming = createRequest(createPayload());
    const active = createServerFunctionContext({
      request: incoming,
      functionId: "outer-request",
      signal: incoming.signal,
    });
    const observedContext: { current: ReturnType<typeof getCurrentRequestContext> } = { current: undefined };

    const handler = createServerFunctionHandler({
      resolve: () => () => {
        observedContext.current = getCurrentRequestContext();
        return getRequestContext().functionId;
      },
    });

    const response = await runWithServerFunctionContext(active, () => handler(incoming));

    expect(response?.status).toBe(200);
    expect(observedContext.current).not.toBe(active);
    expect(observedContext.current?.request).toBe(active.request);
    expect(observedContext.current?.response).toBe(active.response);
    expect(observedContext.current?.locals).toBe(active.locals);
    expect(observedContext.current?.functionId).toBe(FUNCTION_ID);
    await expect(response?.json()).resolves.toMatchObject({
      value: serializeServerFunctionValue(FUNCTION_ID),
    });
  });

  it("isolates overlapping server-function invocations and response metadata", async () => {
    const handler = createServerFunctionHandler({
      resolve: () => async (...args: unknown[]) => {
        const value = args[0];
        if (typeof value !== "string") throw new TypeError("Expected a string argument.");

        const context = getRequestContext();
        context.locals.set("request-value", value);
        context.response.headers.set("x-request-value", value);

        await new Promise<void>((resolve) => setImmediate(resolve));

        return {
          requested: value,
          // The captured per-request context remains isolated after await.
          isolated: context.locals.get<string>("request-value"),
        };
      },
    });

    const [first, second] = await Promise.all([
      handler(createRequest(createPayload(["first"]))),
      handler(createRequest(createPayload(["second"]))),
    ]);

    expect(first?.headers.get("x-request-value")).toBe("first");
    expect(second?.headers.get("x-request-value")).toBe("second");
    await expect(first?.json()).resolves.toMatchObject({
      value: serializeServerFunctionValue({ requested: "first", isolated: "first" }),
    });
    await expect(second?.json()).resolves.toMatchObject({
      value: serializeServerFunctionValue({ requested: "second", isolated: "second" }),
    });
  });

  it("returns safe errors when a custom resolver throws", async () => {
    const failure = new Error("resolver failed");
    const handler = createServerFunctionHandler({
      resolve: () => {
        throw failure;
      },
      exposeErrors: true,
    });

    const response = await handler(createRequest(createPayload()));

    expect(response?.status).toBe(500);
    await expect(response?.json()).resolves.toMatchObject({
      error: { message: "resolver failed", name: "Error" },
    });
  });
});
