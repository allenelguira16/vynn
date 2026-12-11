import type { JSX } from "../types/jsx";

import { isHydrationClaimActive } from "../client/hydration-runtime";
import { enterAsyncBoundary } from "../context/async-boundary";
import { isPromiseFromLazy } from "./lazy-metadata";
import { bindOwner, createOwner, getOwner, runWithOwner } from "../life-cycle/owner";
import { untrack } from "../reactivity/effect";
import { NotReadyError } from "../reactivity/async/not-ready-error";
import { $state } from "../reactivity/state";
import { $cmpnt } from "../render/$cmpnt";
import { $if } from "../render/$if";
import { SSR_NODE, createSSRAsync, resolveNode } from "../render/resolve-node";
import { memo } from "../utils/memo";

/**
 * Displays a fallback while the children are initially loading.
 *
 * By default, the fallback is shown only during the first pending state.
 * Set `suspense` to show it again whenever the children start another async
 * operation.
 *
 * @param props The fallback content, children, and suspense behavior.
 * @returns The rendered content.
 */
export const Await = $cmpnt(function Await(props: {
  fallback?: JSX.Element;
  suspense?: boolean;
  children: JSX.Element;
}): JSX.Element {
  const owner = getOwner()!;
  const runtimeOwner = createOwner(owner, { identity: false });

  // Resolve the complete branch while the boundary Owner is active.
  // Merely reading props.children here is insufficient because the renderer
  // invokes function-valued children after this memo getter has returned.
  const fallback = memo(() =>
    runWithOwner(runtimeOwner, () =>
      resolveNode(() => props.fallback) as unknown as JSX.Element,
    ),
  );
  const children = memo(() =>
    runWithOwner(runtimeOwner, () =>
      resolveNode(() => props.children) as unknown as JSX.Element,
    ),
  );

  if (import.meta.env.SSR) {
    return runWithOwner(runtimeOwner, () => {
      const pending: Promise<any>[] = [];

      enterAsyncBoundary((promise) => {
        pending.push(promise);
      });

      try {
        children();
      } finally {
        if (!pending.length) {
          return resolveNode(children);
        }

        return createSSRAsync(
          () => resolveNode(fallback) as unknown as SSR_NODE[],
          () => resolveNode(children) as unknown as SSR_NODE[],
          pending,
        ) as unknown as JSX.Element;
      }
    });
  }

  return runWithOwner(runtimeOwner, () => untrack(() => {
    let isResolved = false;
    const isPending = $state(false);
    const pendingPromises = new Set<Promise<unknown>>();

    enterAsyncBoundary((promise) => {
      const shouldShowFallback = !isResolved || props.suspense;
      const isHydratingLazyPromise = isPromiseFromLazy(promise) && isHydrationClaimActive();

      if (!shouldShowFallback || isHydratingLazyPromise) return;

      pendingPromises.add(promise);
      isPending.value = true;

      const clearPending = bindOwner(() => {
        pendingPromises.delete(promise);
        isPending.value = pendingPromises.size > 0;
      });

      void promise.then(clearPending, clearPending);
    });

    // Probe the child branch while the async boundary is active, before $if
    // chooses its initial branch. A direct async-store read can throw while
    // generated JSX children are being resolved. Without this probe, $if tries
    // to create the children branch first and the pending read escapes before
    // the fallback branch can be mounted.
    try {
      children();
    } catch (error) {
      if (!(error instanceof NotReadyError)) throw error;
    }

    try {
      return $if(
        () => isPending.value,
        () => fallback(),
        () => children(),
        { keepAlive: true },
      );
    } finally {
      isResolved = true;
    }
  }));
});
