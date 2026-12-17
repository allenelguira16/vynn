/**
 * Optional framework-host integration.
 * The renderer stays independent from Vynn's ErrorBoundary implementation.
 */
export type RenderRuntimeIntegration = {
  getErrorBoundary?: () => ((error: Error) => void) | undefined;
};

let integration: RenderRuntimeIntegration | undefined;

export function configureRenderRuntime(next: RenderRuntimeIntegration): void {
  integration = { ...integration, ...next };
}

export function getRenderErrorBoundary(): ((error: Error) => void) | undefined {
  return integration?.getErrorBoundary?.();
}
