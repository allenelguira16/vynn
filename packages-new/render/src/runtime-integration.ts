import {
  configureReactivityRuntime,
  getOwner,
  type Owner
} from "@vynn-new/reactivity";
export { enterAsyncBoundary, getAsyncBoundary } from "@vynn-new/reactivity";
export type { AsyncBoundaryHandler } from "@vynn-new/reactivity";

export type ErrorBoundaryHandler = (error: unknown) => void;

const errorBoundaries = new WeakMap<Owner, ErrorBoundaryHandler | null>();

function findBoundary<T>(owner: Owner | null, map: WeakMap<Owner, T | null>): T | undefined {
  let current = owner;
  while (current) {
    if (map.has(current)) return map.get(current) ?? undefined;
    current = current.parent;
  }
  return undefined;
}

export function enterErrorBoundary(handler: ErrorBoundaryHandler | null): void {
  const owner = getOwner();
  if (!owner) throw new Error("[Vynn] enterErrorBoundary() requires an active Owner.");
  errorBoundaries.set(owner, handler);
}

export function getErrorBoundary(): ErrorBoundaryHandler | undefined {
  return findBoundary(getOwner(), errorBoundaries);
}

configureReactivityRuntime({ getErrorBoundary });
