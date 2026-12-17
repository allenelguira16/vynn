import {
  DEFAULT_MAX_SERVER_FUNCTION_REQUEST_BYTES,
  DEFAULT_SERVER_FUNCTION_ENDPOINT,
  MAX_SERVER_FUNCTION_REQUEST_BYTES,
  SERVER_FUNCTION_ID_RE,
} from "../shared/constants.ts";
import { ServerFunctionError } from "../shared/errors.ts";
import {
  createServerFunctionResponse,
  isAllowedServerFunctionOrigin,
  normalizeServerFunctionOrigin,
} from "../shared/protocol.ts";
import {
  deserializeServerFunctionValue,
  serializeServerFunctionValue,
} from "../shared/serialization.ts";

export type ServerFunctionImplementation = (...args: unknown[]) => unknown;

export type CaptureAwareServerFunctionImplementation = (
  captures: unknown[],
  ...args: unknown[]
) => unknown;

type RegisteredServerFunction = {
  implementation: CaptureAwareServerFunctionImplementation;
  captureAware: boolean;
  getCaptures?: () => unknown[];
  originalImplementation?: ServerFunctionImplementation;
};

export type ServerFunctionResolver = (
  id: string,
) =>
  | ServerFunctionImplementation
  | CaptureAwareServerFunctionImplementation
  | undefined
  | Promise<
      | ServerFunctionImplementation
      | CaptureAwareServerFunctionImplementation
      | undefined
    >;

/**
 * Bridges the transport runtime to an optional framework request-context system.
 * The server-function package stays independent of any specific server runtime.
 */
export type ServerFunctionContextAdapter<TContext extends object = object> = {
  getCurrentRequestContext: () => TContext | undefined;
  isContextForRequest: (context: TContext, request: Request) => boolean;
  createContext: (input: {
    request: Request;
    functionId: string;
    signal: AbortSignal;
  }) => TContext;
  runWithContext: <T>(context: TContext, callback: () => T) => T;
  runWithInvocation: <T>(functionId: string, callback: () => T) => T;
  getResponse: (context: TContext) => { status: number; headers: Headers };
};

type FallbackRequestContext = {
  request: Request;
  functionId: string;
  signal: AbortSignal;
  response: { status: number; headers: Headers };
};

function createFallbackRequestContext(request: Request, functionId: string): FallbackRequestContext {
  return {
    request,
    functionId,
    signal: request.signal,
    response: { status: 200, headers: new Headers() },
  };
}

export type ServerFunctionHandlerOptions<TContext extends object = FallbackRequestContext> = {
  /** Absolute pathname for the RPC endpoint. */
  endpoint?: string;
  /** Maximum accepted request body size. Defaults to 1 MiB. */
  maxRequestBytes?: number;
  /** Additional exact browser origins permitted to call this endpoint. */
  allowedOrigins?: string[];
  /** Include unexpected thrown error messages in responses. Defaults to the development setting. */
  exposeErrors?: boolean;
  /** Treat this handler as a development handler when selecting error details. */
  development?: boolean;
  /** Resolve a function ID to a custom server implementation. */
  resolve?: ServerFunctionResolver;
  /** Marks resolver results as compiler-generated implementations with a captures parameter. */
  resolveWithCaptures?: boolean;
  /** Optional bridge to the hosting server's request-context runtime. */
  context?: ServerFunctionContextAdapter<TContext>;
};

const implementations = new Map<string, RegisteredServerFunction>();

/**
 * Registers a server implementation and returns its callable reference.
 *
 * Manually registered implementations are returned unchanged. Compiler-
 * generated implementations receive a wrapper that supplies their captures.
 */
