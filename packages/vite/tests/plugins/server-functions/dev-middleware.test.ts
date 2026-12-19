import type { IncomingMessage, ServerResponse } from "node:http";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import type { ViteDevServer } from "vite";

import { describe, expect, it, vi } from "vitest";

import { registerServerFunctionDevMiddleware } from "../../../src/plugins/server-functions/dev-middleware.ts";
import { createServerFunctionHandler } from "../../../../server-function/src/server/handler.ts";
import {
  deserializeServerFunctionValue,
  serializeServerFunctionValue,
} from "../../../../server-function/src/shared/serialization.ts";

type Middleware = (
  request: IncomingMessage,
  response: ServerResponse,
  next: (error?: Error) => void,
) => void;

type HandlerOptions = {
  endpoint: string;
  allowedOrigins: string[];
  resolveWithCaptures: boolean;
  resolve(id: string): unknown;
};

type TestResponse = ServerResponse & {
  body: string;
  headers: Map<string, string>;
  ended: Promise<void>;
};

function createServer(
  runner?: { import(id: string): Promise<Record<string, unknown>> },
  legacyImport?: (id: string) => Promise<Record<string, unknown>>,
) {
  let middleware: Middleware | undefined;
  let onChange: ((file: string) => void) | undefined;

  const server = {
    environments: runner ? { ssr: { runner } } : {},
    ssrLoadModule: legacyImport,
    middlewares: {
      use(callback: Middleware) {
        middleware = callback;
      },
    },
    watcher: {
      on(event: string, callback: (file: string) => void) {
        if (event === "change") onChange = callback;
      },
    },
    config: {
      server: { headers: { "x-vite-header": "present" } },
    },
  } as unknown as ViteDevServer;

  return {
    server,
    getMiddleware: () => middleware,
    emitChange(file: string) {
      onChange?.(file);
    },
  };
}

function createRequest(url: string): IncomingMessage {
  return {
    url,
    method: "GET",
    headers: { host: "app.test" },
    socket: { encrypted: false },
  } as unknown as IncomingMessage;
}

function createResponse(): TestResponse {
  let resolveEnd!: () => void;
  const ended = new Promise<void>((resolve) => {
    resolveEnd = resolve;
  });
  const headers = new Map<string, string>();
  const chunks: string[] = [];

  const response = Object.assign(new EventEmitter(), {
    statusCode: 0,
    headersSent: false,
    destroyed: false,
    writableEnded: false,
    body: "",
    headers,
    ended,
    setHeader(name: string, value: string) {
      headers.set(name.toLowerCase(), value);
    },
    getHeader(name: string) {
      return headers.get(name.toLowerCase());
    },
    removeHeader(name: string) {
      headers.delete(name.toLowerCase());
    },
    write(chunk: string | Uint8Array) {
      this.headersSent = true;
      chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString());
      return true;
    },
    end(chunk?: string | Uint8Array) {
      if (chunk) chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString());
      this.body = chunks.join("");
      this.headersSent = true;
      this.writableEnded = true;
      resolveEnd();
    },
    destroy() {
      this.destroyed = true;
      this.emit("close");
      resolveEnd();
    },
  });

  return response as unknown as TestResponse;
}

async function dispatch(
  middleware: Middleware,
  url: string,
  request: IncomingMessage = createRequest(url),
): Promise<
  | { kind: "response"; response: TestResponse }
  | { kind: "next"; error?: Error; response: TestResponse }
> {
  const response = createResponse();
  let resolveNext!: (error?: Error) => void;
  const nextCalled = new Promise<Error | undefined>((resolve) => {
    resolveNext = resolve;
  });

  middleware(request, response, (error) => resolveNext(error));

  const result = await Promise.race([
    response.ended.then(() => ({ kind: "response" as const, response })),
    nextCalled.then((error) => ({ kind: "next" as const, error, response })),
  ]);

  return result;
}

function expectResponse(
  result: Awaited<ReturnType<typeof dispatch>>,
): TestResponse {
  if (result.kind === "next") {
    throw result.error ?? new Error("The middleware passed the request to next().");
  }

  return result.response;
}

const reference = {
  id: "action-ref",
  moduleId: "/project/src/actions.ts",
  exportName: "runAction",
};

