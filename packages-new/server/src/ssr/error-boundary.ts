import { AsyncLocalStorage } from "node:async_hooks";

export interface SSRExceptionBoundary {
  readonly parent: SSRExceptionBoundary | null;
  render(error: unknown): Promise<string>;
}

const boundaryStorage = new AsyncLocalStorage<SSRExceptionBoundary | null>();

export function getSSRExceptionBoundary(): SSRExceptionBoundary | null {
  return boundaryStorage.getStore() ?? null;
}

export function withSSRExceptionBoundary<T>(
  boundary: SSRExceptionBoundary | null,
  operation: () => T
): T {
  return boundaryStorage.run(boundary, operation);
}
