import {
  getOwnerContextMap,
  type Owner
} from "../life-cycle/owner";

export type ErrorBoundary = (error: Error) => void;
export type AsyncBoundary = (promise: Promise<unknown>) => void;

const ERROR_BOUNDARY = Symbol("vynn.core.error-boundary");
const ASYNC_BOUNDARY = Symbol("vynn.core.async-boundary");

function getNearest<T>(
  owner: Owner | null,
  key: symbol
): T | undefined {
  let current = owner;

  while (current) {
    if (current.context?.has(key)) {
      return current.context.get(key) as T | undefined;
    }
    current = current.parent;
  }

  return undefined;
}

export function setErrorBoundary(
  owner: Owner,
  boundary: ErrorBoundary | undefined
): void {
  getOwnerContextMap(owner).set(ERROR_BOUNDARY, boundary);
}

export function getErrorBoundary(owner: Owner | null): ErrorBoundary | undefined {
  return getNearest<ErrorBoundary>(owner, ERROR_BOUNDARY);
}

export function setAsyncBoundary(
  owner: Owner,
  boundary: AsyncBoundary | undefined
): void {
  getOwnerContextMap(owner).set(ASYNC_BOUNDARY, boundary);
}

export function getAsyncBoundary(owner: Owner | null): AsyncBoundary | undefined {
  return getNearest<AsyncBoundary>(owner, ASYNC_BOUNDARY);
}
