import type { JSX } from "../types/jsx";

import { isHydrationClaimActive } from "@vynn/render/internal/client/hydration-runtime";
import { enterAsyncBoundary } from "../context/async-boundary";
import { isPromiseFromLazy } from "./lazy-metadata";
import { createOwner, getOwner, runWithOwner } from "@vynn/reactivity/internal/life-cycle/owner";
import { untrack } from "@vynn/reactivity/internal/reactivity/effect";
import { $state } from "@vynn/reactivity/internal/reactivity/state";
import { $cmpnt } from "@vynn/render";
import { $if } from "@vynn/render";
import { SSR_NODE, createSSRAsync, resolveNode } from "@vynn/render/internal/render/resolve-node";
import { memo } from "@vynn/render/internal/utils/memo";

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

      // The async boundary callback may run while a short-lived render
      // generation is active. Promise settlement belongs to the Await scope,
      // not whichever renderer happened to discover the pending read.
      const clearPending = () => {
        if (runtimeOwner.disposed) return;

        runWithOwner(runtimeOwner, () => {
          pendingPromises.delete(promise);
          isPending.value = pendingPromises.size > 0;
        });
      };

      void promise.then(clearPending, clearPending);
    });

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
