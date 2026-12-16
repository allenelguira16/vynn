import {
  $state,
  createOwner,
  disposeOwner,
  getOwner,
  runWithOwner,
} from "@vynn/reactivity";
import { NotReadyError, setOwnerErrorHandler } from "@vynn/reactivity/internal";
import type { Renderable, RenderNode } from "@vynn/render";
import { getRenderHost } from "@vynn/render/internal";
import { setRenderErrorBoundary } from "./error-boundary";

export type CatchProps = {
  children?: Renderable;
  fallback?: (error: Error, reset: () => void) => Renderable;
};

function normalizeError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value), { cause: value });
}

/**
 * Captures errors raised by a child Owner subtree and renders a fallback.
 * Errors from the fallback itself continue to an outer error boundary.
 */
export function Catch(props: CatchProps): () => RenderNode[] {
  const host = getRenderHost();
  const parent = getOwner();

  if (!parent) {
    throw new Error("[vynn]: Catch() must run inside a render Owner.");
  }

  const boundaryOwner = createOwner(parent);
  let contentOwner = createOwner(boundaryOwner);
  const failure = runWithOwner(boundaryOwner, () => $state<Error | undefined>());
  let hasError = false;
  let fallbackOwner: ReturnType<typeof createOwner> | undefined;
  let content: RenderNode[] = [];

  const handleError = (cause: unknown): boolean => {
    // Suspension belongs to Await/async boundaries, not to error boundaries.
    if (cause instanceof NotReadyError || hasError) return false;
    hasError = true;
    const error = normalizeError(cause);
    failure.value = error;

    try {
      disposeOwner(contentOwner);
    } catch (cleanupError) {
      failure.value = new AggregateError(
        [error, cleanupError],
        "[vynn]: An error occurred while disposing a failed Catch subtree.",
      );
    }

    return true;
  };

  const renderFallback = (error: Error): RenderNode[] => {
    if (!fallbackOwner || fallbackOwner.disposed || fallbackOwner.disposing) {
      fallbackOwner = createOwner(boundaryOwner);
    }

    return runWithOwner(fallbackOwner, () =>
      host.resolveChildren(() => props.fallback?.(error, reset)),
    );
  };

  const renderErrorFallback = (cause: unknown): readonly RenderNode[] | undefined => {
    if (!handleError(cause)) return undefined;
    return renderFallback(failure.value ?? normalizeError(cause));
  };

  const renderContent = (): void => {
    try {
      content = runWithOwner(contentOwner, () =>
        host.resolveChildren(() => props.children),
      );
    } catch (cause) {
      if (cause instanceof NotReadyError) throw cause;
      handleError(cause);
    }
  };

  const reset = (): void => {
    if (!hasError) return;
    hasError = false;

    if (!contentOwner.disposed && !contentOwner.disposing) {
      try {
        disposeOwner(contentOwner);
      } catch (cause) {
        handleError(cause);
        return;
      }
    }

    if (fallbackOwner && !fallbackOwner.disposed && !fallbackOwner.disposing) {
      disposeOwner(fallbackOwner);
    }
    fallbackOwner = undefined;
    contentOwner = createOwner(boundaryOwner);
    failure.value = undefined;
    renderContent();
  };

  setOwnerErrorHandler(boundaryOwner, handleError);
  runWithOwner(boundaryOwner, () => setRenderErrorBoundary(renderErrorFallback));
  renderContent();

  return () => {
    const error = failure.value;
    if (!error) {
      if (fallbackOwner && !fallbackOwner.disposed && !fallbackOwner.disposing) {
        disposeOwner(fallbackOwner);
      }
      fallbackOwner = undefined;
      return content;
    }

    return renderFallback(error);
  };
}
