import { createOwner, disposeOwner, runWithOwner } from "@vynn/reactivity";
import { setServerResponseStatusWriter } from "./server-response";
import {
  applyServerRequestContextResponse,
  createServerRequestContext,
  setServerRequestContext,
  type RequestContext,
} from "./request-context";

export type VynnMiddleware = (
  context: RequestContext,
  next: () => Promise<Response>,
) => Response | Promise<Response>;

export type VynnRequestHandler = (
  request: Request,
  context: RequestContext,
) => Response | Promise<Response>;

function isWebResponse(value: unknown): value is Response {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as {
    status?: unknown;
    headers?: { forEach?: unknown };
    body?: { getReader?: unknown } | null;
    arrayBuffer?: unknown;
  };
  return (
    typeof candidate.status === "number" &&
    typeof candidate.headers?.forEach === "function" &&
    "body" in value &&
    (candidate.body === null ||
      (typeof candidate.body === "object" &&
        candidate.body !== null &&
        typeof candidate.body.getReader === "function")) &&
    typeof candidate.arrayBuffer === "function"
  );
}

/**
 * Composes the ordered middleware list around a Fetch-compatible request
 * handler. The context argument remains available across native await
 * boundaries; getRequestContext() is only active during synchronous Owner
 * execution, just like the rest of the reactivity runtime.
 */
export function createMiddlewareHandler(
  middleware: VynnMiddleware | readonly VynnMiddleware[] | null | undefined,
  handler: VynnRequestHandler,
): (request: Request) => Promise<Response> {
  const stack: VynnMiddleware[] =
    middleware == null
      ? []
      : typeof middleware === "function"
        ? [middleware]
        : [...middleware];

  if (!stack.every(item => typeof item === "function")) {
    throw new TypeError("[Vynn] Middleware must be a function or an array of functions.");
  }
  if (typeof handler !== "function") {
    throw new TypeError("[Vynn] A request handler must be a function.");
  }

  return async request => {
    const response = { status: 200, headers: new Headers() };
    const context = createServerRequestContext(request, response);
    const owner = createOwner(null);

    runWithOwner(owner, () => {
      setServerRequestContext(context);
      setServerResponseStatusWriter(status => {
        context.response.status = status;
      });
    });

    let lastIndex = -1;
    const invoke = <T>(callback: () => T): T => runWithOwner(owner, callback);

    const dispatch = async (index: number): Promise<Response> => {
      if (index <= lastIndex) {
        throw new Error("[Vynn] Middleware called next() more than once.");
      }
      lastIndex = index;

      const current = stack[index];
      let result: unknown;
      try {
        result = current
          ? await invoke(() => current(context, () => dispatch(index + 1)))
          : await invoke(() => handler(request, context));
      } catch (error) {
        if (!isWebResponse(error)) throw error;
        result = error;
      }

      if (!isWebResponse(result)) {
        throw new TypeError(
          "[Vynn] Middleware and handlers must return a Fetch Response. Return next() to continue the chain.",
        );
      }
      return result;
    };

    try {
      const result = await dispatch(0);
      return applyServerRequestContextResponse(result, context);
    } finally {
      disposeOwner(owner);
    }
  };
}
