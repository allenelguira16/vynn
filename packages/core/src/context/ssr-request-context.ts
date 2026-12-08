import { getOwner, getOwnerContextMap, type Owner } from "../life-cycle/owner";

const SSR_REQUEST_CONTEXT = Symbol.for("@vynn/core.ssr-request-context");
const responseStatusOverrides = new WeakSet<object>();

export type SSRRequestCookieOptions = {
  domain?: string;
  expires?: Date;
  httpOnly?: boolean;
  maxAge?: number;
  path?: string;
  sameSite?: "Strict" | "Lax" | "None";
  secure?: boolean;
};

export type SSRRequestCookies = {
  get(name: string): string | undefined;
  set(name: string, value: string, options?: SSRRequestCookieOptions): void;
  delete(name: string, options?: Omit<SSRRequestCookieOptions, "expires" | "maxAge">): void;
};

export type SSRResponseContext = {
  status: number;
  headers: Headers;
  nonce?: string;
};

export type SSRRequestContext = {
  request?: Request;
  signal: AbortSignal;
  response: SSRResponseContext;
  cookies: SSRRequestCookies;
  locals: Map<unknown, unknown>;
};

export type SSRRequestContextOptions = {
  request?: Request;
  signal?: AbortSignal;
  nonce?: string;
  response?: {
    status?: number;
    headers?: HeadersInit;
    nonce?: string;
  };
  locals?: Map<unknown, unknown>;
};

function rootOwner(owner: Owner): Owner {
  let current = owner;
  while (current.parent) current = current.parent;
  return current;
}

function validateStatus(status: number): void {
  if (!Number.isInteger(status) || status < 200 || status > 599) {
    throw new RangeError("[vynn/core] SSR response status must be an integer from 200 to 599.");
  }
}

function readRequestCookie(request: Request | undefined, name: string): string | undefined {
  const header = request?.headers.get("cookie");
  if (!header) return undefined;

  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;

    const value = part.slice(separator + 1).trim();
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }

  return undefined;
}

function serializeCookie(
  name: string,
  value: string,
  options: SSRRequestCookieOptions = {}
): string {
  if (!/^[!#$%&'*+.^_|~0-9A-Za-z-]+$/.test(name)) {
    throw new TypeError("[vynn/core] Invalid cookie name.");
  }

  const parts = [name + "=" + encodeURIComponent(value)];

  if (options.maxAge !== undefined) {
    if (!Number.isInteger(options.maxAge)) {
      throw new TypeError("[vynn/core] Cookie maxAge must be an integer.");
    }
    parts.push("Max-Age=" + options.maxAge);
  }

  if (options.domain) {
    if (/[\r\n;]/.test(options.domain)) throw new TypeError("[vynn/core] Invalid cookie domain.");
    parts.push("Domain=" + options.domain);
  }

  if (options.path) {
    if (/[\r\n;]/.test(options.path)) throw new TypeError("[vynn/core] Invalid cookie path.");
    parts.push("Path=" + options.path);
  }

  if (options.expires) {
    if (Number.isNaN(options.expires.getTime())) {
      throw new TypeError("[vynn/core] Cookie expires must be a valid date.");
    }
    parts.push("Expires=" + options.expires.toUTCString());
  }

  if (options.httpOnly) parts.push("HttpOnly");
  if (options.secure) parts.push("Secure");

  if (options.sameSite) {
    if (!["Strict", "Lax", "None"].includes(options.sameSite)) {
      throw new TypeError("[vynn/core] Invalid cookie SameSite option.");
    }
    parts.push("SameSite=" + options.sameSite);
  }

  return parts.join("; ");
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

/** Creates the request context for one SSR root owner. */
export function initializeSSRRequestContext(
  owner: Owner,
  options: SSRRequestContextOptions = {}
): SSRRequestContext {
  const contextMap = getOwnerContextMap(rootOwner(owner));
  const existing = contextMap.get(SSR_REQUEST_CONTEXT) as SSRRequestContext | undefined;
  if (existing) return existing;

  let status = options.response?.status ?? 200;
  validateStatus(status);

  const response: SSRResponseContext = {
    get status() {
      return status;
    },
    set status(value: number) {
      validateStatus(value);
      status = value;
      responseStatusOverrides.add(response);
    },
    headers: new Headers(options.response?.headers),
    nonce: options.response?.nonce ?? options.nonce
  };

  if (options.response?.status !== undefined) responseStatusOverrides.add(response);

  const request = options.request;
  const context: SSRRequestContext = {
    request,
    signal: options.signal ?? request?.signal ?? new AbortController().signal,
    response,
    cookies: {
      get(name) {
        return readRequestCookie(request, name);
      },
      set(name, value, cookieOptions = {}) {
        response.headers.append("set-cookie", serializeCookie(name, value, cookieOptions));
      },
      delete(name, cookieOptions = {}) {
        response.headers.append("set-cookie", serializeCookie(name, "", {
          ...cookieOptions,
          expires: new Date(0),
          maxAge: 0
        }));
      }
    },
    locals: options.locals ?? new Map()
  };

  contextMap.set(SSR_REQUEST_CONTEXT, context);
  return context;
}

/** Reads the request context inherited from the active SSR owner tree. */
export function getSSRRequestContext(): SSRRequestContext {
  let owner = getOwner();

  while (owner) {
    const context = owner.context?.get(SSR_REQUEST_CONTEXT) as SSRRequestContext | undefined;
    if (context) return context;
    owner = owner.parent;
  }

  throw new Error("[vynn/core] No SSR request context is active.");
}

/** Sets the status returned by the current SSR render. */
export function setSSRResponseStatus(status: number): void {
  validateStatus(status);
  getSSRRequestContext().response.status = status;
}

/** Applies SSR response metadata while preserving existing response headers and cookies. */
export function applySSRResponse(response: Response, context: SSRResponseContext): Response {
  const headers = new Headers(response.headers);
  const contextCookies = getSetCookieValues(context.headers);

  context.headers.forEach((value, name) => {
    if (name.toLowerCase() !== "set-cookie") headers.set(name, value);
  });

  const existingCookies = getSetCookieValues(headers);
  for (const cookie of contextCookies) {
    if (existingCookies.includes(cookie)) continue;
    headers.append("set-cookie", cookie);
    existingCookies.push(cookie);
  }

  const status = responseStatusOverrides.has(context) ? context.status : response.status;
  const bodyless = status === 204 || status === 205 || status === 304;

  if (bodyless && response.body) {
    try {
      void response.body.cancel().catch(() => undefined);
    } catch {
      // A locked or already-consumed body cannot be cancelled.
    }
  }

  return new Response(bodyless ? null : response.body, {
    status,
    statusText: response.statusText,
    headers
  });
}
