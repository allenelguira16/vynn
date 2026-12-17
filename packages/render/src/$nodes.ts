import {
  createOwner,
  getOwner,
  $state,
  runWithOwner,
  $renderEffect,
  type Owner,
} from "@vynn/reactivity";
import { getOwnerCleanups, NotReadyError } from "@vynn/reactivity/internal";
import {
  createRenderResourceScopeRunner,
  getRenderOwnerResourceScope,
  getRenderHost,
  withRenderAttempt,
  type RenderNode,
  type Renderable,
} from "./host";
import {
  disposeRenderRange,
  registerRenderRange,
  removeRenderedNode,
} from "./range";

export type ExistingRenderRange = {
  start: RenderNode;
  end: RenderNode;
  nodes: RenderNode[];
  owner?: Owner;
};

export type RenderRangeDisposer = () => void;

function reconcileRange(
  start: RenderNode,
  end: RenderNode,
  previous: readonly RenderNode[],
  next: readonly RenderNode[],
  owner: Owner,
): void {
  const host = getRenderHost();
  const parent = host.nodes.parent(start);
  if (!parent || host.nodes.parent(end) !== parent) return;

  const nextSet = new Set(next);
  for (const node of previous) {
    if (!nextSet.has(node) && host.nodes.parent(node) === parent) {
      removeRenderedNode(parent, node, owner);
    }
  }

  let cursor = host.nodes.nextSibling(start);
  for (const node of next) {
    if (node === cursor) {
      cursor = host.nodes.nextSibling(cursor);
      continue;
    }

    host.nodes.insertBefore(parent, node, cursor && cursor !== end ? cursor : end);
  }

  const leftovers: RenderNode[] = [];
  while (cursor && cursor !== end) {
    leftovers.push(cursor);
    cursor = host.nodes.nextSibling(cursor);
  }

  for (const node of leftovers) {
    if (host.nodes.parent(node) === parent) removeRenderedNode(parent, node, owner);
  }
}

/**
 * Resolves a dynamic child callback into a renderer-neutral managed range.
 * The supplied Owner owns the range; no extra Owner is created when it is passed.
 */
export function $nodes(
  child: () => Renderable,
  existingRange?: ExistingRenderRange,
  rangeOwner?: Owner,
  onDispose?: (dispose: RenderRangeDisposer) => void,
  resourceScopeId?: string,
): RenderNode[] {
  const host = getRenderHost();
  const parentOwner = getOwner();

  if (host.platform === "server") {
    const scopeId = parentOwner
      ? getRenderOwnerResourceScope(parentOwner, true)
      : undefined;
    const resolve = () => parentOwner
      ? withRenderAttempt(parentOwner, () => host.resolveChildren(child))
      : host.resolveChildren(child);
    return scopeId
      ? createRenderResourceScopeRunner(scopeId)(resolve)
      : resolve();
  }

  const owner = existingRange?.owner ?? rangeOwner ?? createOwner(parentOwner);
  const scopeId = resourceScopeId ?? getRenderOwnerResourceScope(owner);
  const runInResourceScope = createRenderResourceScopeRunner(scopeId);
  const start = existingRange?.start ?? host.nodes.createComment("vynn:nodes:start");
  const end = existingRange?.end ?? host.nodes.createComment("vynn:nodes:end");
  let nodes = existingRange?.nodes.slice() ?? [];
  let disposed = false;
  let pendingPromise: Promise<unknown> | undefined;
  let pendingGeneration = 0;
  // A dynamic slot can suspend after the root hydration callback has returned.
  // Keep its claim cursor alive until this range completes its first render.
  let hydrationScope = host.hydration?.captureScope();
  const retry = $state(0);

  registerRenderRange(start, end, owner);

  let stopEffect = () => {};
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;

    if (!owner.disposing && !owner.disposed) {
      const cleanups = getOwnerCleanups(owner);
      const index = cleanups.indexOf(dispose);
      if (index !== -1) cleanups.splice(index, 1);
    }

    host.hydration?.releaseScope(hydrationScope);
    hydrationScope = undefined;

    runWithOwner(owner, () => {
      stopEffect();
      disposeRenderRange(start, end, owner);
    });
  };

  runWithOwner(owner, () => {
    getOwnerCleanups(owner).push(dispose);

    const renderAttempt = (): void => {
      let nextNodes: RenderNode[];
      const rollbackHydration = host.hydration?.beginAttempt();
      try {
        nextNodes = runInResourceScope(() =>
          withRenderAttempt(owner, () => host.resolveChildren(child)),
        );
      } catch (cause) {
        // A suspended attempt must retain its slot claim scope for the retry,
        // while rolling back only the cursor position consumed by this attempt.
        rollbackHydration?.();
        if (cause instanceof NotReadyError) {
          if (pendingPromise !== cause.promise) {
            pendingPromise = cause.promise;
            const generation = ++pendingGeneration;
            void Promise.resolve(cause.promise).then(
              () => {
                if (disposed || generation !== pendingGeneration) return;
                pendingPromise = undefined;
                retry.value++;
              },
              () => {
                if (disposed || generation !== pendingGeneration) return;
                pendingPromise = undefined;
                retry.value++;
              },
            );
          }
          return;
        }

        host.hydration?.releaseScope(hydrationScope);
        hydrationScope = undefined;
        throw cause;
      }

      pendingPromise = undefined;
      pendingGeneration++;
      reconcileRange(start, end, nodes, nextNodes, owner);
      nodes = nextNodes;

      // Once this range has claimed its SSR children, future reactive updates
      // are ordinary client renders and must no longer use the claim cursor.
      host.hydration?.releaseScope(hydrationScope);
      hydrationScope = undefined;
    };

    stopEffect = $renderEffect(() => {
      // Pending reads such as lazy() have no reactive value to subscribe to.
      // This retry source resumes the range when the suspended promise settles.
      void retry.value;

      if (hydrationScope && host.hydration) {
        host.hydration.withScope(hydrationScope, renderAttempt);
      } else {
        renderAttempt();
      }
    });
  });

  onDispose?.(dispose);
  return [start, ...nodes, end];
}
