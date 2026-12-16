import { createOwner, disposeOwner, getOwner, runWithOwner } from "@vynn/reactivity";
import { getOwnerContext, setOwnerContext } from "@vynn/reactivity/internal";
import { setServerResponseStatusWriter } from "./server-response";
import type { ServerResponseState } from "./render-to-server";

export type ServerRequestCookieOptions = {
  domain?: string;
  expires?: Date;
  httpOnly?: boolean;
  maxAge?: number;
  path?: string;
  sameSite?: "Strict" | "Lax" | "None";
  secure?: boolean;
};

export class RequestContextLocals extends Map<unknown, unknown> {
  override get<T = unknown>(key: unknown): T | undefined {
    return super.get(key) as T | undefined;
  }
  override set<T>(key: unknown, value: T): this {
    return super.set(key, value);
  }
}

export interface RequestContext {
  readonly request: Request;
  readonly functionId: string | null;
  readonly signal: AbortSignal;
  readonly response: ServerResponseState;
  readonly cookies: {
    get(name: string): string | undefined;
    set(name: string, value: string, options?: ServerRequestCookieOptions): void;
    delete(name: string, options?: Omit<ServerRequestCookieOptions, "expires" | "maxAge">): void;
  };
  readonly locals: RequestContextLocals;
}

const REQUEST_CONTEXT = Symbol.for("vynn.server-request-context.v1");
const responseStatusOverrides = new WeakSet<object>();

function trackResponseStatus(response: ServerResponseState): void {
  if (responseStatusOverrides.has(response)) return;
  let status = response.status;
  Object.defineProperty(response, "status", {
    configurable: true,
    enumerable: true,
    get: () => status,
    set: (value: number) => {
      if (!Number.isInteger(value) || value < 200 || value > 599) {
        throw new RangeError("[Vynn] Server response status must be an integer between 200 and 599.");
      }
      status = value;
      responseStatusOverrides.add(response);
    },
  });
}

export function hasServerResponseStatusOverride(response: ServerResponseState): boolean {
  return responseStatusOverrides.has(response);
}

function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    const value = part.slice(separator + 1).trim();
    try { return decodeURIComponent(value); } catch { return value; }
  }
  return undefined;
}

function serializeCookie(name: string, value: string, options: ServerRequestCookieOptions): string {
  if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) throw new TypeError("[Vynn] Invalid cookie name.");
  const parts = [name + "=" + encodeURIComponent(value)];
  if (options.maxAge !== undefined) {
    if (!Number.isInteger(options.maxAge)) throw new TypeError("[Vynn] Cookie maxAge must be an integer.");
    parts.push("Max-Age=" + options.maxAge);
  }
  if (options.domain) {
    if (/[\r\n;]/.test(options.domain)) throw new TypeError("[Vynn] Invalid cookie domain.");
    parts.push("Domain=" + options.domain);
  }
  if (options.path) {
    if (/[\r\n;]/.test(options.path)) throw new TypeError("[Vynn] Invalid cookie path.");
    parts.push("Path=" + options.path);
  }
  if (options.expires) {
    if (Number.isNaN(options.expires.getTime())) throw new TypeError("[Vynn] Cookie expires must be a valid date.");
    parts.push("Expires=" + options.expires.toUTCString());
  }
  if (options.httpOnly) parts.push("HttpOnly");
  if (options.secure) parts.push("Secure");
  if (options.sameSite) {
    if (!["Strict", "Lax", "None"].includes(options.sameSite)) throw new TypeError("[Vynn] Invalid cookie SameSite option.");
    parts.push("SameSite=" + options.sameSite);
  }
  return parts.join("; ");
}

export function createServerRequestContext(
  request: Request,
  response: ServerResponseState,
  signal: AbortSignal = request.signal,
  locals?: Map<unknown, unknown>,
): RequestContext {
  trackResponseStatus(response);
  const requestLocals = locals instanceof RequestContextLocals
    ? locals
    : new RequestContextLocals(locals);
  const context: RequestContext = {
    request,
    functionId: null,
    signal,
    response,
    cookies: {
      get: name => readCookie(request, name),
      set: (name, value, options = {}) => {
        response.headers.append("set-cookie", serializeCookie(name, value, options));
      },
      delete: (name, options = {}) => {
        response.headers.append("set-cookie", serializeCookie(name, "", {
          ...options, expires: new Date(0), maxAge: 0,
        }));
      },
    },
    locals: requestLocals,
  };
  createdContexts.add(context);
  return context;
}

