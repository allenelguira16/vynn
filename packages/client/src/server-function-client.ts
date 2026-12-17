import {
  DEFAULT_SERVER_FUNCTION_ENDPOINT,
  SERVER_FUNCTION_ID_RE,
  ServerFunctionError,
  type ServerFunctionErrorData,
} from "@vynn/reactivity";
import {
  deserializeServerFunctionValue,
  serializeServerFunctionValue,
} from "@vynn/reactivity/internal";

export type ClientServerFunctionOptions = {
  endpoint?: string;
  getCaptures?: () => unknown[];
};
export type ClientServerFunctionCaptureProvider = () => unknown[];
export type ServerFunction = (...args: never[]) => unknown;
export type ServerFunctionInvocationOptions = { signal?: AbortSignal };
type ClientServerFunctionPayload = {
  version?: number;
  ok?: unknown;
  value?: unknown;
  error?: string | ServerFunctionErrorData;
};
type ServerFunctionInvoker = (args: unknown[], options?: ServerFunctionInvocationOptions) => Promise<unknown>;
const SERVER_FUNCTION_INVOKE = Symbol.for("vynn.server-function.invoke");

function toServerFunctionError(payload: ClientServerFunctionPayload | undefined, status: number): Error {
  const error = payload?.error;
  if (
    payload?.version === 1 &&
    error !== null &&
    typeof error === "object" &&
    typeof error.message === "string" &&
    typeof error.status === "number" &&
    typeof error.code === "string"
  ) {
    let details = error.details;
    if (details !== undefined) {
      try { details = deserializeServerFunctionValue(details); }
      catch { details = undefined; }
    }
    return ServerFunctionError.from({
      name: typeof error.name === "string" ? error.name : "ServerFunctionError",
      message: error.message,
      code: error.code,
      status: error.status,
      ...(details === undefined ? {} : { details }),
    });
  }
  if (typeof error === "string") return new Error(error);
  return new Error("Vynn server function request failed (" + status + ").");
}

export function createServerReference<T extends ServerFunction>(
  id: string,
  options: ClientServerFunctionOptions | ClientServerFunctionCaptureProvider = {},
): T {
  if (!SERVER_FUNCTION_ID_RE.test(id)) throw new TypeError("[Vynn] Invalid server-function ID.");
  const normalized = typeof options === "function" ? { getCaptures: options } : options;
  const endpoint = normalized.endpoint || DEFAULT_SERVER_FUNCTION_ENDPOINT;

  const invoke: ServerFunctionInvoker = async (args, invocationOptions = {}) => {
    const captures = normalized.getCaptures?.() ?? [];
    if (!Array.isArray(captures)) throw new TypeError("[Vynn] Server-function captures must be an array.");
    if (captures.length > 100) throw new RangeError("[Vynn] Server functions support at most 100 captured values.");

    const response = await fetch(endpoint, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        version: 1,
        id,
        args: serializeServerFunctionValue(args),
        captures: serializeServerFunctionValue(captures),
      }),
      signal: invocationOptions.signal,
    });

    let payload: ClientServerFunctionPayload | undefined;
    try { payload = await response.json() as ClientServerFunctionPayload; }
    catch { payload = undefined; }
    if (!response.ok || payload?.ok !== true) throw toServerFunctionError(payload, response.status);
    return payload.version === 1 ? deserializeServerFunctionValue(payload.value) : payload.value;
  };

  const reference = (...args: unknown[]) => invoke(args);
  Object.defineProperty(reference, "name", { value: "serverReference" });
  Object.defineProperty(reference, SERVER_FUNCTION_INVOKE, { value: invoke });
  return reference as unknown as T;
}

export function invokeServerFunction<T extends (...args: never[]) => unknown>(
  reference: T,
  args: Parameters<T>,
  options: ServerFunctionInvocationOptions = {},
): ReturnType<T> {
  const invoker = (reference as unknown as { [SERVER_FUNCTION_INVOKE]?: ServerFunctionInvoker })[SERVER_FUNCTION_INVOKE];
  if (invoker) return invoker(args as unknown[], options) as ReturnType<T>;
  if (options.signal) {
    throw new TypeError("[Vynn] AbortSignal options require a generated Vynn server-function reference.");
  }
  return reference(...args) as ReturnType<T>;
}
