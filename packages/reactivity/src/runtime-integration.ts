/**
 * Optional host hooks used by rendering and application runtimes.
 *
 * The reactivity package owns no renderer, suspense, or error-boundary
 * implementation. A host may provide these capabilities during module setup.
 */
export type ReactivityRuntimeIntegration = {
  getErrorBoundary?: () => ((error: Error) => void) | undefined;
  getAsyncBoundary?: () => ((promise: Promise<unknown>) => void) | undefined;
  areHydrationClaimsDisabled?: () => boolean;
  withHydrationClaimsDisabled?: <T>(callback: () => T) => T;
  /** Capture the active renderer hydration cursor before a render-effect attempt. */
  beginHydrationAttempt?: () => unknown;
  /** Restore the captured cursor when a render-effect attempt suspends. */
  rollbackHydrationAttempt?: (snapshot: unknown) => void;
};

import { getOwner, type Owner } from "./life-cycle/owner.js";

export type AsyncBoundaryHandler = (promise: Promise<unknown>) => void;
const asyncBoundaries = new WeakMap<Owner, AsyncBoundaryHandler | null>();

function findAsyncBoundary(owner: Owner | null): AsyncBoundaryHandler | undefined {
  let current = owner;
  while (current) {
    if (asyncBoundaries.has(current)) return asyncBoundaries.get(current) ?? undefined;
    current = current.parent;
  }
  return undefined;
}

/** Installs the async-read handler on the current Owner. */
export function enterAsyncBoundary(handler: AsyncBoundaryHandler | null): void {
  const owner = getOwner();
  if (!owner) throw new Error("[Vynn] enterAsyncBoundary() requires an active Owner.");
  asyncBoundaries.set(owner, handler);
}

/** Resolves the nearest async boundary for the current Owner. */
export function getAsyncBoundary(): AsyncBoundaryHandler | undefined {
  return findAsyncBoundary(getOwner());
}

let integration: ReactivityRuntimeIntegration | undefined;

configureReactivityRuntime({ getAsyncBoundary });

export function configureReactivityRuntime(
  next: ReactivityRuntimeIntegration,
): void {
  integration = { ...integration, ...next };
}

export function getRuntimeErrorBoundary():
  | ((error: Error) => void)
  | undefined {
  return integration?.getErrorBoundary?.();
}

/** Returns the active host async boundary, when the host provides one. */
export function getRuntimeAsyncBoundary():
  | ((promise: Promise<unknown>) => void)
  | undefined {
  return integration?.getAsyncBoundary?.();
}

export function areRuntimeHydrationClaimsDisabled(): boolean {
  return integration?.areHydrationClaimsDisabled?.() ?? false;
}

export function withRuntimeHydrationClaimsDisabled<T>(
  callback: () => T,
): T {
  return integration?.withHydrationClaimsDisabled
    ? integration.withHydrationClaimsDisabled(callback)
    : callback();
}

/** Capture an optional host hydration cursor for the next render-effect attempt. */
export function beginRuntimeHydrationAttempt(): unknown {
  return integration?.beginHydrationAttempt?.();
}

/** Restore a host hydration cursor after a suspended render-effect attempt. */
export function rollbackRuntimeHydrationAttempt(snapshot: unknown): void {
  if (snapshot !== undefined) integration?.rollbackHydrationAttempt?.(snapshot);
}
