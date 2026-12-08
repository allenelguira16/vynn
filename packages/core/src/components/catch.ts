import type { JSX } from "../types/jsx";
import {
  createOwner,
  disposeOwner,
  getOwner,
  runWithOwner,
  type Owner
} from "../life-cycle/owner";
import { getErrorBoundary, setErrorBoundary } from "../context/boundaries";
import { $cmpnt } from "../render/component";
import { $nodes } from "../render/nodes";
import { $state } from "../reactivity/state";
import { createSSRErrorBoundary, resolveSSRNodes } from "../server/nodes";
import type { SSR_NODE } from "../server/nodes";

function evaluate(value: unknown): unknown {
  if (typeof value === "function") return evaluate((value as () => unknown)());
  if (Array.isArray(value)) return value.map(evaluate);
  return value;
}

export type CatchProps = {
  fallback?: (error: Error, reset: () => void) => JSX.Element;
  children?: JSX.Element;
};

export const Catch = $cmpnt(function Catch(props: CatchProps): JSX.Element {
  if (import.meta.env.SSR) {
    const owner = getOwner();
    const renderWithOwner = <T>(callback: () => T): T => owner
      ? runWithOwner(owner, callback)
      : callback();

    return createSSRErrorBoundary(
      () => renderWithOwner(() => resolveSSRNodes(evaluate(props.children))),
      error => renderWithOwner(() =>
        resolveSSRNodes(evaluate(props.fallback?.(error, () => {}) ?? null))
      ) as SSR_NODE[]
    ) as unknown as JSX.Element;
  }

  const owner = getOwner();
  if (!owner) throw new Error("[vynn/core] Catch requires an active component owner.");

  const parentBoundary = getErrorBoundary(owner.parent);
  const error = $state<Error | undefined>();
  let contentOwner: Owner | undefined;
  let fallbackOwner: Owner | undefined;

  const reset = () => {
    error.value = undefined;
  };

  const createViewOwner = (boundary: ((error: Error) => void) | undefined): Owner => {
    const viewOwner = createOwner(owner);
    setErrorBoundary(viewOwner, boundary);
    return viewOwner;
  };

  return $nodes(() => {
    const currentError = error.value;

    if (currentError) {
      if (contentOwner && !contentOwner.disposed) disposeOwner(contentOwner);
      contentOwner = undefined;

      if (!fallbackOwner || fallbackOwner.disposed) {
        fallbackOwner = createViewOwner(parentBoundary);
      }

      const activeFallbackOwner = fallbackOwner;
      return runWithOwner(activeFallbackOwner, () => $nodes(
        () => evaluate(props.fallback?.(currentError, reset) ?? null) as JSX.Element,
        undefined,
        activeFallbackOwner
      ));
    }

    if (fallbackOwner && !fallbackOwner.disposed) disposeOwner(fallbackOwner);
    fallbackOwner = undefined;

    if (!contentOwner || contentOwner.disposed) {
      contentOwner = createViewOwner(cause => {
        error.value = cause;
      });
    }

    const activeContentOwner = contentOwner;
    return runWithOwner(activeContentOwner, () => $nodes(
      () => evaluate(props.children) as JSX.Element,
      undefined,
      activeContentOwner
    ));
  });
});
