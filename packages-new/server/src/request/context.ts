import { AsyncLocalStorage } from "node:async_hooks";

export interface RequestResponseState {
  status?: number;
  readonly headers: Headers;
  nonce?: string;
  readonly cookies: string[];
}

export interface RequestContext {
  readonly request: Request;
  readonly signal: AbortSignal;
  readonly locals: Map<string | symbol, unknown>;
  readonly response: RequestResponseState;
}

const requestStorage = new AsyncLocalStorage<RequestContext>();

export function createRequestContext(request: Request): RequestContext {
  return {
    request,
    signal: request.signal,
    locals: new Map(),
    response: {
      headers: new Headers(),
      cookies: []
    }
  };
}

function isRequestContext(value: Request | RequestContext): value is RequestContext {
  return "request" in value && "response" in value && "locals" in value;
}

export function runWithRequestContext<T>(
  request: Request | RequestContext,
  callback: (context: RequestContext) => T
): T {
  const context = isRequestContext(request) ? request : createRequestContext(request);
  return requestStorage.run(context, () => callback(context));
}

export function getCurrentRequestContext(): RequestContext | undefined {
  return requestStorage.getStore();
}

export function applyRequestContextResponse(
  response: Response,
  context: RequestContext
): Response {
  const headers = new Headers(response.headers);
  context.response.headers.forEach((value, name) => headers.set(name, value));
  for (const cookie of context.response.cookies) headers.append("set-cookie", cookie);

  return new Response(response.body, {
    status: context.response.status ?? response.status,
    statusText: response.statusText,
    headers
  });
}