export function createServerReference<T extends (...args: never[]) => unknown>(
  implementation: T,
  id: string,
  getCaptures?: () => unknown[],
  contextAdapter?: Pick<ServerFunctionContextAdapter<object>, "runWithInvocation">,
): T {
  if (typeof implementation !== "function" || !SERVER_FUNCTION_ID_RE.test(id)) {
    throw new TypeError("[Vynn] Invalid server-function implementation or ID.");
  }

  const invoke = implementation as unknown as (...args: unknown[]) => unknown;

  if (!getCaptures) {
    implementations.set(id, {
      implementation: (_captures, ...args) => invoke(...args),
      captureAware: false,
      originalImplementation: invoke,
    });
    return implementation;
  }

  const serverImplementation =
    implementation as unknown as CaptureAwareServerFunctionImplementation;
  implementations.set(id, {
    implementation: serverImplementation,
    captureAware: true,
    getCaptures,
  });

  const reference = (...args: unknown[]) =>
    contextAdapter
      ? contextAdapter.runWithInvocation(id, () => serverImplementation(getCaptures(), ...args))
      : serverImplementation(getCaptures(), ...args);

  Object.defineProperty(reference, "name", { value: "serverReference" });
  return reference as unknown as T;
}

/** Returns a server implementation previously registered by the compiler output. */
export function getServerFunctionImplementation(
  id: string,
): ServerFunctionImplementation | undefined {
  const registered = implementations.get(id);
  if (!registered) return undefined;

  if (!registered.captureAware) {
    return registered.originalImplementation;
  }

  return (...args) => registered.implementation(registered.getCaptures?.() ?? [], ...args);
}

async function readRequestBody(request: Request, maxBytes: number): Promise<string> {
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw Object.assign(new Error("Request body too large."), { statusCode: 413 });
  }

  if (!request.body) return "";

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;

      total += result.value.byteLength;
      if (total > maxBytes) {
        // The request may be cloned by the caller. Do not await cancellation
        // here because a tee waits for its other branch to be cancelled too.
        void reader.cancel().catch(() => undefined);
        throw Object.assign(new Error("Request body too large."), { statusCode: 413 });
      }

      chunks.push(result.value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // The reader may already have been released by cancellation.
    }
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function validateEndpoint(endpoint: string): void {
  if (
    !endpoint.startsWith("/") ||
    endpoint.startsWith("//") ||
    endpoint.includes("?") ||
    endpoint.includes("#")
  ) {
    throw new Error(
      "[Vynn server functions] endpoint must be an absolute pathname without a query or hash.",
    );
  }
}

function encodeErrorDetails(details: unknown): unknown {
  try {
    return serializeServerFunctionValue(details);
  } catch {
    return undefined;
  }
}

function createErrorResponse(
  error: unknown,
  version: 0 | 1,
  exposeErrors: boolean,
  responseHeaders?: HeadersInit,
): Response {
  if (error instanceof ServerFunctionError) {
    if (version === 0) {
      return createServerFunctionResponse(
        error.status,
        {
          ok: false,
          error: error.message,
        },
        responseHeaders,
      );
    }

    const details = error.details === undefined ? undefined : encodeErrorDetails(error.details);
    return createServerFunctionResponse(
      error.status,
      {
        version: 1,
        ok: false,
        error: {
          name: error.name,
          message: error.message,
          code: error.code,
          status: error.status,
          ...(details === undefined ? {} : { details }),
        },
      },
      responseHeaders,
    );
  }

  const message =
    exposeErrors && error instanceof Error ? error.message : "Server function failed.";

  if (version === 0) {
    return createServerFunctionResponse(500, { ok: false, error: message }, responseHeaders);
  }

  return createServerFunctionResponse(
    500,
    {
      version: 1,
      ok: false,
      error: {
        name: exposeErrors && error instanceof Error ? error.name : "ServerFunctionError",
        message,
        code: "INTERNAL_SERVER_ERROR",
        status: 500,
      },
    },
    responseHeaders,
  );
}


function isFetchMetadataAllowed(
  request: Request,
  origin: string | null,
  allowedOrigins: ReadonlySet<string>,
): boolean {
  const fetchSite = request.headers.get("sec-fetch-site")?.toLowerCase();

  // Origin validation remains mandatory for every invocation. Fetch Metadata
  // adds a second signal: cross-site requests are accepted only for origins
  // that the application explicitly opted into via allowedOrigins.
  if (fetchSite !== "cross-site") return true;
  if (!origin) return false;

  try {
    return allowedOrigins.has(new URL(origin).origin);
  } catch {
    return false;
  }
}