export function setServerRequestContext(context: RequestContext): void {
  setOwnerContext(REQUEST_CONTEXT, context);
}

function getSetCookieValues(headers: Headers): string[] {
  const getSetCookie = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  if (typeof getSetCookie === "function") {
    const values = getSetCookie.call(headers);
    if (values.length > 0) return values;
  }
  const value = headers.get("set-cookie");
  return value ? [value] : [];
}

export function applyServerRequestContextResponse(
  response: Response,
  context: RequestContext,
): Response {
  const hasHeaders = [...context.response.headers.keys()].length > 0;
  const hasStatus = hasServerResponseStatusOverride(context.response);
  if (!hasHeaders && !hasStatus) return response;

  const headers = new Headers(response.headers);
  const contextCookies = getSetCookieValues(context.response.headers);
  context.response.headers.forEach((value, name) => {
    if (name.toLowerCase() !== "set-cookie") headers.set(name, value);
  });

  const existingCookies = getSetCookieValues(headers);
  for (const cookie of contextCookies) {
    if (!existingCookies.includes(cookie)) {
      headers.append("set-cookie", cookie);
      existingCookies.push(cookie);
    }
  }

  const status = hasStatus ? context.response.status : response.status;
  const bodyless = status === 204 || status === 205 || status === 304;
  if (bodyless && response.body) {
    void response.body.cancel().catch(() => undefined);
  }

  return new Response(bodyless ? null : response.body, {
    status,
    statusText: response.statusText,
    headers,
  });
}

export type ServerFunctionContextInput = {
  request: Request;
  functionId?: string | null;
  signal?: AbortSignal;
  response?: { status?: number; headers?: HeadersInit; nonce?: string };
  locals?: Map<unknown, unknown>;
};

const createdContexts = new WeakSet<object>();
let activeInvocationContext: RequestContext | undefined;

export function createServerFunctionContext(input: ServerFunctionContextInput): RequestContext {
  const response: ServerResponseState = {
    status: input.response?.status ?? 200,
    headers: new Headers(input.response?.headers),
    ...(input.response?.nonce === undefined ? {} : { nonce: input.response.nonce }),
  };
  const context = createServerRequestContext(input.request, response, input.signal ?? input.request.signal, input.locals);
  if (input.functionId == null) return context;

  const invocationContext: RequestContext = { ...context, functionId: input.functionId };
  createdContexts.add(invocationContext);
  return invocationContext;
}

export function runWithServerFunctionContext<T>(
  contextOrInput: RequestContext | ServerFunctionContextInput,
  callback: (context: RequestContext) => T,
): T {
  const context = createdContexts.has(contextOrInput as object)
    ? contextOrInput as RequestContext
    : createServerFunctionContext(contextOrInput as ServerFunctionContextInput);
  const install = () => {
    setServerRequestContext(context);
    setServerResponseStatusWriter(status => { context.response.status = status; });
    return callback(context);
  };

  const activeOwner = getOwner();
  if (activeOwner) return install();

  const owner = createOwner(null);
  try {
    return runWithOwner(owner, install);
  } finally {
    disposeOwner(owner);
  }
}

export function runWithServerFunctionInvocation<T>(
  functionId: string,
  callback: (context?: RequestContext) => T,
): T {
  const current = getCurrentRequestContext();
  if (!current) return callback(undefined);

  const invocationContext: RequestContext = { ...current, functionId };
  const previous = activeInvocationContext;
  activeInvocationContext = invocationContext;
  try {
    return callback(invocationContext);
  } finally {
    activeInvocationContext = previous;
  }
}

export function getCurrentRequestContext(): RequestContext | undefined {
  return activeInvocationContext ?? getOwnerContext<RequestContext>(REQUEST_CONTEXT);
}

export function getRequestContext(): RequestContext {
  const context = getCurrentRequestContext();
  if (!context) {
    throw new Error("[Vynn] No request context is active. Use getRequestContext() during SSR Owner execution; pass the context explicitly across native await boundaries.");
  }
  return context;
}
