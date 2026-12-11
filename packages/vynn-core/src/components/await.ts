import type { JSX } from "../types/jsx";

import {
  beginHydrationClaim,
  beginHydrationDiagnostics,
  commitHydrationClaim,
  commitHydrationDiagnostics,
  isHydrationClaimActive,
  rollbackHydrationClaim,
  rollbackHydrationDiagnostics,
} from "../client/hydration-runtime";
import { enterAsyncBoundary } from "../context/async-boundary";
import { isPromiseFromLazy } from "./lazy-metadata";
import { createOwner, getOwner, runWithOwner } from "../life-cycle/owner";
import { untrack } from "../reactivity/effect";
import { NotReadyError } from "../reactivity/async/not-ready-error";
import { $state } from "../reactivity/state";
import { $cmpnt } from "../render/$cmpnt";
import { $if } from "../render/$if";
import { $scope } from "../render/$scope";
import { createRenderSlotAccessor, invalidateChildren } from "../render/render-slot";
import { SSR_NODE, createSSRAsync, resolveNode } from "../render/resolve-node";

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

  // Keep the original child slots intact. The branch renderer resolves them
  // in a tracked computation so accessors such as $for can publish later updates.
  const fallback = () =>
    runWithOwner(runtimeOwner, () => props.fallback);
  // Await children own one stable private hydration range. Keep the scope
  // and its Owner across the probe and the actual branch render so both passes
  // use the same SSR identity and private claim queues.
  let scopedChildren: JSX.Element;
  let hasScopedChildren = false;
  const children = () =>
    runWithOwner(runtimeOwner, () => {
      if (!hasScopedChildren) {
        scopedChildren = $scope(() => (() => props.children) as unknown as JSX.Element);
        hasScopedChildren = true;
      }

      return scopedChildren;
    });

  if (import.meta.env.SSR) {
    return runWithOwner(runtimeOwner, () => {
      const pending: Promise<any>[] = [];

      enterAsyncBoundary((promise) => {
        pending.push(promise);
      });

      try {
        resolveNode(children);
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

      // The promise may be registered while a speculative children tree is
      // active. That tree can be discarded when it suspends, so completion
      // must update Await's stable Owner rather than the transient child Owner.
      const clearPending = () => {
        if (runtimeOwner.disposed) return;

        runWithOwner(runtimeOwner, () => {
          pendingPromises.delete(promise);
          isPending.value = pendingPromises.size > 0;
        });
      };

      void promise.then(clearPending, clearPending);
    });

    // Probe the child branch while the async boundary is active, before $if
    // chooses its initial branch. A direct async-store read can throw while
    // generated JSX children are being resolved. Without this probe, $if tries
    // to create the children branch first and the pending read escapes before
    // the fallback branch can be mounted.
    const hydrationClaim = beginHydrationClaim();
    const hydrationDiagnostics = beginHydrationDiagnostics();

    let probedChildren: Node[] | undefined;

    try {
      probedChildren = resolveNode(children);
      commitHydrationClaim(hydrationClaim);
      commitHydrationDiagnostics(hydrationDiagnostics);
    } catch (error) {
      // A pending child may have claimed and synchronized part of the server
      // fallback before its async read suspended. Restore those claims, DOM
      // mutations, and diagnostics so fallback hydration starts from clean SSR.
      rollbackHydrationClaim(hydrationClaim);
      rollbackHydrationDiagnostics(hydrationDiagnostics);

      if (error instanceof NotReadyError) {
        probedChildren = undefined;
        // The child slot may have memoized a structure containing a server
        // text node claimed from the fallback. Rebuild that slot when the
        // resolved branch becomes active instead of reusing the fallback node.
        invalidateChildren(props);
      } else {
        throw error;
      }
    }

    try {
      // A successful probe already claimed and synchronized the server nodes.
      // Reuse those exact nodes for the branch's first render, while resolving
      // the source once without claims so the render effect still subscribes
      // to every reactive child slot. Later updates resolve normally without
      // attempting to consume the hydration queues again.
      const branchChildren =
        probedChildren === undefined
          ? children
          : createRenderSlotAccessor(
              () => {
                const nextChildren = resolveNode(children, false);
                const initialChildren = probedChildren;
                probedChildren = undefined;

                return initialChildren ?? (nextChildren as unknown as JSX.Element);
              },
              () => ({ owner: runtimeOwner }),
            );

      return $if(
        () => isPending.value,
        () => fallback(),
        () => (branchChildren === children ? children() : branchChildren),
        { keepAlive: true },
      );
    } finally {
      isResolved = true;
    }
  }));
});