function appendVaryHeader(headers: Headers, value: string): void {
  const current = headers.get("vary");
  if (current?.trim() === "*") return;

  const values = (current ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (!values.some((entry) => entry.toLowerCase() === value.toLowerCase())) {
    headers.set("vary", [...values, value].join(", "));
  }
}

function applyServerFunctionOriginVary(response: Response): Response {
  const headers = new Headers(response.headers);
  appendVaryHeader(headers, "Origin");
  headers.set("cache-control", "no-store");

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function applyServerFunctionCorsHeaders(response: Response, origin: string): Response {
  const headers = new Headers();
  const getSetCookie = (response.headers as Headers & { getSetCookie?: () => string[] })
    .getSetCookie;
  const cookies = typeof getSetCookie === "function" ? getSetCookie.call(response.headers) : [];

  response.headers.forEach((value, name) => {
    if (name.toLowerCase() !== "set-cookie") headers.set(name, value);
  });

  for (const cookie of cookies) headers.append("set-cookie", cookie);
  if (cookies.length === 0 && response.headers.has("set-cookie")) {
    headers.append("set-cookie", response.headers.get("set-cookie") ?? "");
  }

  headers.set("access-control-allow-origin", origin);
  headers.set("access-control-allow-credentials", "true");
  appendVaryHeader(headers, "Origin");

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function createServerFunctionPreflightResponse(request: Request, origin: string): Response {
  const requestedMethod = request.headers.get("access-control-request-method")?.toUpperCase();
  if (requestedMethod !== "POST") {
    return applyServerFunctionCorsHeaders(
      createServerFunctionResponse(
        405,
        { ok: false, error: "Only POST requests are allowed." },
        { allow: "POST, OPTIONS", "cache-control": "no-store" },
      ),
      origin,
    );
  }

  const requestedHeaders = (request.headers.get("access-control-request-headers") ?? "")
    .split(",")
    .map((header) => header.trim().toLowerCase())
    .filter(Boolean);
  if (requestedHeaders.some((header) => header !== "content-type")) {
    return applyServerFunctionCorsHeaders(
      createServerFunctionResponse(
        403,
        {
          ok: false,
          error: "The requested CORS headers are not allowed.",
        },
        { "cache-control": "no-store" },
      ),
      origin,
    );
  }

  return applyServerFunctionCorsHeaders(
    new Response(null, {
      status: 204,
      headers: {
        allow: "POST, OPTIONS",
        "access-control-allow-methods": "POST",
        "access-control-allow-headers": "content-type",
        "access-control-max-age": "600",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    }),
    origin,
  );
}

/**
 * Creates a Fetch-compatible request handler for server-function RPC calls.
 *
 * The resolver is supplied by the build integration. When present, it is the
 * authoritative production allowlist. Runtime-registered implementations are
 * used only when no resolver is supplied.
 *
 * Version 1 requests use Vynn's tagged serializer. Requests without a version
 * continue to use the legacy JSON-only payload for rolling deployments.
 */
export function createServerFunctionHandler<TContext extends object = FallbackRequestContext>(
  options: ServerFunctionHandlerOptions<TContext> = {},
): (request: Request, requestContext?: TContext) => Promise<Response | null> {
  const endpoint = options.endpoint ?? DEFAULT_SERVER_FUNCTION_ENDPOINT;
  validateEndpoint(endpoint);

  const maxRequestBytes = options.maxRequestBytes ?? DEFAULT_MAX_SERVER_FUNCTION_REQUEST_BYTES;
  if (
    !Number.isSafeInteger(maxRequestBytes) ||
    maxRequestBytes < 1 ||
    maxRequestBytes > MAX_SERVER_FUNCTION_REQUEST_BYTES
  ) {
    throw new RangeError(
      "[Vynn server functions] maxRequestBytes must be a safe integer between 1 and " +
        MAX_SERVER_FUNCTION_REQUEST_BYTES +
        ".",
    );
  }

  const allowedOrigins = new Set((options.allowedOrigins ?? []).map(normalizeServerFunctionOrigin));
  const exposeErrors = options.exposeErrors ?? options.development ?? false;

  const handlePostRequest = async (
    request: Request,
    requestContext?: TContext,
  ): Promise<Response> => {
    const contentType = (request.headers.get("content-type") ?? "")
      .split(";", 1)[0]
      .trim()
      .toLowerCase();
    if (contentType !== "application/json") {
      return createServerFunctionResponse(415, {
        ok: false,
        error: "Expected application/json.",
      });
    }

    const requestForPayload = request.clone();
    let rawPayload: unknown;

    try {
      rawPayload = JSON.parse(await readRequestBody(requestForPayload, maxRequestBytes));
    } catch (error) {
      const statusCode = (error as Error & { statusCode?: number }).statusCode === 413 ? 413 : 400;

      // Both branches of a cloned request must be cancelled. Cancelling only
      // the branch being read can leave a streaming request hanging.
      await Promise.all([
        request.body?.cancel().catch(() => undefined),
        requestForPayload.body?.cancel().catch(() => undefined),
      ]);

      return createServerFunctionResponse(statusCode, {
        ok: false,
        error: statusCode === 413 ? "Request body too large." : "Invalid JSON request body.",
      });
    }

    if (!rawPayload || typeof rawPayload !== "object" || Array.isArray(rawPayload)) {
      return createServerFunctionResponse(400, {
        ok: false,
        error: "Invalid server-function request.",
      });
    }

    const payload = rawPayload as Record<string, unknown>;
    const id = payload.id;
    const version: 0 | 1 = payload.version === undefined ? 0 : 1;

    if (
      (payload.version !== undefined && payload.version !== 1) ||
      typeof id !== "string" ||
      !SERVER_FUNCTION_ID_RE.test(id)
    ) {
      return createServerFunctionResponse(400, {
        ok: false,
        error: "Invalid server-function request.",
      });
    }

    let args: unknown[];
    let captures: unknown[];

    try {
      const decodedArgs =
        version === 1 ? deserializeServerFunctionValue(payload.args) : payload.args;
      const decodedCaptures =
        version === 1
          ? deserializeServerFunctionValue(payload.captures ?? serializeServerFunctionValue([]))
          : (payload.captures ?? []);

      if (
        !Array.isArray(decodedArgs) ||
        !Array.isArray(decodedCaptures) ||
        decodedArgs.length > 100 ||
        decodedCaptures.length > 100
      ) {
        throw new TypeError("Invalid argument or capture list.");
      }

      args = decodedArgs;
      captures = decodedCaptures;
    } catch {
      return createServerFunctionResponse(400, {
        ok: false,
        error: "Invalid server-function argument or capture values.",
      });
    }

    try {
      const implementation = options.resolve ? await options.resolve(id) : undefined;
      const registered = options.resolve ? undefined : implementations.get(id);

      if (options.resolve && typeof implementation !== "function") {
        return createServerFunctionResponse(404, {
          ok: false,
          error: "Unknown Vynn server function.",
        });
      }

      if (!options.resolve && !registered) {
        return createServerFunctionResponse(404, {
          ok: false,
          error: "Unknown Vynn server function.",
        });
      }

      const contextAdapter = options.context;
      let responseContext: { status: number; headers: Headers };
      let runWithRequestContext = <T>(callback: () => T): T => callback();

      if (contextAdapter) {
        const activeContext = requestContext ?? contextAdapter.getCurrentRequestContext();
        const context: TContext =
          activeContext && contextAdapter.isContextForRequest(activeContext, request)
            ? activeContext
            : contextAdapter.createContext({
                request,
                functionId: id,
                signal: request.signal,
              });

        responseContext = contextAdapter.getResponse(context);
        runWithRequestContext = (callback) =>
          contextAdapter.runWithContext(context, () =>
            contextAdapter.runWithInvocation(id, callback),
          );
      } else {
        const activeContext = requestContext as FallbackRequestContext | undefined;
        const context =
          activeContext?.request === request
            ? activeContext
            : createFallbackRequestContext(request, id);
        responseContext = context.response;
      }

      const invokeImplementation = () => {
        if (options.resolve) {
          return options.resolveWithCaptures
            ? (implementation as unknown as CaptureAwareServerFunctionImplementation)(
                captures,
                ...args,
              )
            : (implementation as ServerFunctionImplementation)(...args);
        }

        return registered!.implementation(registered!.captureAware ? captures : [], ...args);
      };

      let value: unknown;
      try {
        value = await runWithRequestContext(invokeImplementation);
      } catch (error) {
        return createErrorResponse(error, version, exposeErrors, responseContext.headers);
      }

      let responseValue: unknown = value;
      if (version === 1) {
        try {
          responseValue = serializeServerFunctionValue(value);
        } catch {
          return createServerFunctionResponse(
            500,
            {
              version: 1,
              ok: false,
              error: {
                name: "ServerFunctionError",
                message: "Server function returned a non-serializable value.",
                code: "SERIALIZATION_ERROR",
                status: 500,
              },
            },
            responseContext.headers,
          );
        }
      } else {
        try {
          JSON.stringify({ value });
        } catch {
          return createServerFunctionResponse(
            500,
            {
              ok: false,
              error: "Server function returned a non-serializable value.",
            },
            responseContext.headers,
          );
        }
      }

      const responsePayload =
        version === 1
          ? { version: 1 as const, ok: true as const, value: responseValue }
          : { ok: true as const, value: responseValue };

      return createServerFunctionResponse(
        responseContext.status,
        responsePayload,
        responseContext.headers,
      );
    } catch (error) {
      return createErrorResponse(error, version, exposeErrors);
    }
  };

  return async (request: Request, requestContext?: TContext): Promise<Response | null> => {
    let url: URL;
    try {
      url = new URL(request.url);
    } catch {
      return null;
    }

    if (url.pathname !== endpoint) return null;

    const origin = request.headers.get("origin");
    const originAllowed = isAllowedServerFunctionOrigin(origin, request.url, allowedOrigins);
    const fetchMetadataAllowed = isFetchMetadataAllowed(request, origin, allowedOrigins);

    if (request.method === "OPTIONS") {
      if (!originAllowed || !origin || !fetchMetadataAllowed) {
        return applyServerFunctionOriginVary(
          createServerFunctionResponse(403, {
            ok: false,
            error: "Cross-origin request rejected.",
          }),
        );
      }
      return createServerFunctionPreflightResponse(request, origin);
    }

    if (request.method !== "POST") {
      const response = createServerFunctionResponse(
        405,
        {
          ok: false,
          error: "Method Not Allowed",
        },
        { allow: "POST, OPTIONS" },
      );
      return originAllowed && origin
        ? applyServerFunctionCorsHeaders(response, origin)
        : applyServerFunctionOriginVary(response);
    }

    if (!originAllowed || !origin || !fetchMetadataAllowed) {
      return applyServerFunctionOriginVary(
        createServerFunctionResponse(403, {
          ok: false,
          error: "Cross-origin request rejected.",
        }),
      );
    }

    // Capture a matching active request context before the async body parser
    // yields. Owner activation is synchronous and is not implicitly restored
    // after await boundaries.
    const activeRequestContext = requestContext ?? options.context?.getCurrentRequestContext();
    return applyServerFunctionCorsHeaders(
      await handlePostRequest(request, activeRequestContext),
      origin,
    );
  };
}

export type { ServerFunctionRequestPayload } from "../shared/protocol.ts";
export {
  ServerFunctionError,
  type ServerFunctionErrorData,
  type ServerFunctionErrorOptions,
} from "../shared/errors.ts";
export {
  registerServerFunctionCodec,
  serializeServerFunctionValue,
  deserializeServerFunctionValue,
  type ServerFunctionCodec,
} from "../shared/serialization.ts";
