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

let integration: ReactivityRuntimeIntegration | undefined;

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