describe("server-function development middleware", () => {
  it("passes through requests that do not target the configured endpoint", async () => {
    const runner = { import: vi.fn(async () => ({})) };
    const { server, getMiddleware } = createServer(runner);
    registerServerFunctionDevMiddleware(server, {
      endpoint: "/rpc",
      allowedOrigins: [],
      isDevelopment: true,
      refsById: new Map(),
    });

    const result = await dispatch(getMiddleware()!, "/page");

    expect(result.kind).toBe("next");
    expect(runner.import).not.toHaveBeenCalled();
  });

  it("uses the SSR module runner, resolves extracted implementations, and writes the response", async () => {
    const options: HandlerOptions[] = [];
    const imports: string[] = [];
    const runner = {
      async import(id: string) {
        imports.push(id);
        if (id === "@vynn/server-function/server") {
          return {
            createServerFunctionHandler(config: HandlerOptions) {
              options.push(config);
              return async () => {
                const implementation = await config.resolve("action-ref") as
                  | ((captures: unknown, value: string) => string)
                  | undefined;
                return new Response(
                  implementation ? implementation({ userId: 1 }, "argument") : "missing",
                );
              };
            },
          };
        }

        if (id === "@vynn/server") {
          return { serverFunctionContextAdapter: {} };
        }

        if (id === reference.moduleId) {
          return {
            runAction: (captures: { userId: number }, value: string) =>
              `${captures.userId}:${value}`,
          };
        }

        throw new Error(`Unexpected module import: ${id}`);
      },
    };
    const { server, getMiddleware } = createServer(runner);

    registerServerFunctionDevMiddleware(server, {
      endpoint: "/rpc",
      allowedOrigins: ["https://trusted.test"],
      isDevelopment: true,
      refsById: new Map([[reference.id, reference]]),
    });

    const result = expectResponse(await dispatch(getMiddleware()!, "/rpc"));

    expect(result.statusCode).toBe(200);
    expect(result.body).toBe("1:argument");
    expect(result.headers.get("content-type")).toContain("text/plain");
    expect(result.headers.get("x-vite-header")).toBe("present");
    expect(options[0]).toMatchObject({
      endpoint: "/rpc",
      allowedOrigins: ["https://trusted.test"],
      exposeErrors: true,
      development: true,
      resolveWithCaptures: true,
    });
    expect(imports).toEqual(["@vynn/server-function/server", "@vynn/server", reference.moduleId]);
  });


  it("executes a CSR-transformed server function through the real RPC handler", async () => {
    const id = "vynn_0123456789abcdefabcd";
    const captures = [{ userId: 42 }];
    const args = ["argument"];
    const implementation = (receivedCaptures: typeof captures, value: string) => ({
      userId: receivedCaptures[0].userId,
      value,
    });
    const contextAdapter = {
      getCurrentRequestContext: () => undefined,
      isContextForRequest: (context: { request: Request }, request: Request) =>
        context.request === request,
      createContext: ({ request, functionId, signal }: {
        request: Request;
        functionId: string;
        signal: AbortSignal;
      }) => ({
        request,
        functionId,
        signal,
        response: { status: 201, headers: new Headers({ "x-server-function": "handled" }) },
      }),
      runWithContext: <T>(_context: unknown, callback: () => T) => callback(),
      runWithInvocation: <T>(_functionId: string, callback: () => T) => callback(),
      getResponse: (context: { response: { status: number; headers: Headers } }) =>
        context.response,
    };
    const runner = {
      async import(moduleId: string) {
        if (moduleId === "@vynn/server-function/server") {
          return { createServerFunctionHandler };
        }
        if (moduleId === "@vynn/server") {
          return { serverFunctionContextAdapter: contextAdapter };
        }
        if (moduleId === reference.moduleId) {
          return { runAction: implementation };
        }
        throw new Error("Unexpected module import: " + moduleId);
      },
    };
    const { server, getMiddleware } = createServer(runner);
    registerServerFunctionDevMiddleware(server, {
      endpoint: "/rpc",
      allowedOrigins: [],
      isDevelopment: true,
      refsById: new Map([[id, { ...reference, id }]]),
    });

    const body = JSON.stringify({
      version: 1,
      id,
      args: serializeServerFunctionValue(args),
      captures: serializeServerFunctionValue(captures),
    });
    const request = Object.assign(Readable.from([Buffer.from(body)]), {
      url: "/rpc",
      method: "POST",
      headers: {
        host: "app.test",
        origin: "http://app.test",
        "content-type": "application/json",
      },
      socket: { encrypted: false },
    }) as unknown as IncomingMessage;

    const response = expectResponse(await dispatch(getMiddleware()!, "/rpc", request));
    expect(response.statusCode).toBe(201);
    expect(response.headers.get("x-server-function")).toBe("handled");
    expect(response.headers.get("access-control-allow-origin")).toBe("http://app.test");

    const payload = JSON.parse(response.body) as { version: number; ok: boolean; value: unknown };
    expect(payload.version).toBe(1);
    expect(payload.ok).toBe(true);
    expect(deserializeServerFunctionValue(payload.value)).toEqual({
      userId: 42,
      value: "argument",
    });
  });

  it("does not forward handler errors after the client disconnects", async () => {
    let rejectRuntime!: (reason?: unknown) => void;
    const pendingImport = new Promise<Record<string, unknown>>((_resolve, reject) => {
      rejectRuntime = reject;
    });
    const runner = { import: vi.fn(() => pendingImport) };
    const { server, getMiddleware } = createServer(runner);

    registerServerFunctionDevMiddleware(server, {
      endpoint: "/rpc",
      allowedOrigins: [],
      isDevelopment: true,
      refsById: new Map(),
    });

    const response = createResponse();
    const next = vi.fn();
    getMiddleware()!(createRequest("/rpc"), response, next);

    (response as unknown as { destroyed: boolean }).destroyed = true;
    rejectRuntime(new Error("request aborted"));
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(next).not.toHaveBeenCalled();
  });

  it("passes unknown references to the framework resolver as undefined", async () => {
    let resolved: unknown = "not-called";
    const runner = {
      async import(_id: string) {
        return {
          serverFunctionContextAdapter: {},
          createServerFunctionHandler(config: HandlerOptions) {
            return async () => {
              resolved = await config.resolve("unknown-id");
              return new Response(String(resolved));
            };
          },
        };
      },
    };
    const { server, getMiddleware } = createServer(runner);

    registerServerFunctionDevMiddleware(server, {
      endpoint: "/rpc",
      allowedOrigins: [],
      isDevelopment: false,
      refsById: new Map(),
    });

    expectResponse(await dispatch(getMiddleware()!, "/rpc"));
    expect(resolved).toBeUndefined();
  });

  it("falls back to Vite's legacy SSR loader when no module runner exists", async () => {
    const legacyImport = vi.fn(async (id: string) => {
      if (id === "@vynn/server") return { serverFunctionContextAdapter: {} };
      return { createServerFunctionHandler: () => async () => new Response("legacy") };
    });
    const { server, getMiddleware } = createServer(undefined, legacyImport);

    registerServerFunctionDevMiddleware(server, {
      endpoint: "/rpc",
      allowedOrigins: [],
      isDevelopment: true,
      refsById: new Map(),
    });

    expectResponse(await dispatch(getMiddleware()!, "/rpc"));
    expect(legacyImport).toHaveBeenCalledWith("@vynn/server-function/server");
    expect(legacyImport).toHaveBeenCalledWith("@vynn/server");
  });

  it("forwards missing runners and invalid runtime modules to Vite's error handler", async () => {
    const missingRunner = createServer();
    registerServerFunctionDevMiddleware(missingRunner.server, {
      endpoint: "/rpc",
      allowedOrigins: [],
      isDevelopment: true,
      refsById: new Map(),
    });

    const unavailable = await dispatch(missingRunner.getMiddleware()!, "/rpc");
    expect(unavailable.kind).toBe("next");
    if (unavailable.kind === "next") {
      expect(unavailable.error?.message).toContain("SSR module runner is unavailable");
    }

    const missingFactory = createServer({
      import: async () => ({ notTheFactory: true }),
    });
    registerServerFunctionDevMiddleware(missingFactory.server, {
      endpoint: "/rpc",
      allowedOrigins: [],
      isDevelopment: true,
      refsById: new Map(),
    });

    const invalidRuntime = await dispatch(missingFactory.getMiddleware()!, "/rpc");
    expect(invalidRuntime.kind).toBe("next");
    if (invalidRuntime.kind === "next") {
      expect(invalidRuntime.error?.message).toContain("server-function runtime is unavailable");
    }
  });

  it("reports missing extracted implementations", async () => {
    const runner = {
      async import(id: string) {
        if (id === "@vynn/server-function/server") {
          return {
            createServerFunctionHandler: (config: HandlerOptions) => async () => {
              await config.resolve("action-ref");
              return new Response("unreachable");
            },
          };
        }

        if (id === "@vynn/server") return { serverFunctionContextAdapter: {} };
        return { otherExport: () => "wrong export" };
      },
    };
    const { server, getMiddleware } = createServer(runner);

    registerServerFunctionDevMiddleware(server, {
      endpoint: "/rpc",
      allowedOrigins: [],
      isDevelopment: true,
      refsById: new Map([[reference.id, reference]]),
    });

    const result = await dispatch(getMiddleware()!, "/rpc");
    expect(result.kind).toBe("next");
    if (result.kind === "next") {
      expect(result.error?.message).toContain("did not export implementation runAction");
    }
  });

  it("composes optional middleware and invalidates its cached handler when the file changes", async () => {
    let factoryCalls = 0;
    let middlewareImports = 0;
    const runner = {
      async import(id: string) {
        if (id === "@vynn/server-function/server") {
          return {
            createServerFunctionHandler: () => {
              factoryCalls++;
              return async () => new Response("handled");
            },
          };
        }

        if (id === "/project/src/middleware.ts") {
          middlewareImports++;
          return { default: () => undefined };
        }

        if (id === "@vynn/server") {
          return {
            serverFunctionContextAdapter: {},
            createMiddlewareHandler: (_middleware: unknown, handler: (request: Request) => Promise<Response>) =>
              handler,
          };
        }

        throw new Error(`Unexpected import: ${id}`);
      },
    };
    const { server, getMiddleware, emitChange } = createServer(runner);

    registerServerFunctionDevMiddleware(server, {
      endpoint: "/rpc",
      allowedOrigins: [],
      isDevelopment: true,
      refsById: new Map(),
      middlewareModuleId: "/project/src/middleware.ts",
    });

    const middleware = getMiddleware()!;
    expectResponse(await dispatch(middleware, "/rpc"));
    expectResponse(await dispatch(middleware, "/rpc"));
    expect(factoryCalls).toBe(1);
    expect(middlewareImports).toBe(1);

    emitChange("/project/src/other.ts");
    await dispatch(middleware, "/rpc");
    expect(factoryCalls).toBe(1);

    emitChange("/project/src/middleware.ts");
    await dispatch(middleware, "/rpc");
    expect(factoryCalls).toBe(2);
    expect(middlewareImports).toBe(2);
  });

  it("rejects middleware modules without an export or runtime composition helper", async () => {
    const missingMiddleware = createServer({
      async import(id: string) {
        if (id === "@vynn/server-function/server") {
          return { createServerFunctionHandler: () => async () => new Response("ok") };
        }
        if (id === "/project/src/middleware.ts") return {};
        return {
          serverFunctionContextAdapter: {},
          createMiddlewareHandler: () => async () => new Response("ok"),
        };
      },
    });
    registerServerFunctionDevMiddleware(missingMiddleware.server, {
      endpoint: "/rpc",
      allowedOrigins: [],
      isDevelopment: true,
      refsById: new Map(),
      middlewareModuleId: "/project/src/middleware.ts",
    });

    const noExport = await dispatch(missingMiddleware.getMiddleware()!, "/rpc");
    expect(noExport.kind).toBe("next");
    if (noExport.kind === "next") {
      expect(noExport.error).toBeInstanceOf(TypeError);
      expect(noExport.error?.message).toContain("must export a middleware function or array");
    }

    const missingComposer = createServer({
      async import(id: string) {
        if (id === "@vynn/server-function/server") {
          return { createServerFunctionHandler: () => async () => new Response("ok") };
        }
        if (id === "/project/src/middleware.ts") return { middleware: () => undefined };
        return { serverFunctionContextAdapter: {} };
      },
    });
    registerServerFunctionDevMiddleware(missingComposer.server, {
      endpoint: "/rpc",
      allowedOrigins: [],
      isDevelopment: true,
      refsById: new Map(),
      middlewareModuleId: "/project/src/middleware.ts",
    });

    const noComposer = await dispatch(missingComposer.getMiddleware()!, "/rpc");
    expect(noComposer.kind).toBe("next");
    if (noComposer.kind === "next") {
      expect(noComposer.error?.message).toContain("request middleware runtime is unavailable");
    }
  });

  it("uses optional request middleware aliases and exposes errors only in development by default", async () => {
    let handlerOptions: HandlerOptions | undefined;
    const runner = {
      async import(id: string) {
        if (id === "@vynn/server-function/server") {
          return {
            createServerFunctionHandler: (config: HandlerOptions) => {
              handlerOptions = config;
              return async () => new Response("ok");
            },
          };
        }

        if (id === "/project/src/middleware.ts") {
          return { middleware: () => undefined };
        }

        return {
          serverFunctionContextAdapter: {},
          createMiddlewareHandler: (_middleware: unknown, handler: unknown) => handler,
        };
      },
    };
    const { server, getMiddleware } = createServer(runner);

    registerServerFunctionDevMiddleware(server, {
      endpoint: "/rpc",
      allowedOrigins: [],
      isDevelopment: false,
      refsById: new Map(),
      middlewareModuleId: "/project/src/middleware.ts",
    });

    expectResponse(await dispatch(getMiddleware()!, "/rpc"));
    expect(handlerOptions?.exposeErrors).toBe(false);
    expect(handlerOptions?.development).toBe(false);
  });
});
