/**
 * Optional host hooks used by Vynn's renderer/runtime.
 *
 * The reactivity package stays independent from renderer and error-boundary
 * implementations. A host configures these hooks once during module setup.
 */
export type ReactivityRuntimeIntegration = {
  getErrorBoundary?: () => ((error: Error) => void) | undefined;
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
