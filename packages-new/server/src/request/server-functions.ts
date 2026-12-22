import type { ServerFunctionContextAdapter } from "@vynn-new/server-functions/server";
import {
  createRequestContext,
  getCurrentRequestContext,
  runWithRequestContext,
  type RequestContext
} from "./context.js";

const SERVER_FUNCTION_ID = Symbol.for("vynn-new.server-function.id");
const SERVER_FUNCTION_SIGNAL = Symbol.for("vynn-new.server-function.signal");

/** Returns the active VRE2 server-function invocation metadata, if present. */
export function getCurrentServerFunctionInvocation():
  | { readonly id: string; readonly signal: AbortSignal }
  | undefined {
  const context = getCurrentRequestContext();
  const id = context?.locals.get(SERVER_FUNCTION_ID);
  if (typeof id !== "string") return undefined;

  const signal = context?.locals.get(SERVER_FUNCTION_SIGNAL);
  return {
    id,
    signal: signal instanceof AbortSignal ? signal : context!.signal
  };
}

/**
 * Bridges the framework-agnostic RPC handler into VRE2's request AsyncLocalStorage.
 * Server functions therefore share the same request, response, and locals APIs as SSR.
 */
export const serverFunctionContextAdapter: ServerFunctionContextAdapter<RequestContext> = {
  getCurrentRequestContext,

  isContextForRequest: (context, request) => context.request === request,

  createContext: ({ request, functionId, signal }) => {
    const context = createRequestContext(request);
    context.locals.set(SERVER_FUNCTION_ID, functionId);
    context.locals.set(SERVER_FUNCTION_SIGNAL, signal);
    return context;
  },

  runWithContext: (context, callback) =>
    runWithRequestContext(context, () => callback()),

  runWithInvocation: <T>(functionId: string, callback: () => T): T => {
    const context = getCurrentRequestContext();
    if (!context) return callback();

    const previous = context.locals.get(SERVER_FUNCTION_ID);
    context.locals.set(SERVER_FUNCTION_ID, functionId);

    let result: T;
    try {
      result = callback();
    } catch (error) {
      if (previous === undefined) context.locals.delete(SERVER_FUNCTION_ID);
      else context.locals.set(SERVER_FUNCTION_ID, previous);
      throw error;
    }

    if (
      result !== null &&
      (typeof result === "object" || typeof result === "function") &&
      "then" in result
    ) {
      return Promise.resolve(result).finally(() => {
        if (previous === undefined) context.locals.delete(SERVER_FUNCTION_ID);
        else context.locals.set(SERVER_FUNCTION_ID, previous);
      }) as T;
    }

    if (previous === undefined) context.locals.delete(SERVER_FUNCTION_ID);
    else context.locals.set(SERVER_FUNCTION_ID, previous);
    return result;
  },

  getResponse: context => ({
    get status() {
      return context.response.status ?? 200;
    },
    set status(status: number) {
      context.response.status = status;
    },
    headers: context.response.headers
  })
};
