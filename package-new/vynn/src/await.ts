import {
  createOwner,
  disposeOwner,
  getOwner,
  runWithOwner,
} from "@vynn/reactivity";
import { enterAsyncBoundary, NotReadyError } from "@vynn/reactivity/internal";
import type { Owner } from "@vynn/reactivity";
import type { Renderable, RenderNode } from "@vynn/render";
import { getRenderHost, withRenderAttempt } from "@vynn/render/internal";
import { getRenderErrorBoundary } from "./error-boundary";

export type AwaitProps = {
  children?: Renderable;
  fallback?: Renderable;
  /** Show fallback again when already-rendered children start another async operation. */
  suspense?: boolean;
};

/**
 * Suspends an async child subtree behind fallback content.
 *
 * By default the fallback is only used for the initial pending state. Set
 * suspense to keep a live client boundary that can show the fallback again
 * when descendants later start another async operation.
 */
export function Await(props: AwaitProps): RenderNode | RenderNode[] {
  const host = getRenderHost();
  const parent = getOwner();
  const renderErrorFallback = getRenderErrorBoundary();

  if (!parent) {
    throw new Error("[vynn]: Await() must run inside a render Owner.");
  }
  if (!host.async) {
    throw new Error("[vynn]: Await() requires an async-capable render host.");
  }

  let pendingReads = new Set<Promise<unknown>>();
  let clientFallbackContentOwner: Owner | undefined;
  let serverContentOwner: Owner | undefined;

  const renderContent = (): RenderNode[] => {
    // The client host supplies a fresh Owner for every attempt. Using that
    // Owner is important: a suspended attempt must never leak reactive ranges
    // into the Owner used by a later retry. SSR keeps its established
    // request-scoped content Owner.
    const renderOwner = host.platform === "client"
      ? getOwner() ?? clientFallbackContentOwner
      : serverContentOwner;
    if (!renderOwner) {
      throw new Error("[vynn]: Await() child rendering requires an active Owner.");
    }

    pendingReads = new Set();
    let nodes: RenderNode[] = [];

    withRenderAttempt(renderOwner, () => {
      const restore = enterAsyncBoundary(promise => pendingReads.add(promise));
      try {
        nodes = host.resolveChildren(() => props.children);
      } catch (cause) {
        if (cause instanceof NotReadyError) {
          pendingReads.add(cause.promise);
        } else {
          throw cause;
        }
      } finally {
        restore();
      }
    });

    // The client host retries this callback after each discovered pending
    // promise. Throwing the aggregate makes later reads discoverable as well.
    // SSR retains ServerPending nodes and lets the server serializer await them.
    if (host.platform === "client" && pendingReads.size > 0) {
      throw new NotReadyError(Promise.allSettled([...pendingReads]));
    }

    return nodes;
  };

  // A suspense boundary must exist even when the first render is synchronous,
  // otherwise there is no long-lived Owner scope to observe later pending reads.
  // The client host renders synchronously before returning the boundary range,
  // so a ready child never flashes the fallback.
  if (host.platform === "client" && props.suspense) {
    const boundaryOwner = createOwner(parent);
    const fallbackOwner = createOwner(boundaryOwner);
    clientFallbackContentOwner = createOwner(boundaryOwner);
    try {
      const fallback = runWithOwner(fallbackOwner, () =>
        host.resolveChildren(() => props.fallback),
      );
      return runWithOwner(boundaryOwner, () =>
        host.async!.createBoundary(
          fallback,
          renderContent,
          [],
          fallbackOwner,
          true,
          renderErrorFallback,
        ),
      );
    } catch (cause) {
      disposeOwner(boundaryOwner);
      throw cause;
    }
  }

  // On the client, the initial read is only a probe. If it suspends, dispose
  // every range created by that attempt and let the host own all retry Owners.
  // This prevents stale $for/$nodes Owners from surviving between retries.
  if (host.platform === "client") {
    const initialContentOwner = createOwner(parent);
    let content: RenderNode[] | undefined;
    try {
      content = runWithOwner(initialContentOwner, renderContent);
    } catch (cause) {
      if (!(cause instanceof NotReadyError)) {
        disposeOwner(initialContentOwner);
        throw cause;
      }
      pendingReads.add(cause.promise);
    }

    const promises = new Set(pendingReads);
    if (promises.size === 0) return content!;

    disposeOwner(initialContentOwner);

    const boundaryOwner = createOwner(parent);
    const fallbackOwner = createOwner(boundaryOwner);
    clientFallbackContentOwner = createOwner(boundaryOwner);
    try {
      const fallback = runWithOwner(fallbackOwner, () =>
        host.resolveChildren(() => props.fallback),
      );
      return runWithOwner(boundaryOwner, () =>
        host.async!.createBoundary(
          fallback,
          renderContent,
          [...promises],
          fallbackOwner,
          false,
          renderErrorFallback,
        ),
      );
    } catch (cause) {
      disposeOwner(boundaryOwner);
      throw cause;
    }
  }

  // SSR keeps one request-scoped Owner for the child tree so deferred output
  // and resource snapshots remain attached to the request's render lifetime.
  const boundaryOwner = createOwner(parent);
  serverContentOwner = createOwner(boundaryOwner);
  let content: RenderNode[];
  try {
    content = runWithOwner(serverContentOwner, renderContent);
  } catch (cause) {
    if (!(cause instanceof NotReadyError)) {
      disposeOwner(boundaryOwner);
      throw cause;
    }
    pendingReads.add(cause.promise);
    content = [];
  }

  const promises = new Set(pendingReads);
  if (promises.size === 0) return content;

  const fallbackOwner = createOwner(boundaryOwner);
  try {
    const fallback = runWithOwner(fallbackOwner, () =>
      host.resolveChildren(() => props.fallback),
    );
    return runWithOwner(boundaryOwner, () =>
      host.async!.createBoundary(
        fallback,
        renderContent,
        [...promises],
        fallbackOwner,
        props.suspense ?? false,
        renderErrorFallback,
      ),
    );
  } catch (cause) {
    disposeOwner(boundaryOwner);
    throw cause;
  }
}
