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
