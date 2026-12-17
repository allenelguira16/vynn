import {
  createOwner,
  disposeOwner,
  getOwner,
} from "@vynn/reactivity";
import {
  createRenderResourceScopeRunner,
  getRenderOwnerResourceScope,
  getRenderHost,
  withRenderAttempt,
  type RenderElement,
  type RenderNode,
  type Renderable,
} from "./host";
import { $nodes } from "./$nodes";
import type { RenderRangeDisposer } from "./$nodes";

/**
 * Inserts renderable content into an element. A string before-value names a
 * compiler slot anchor; a node before-value anchors an imperative insertion.
 */
export function $insert(
  element: RenderElement,
  child: Renderable | (() => Renderable),
  before?: string | RenderNode | null,
  requiresRenderOwner = true,
): RenderNode | (() => void) | undefined {
  const host = getRenderHost();
  if (host.attributes.hasRawHTMLContent(element)) {
    throw new Error("[vynn/render]: An element cannot have both html content and children.");
  }

  const renderChild = typeof child === "function"
    ? child as () => Renderable
    : () => child;

  const anchor = typeof before === "string"
    ? host.templates.claimAnchor(element, before)
    : before ?? null;

  if (host.platform === "server") {
    const parentOwner = getOwner();
    const scopeId = parentOwner
      ? getRenderOwnerResourceScope(parentOwner, true)
      : undefined;
    const resolve = () => parentOwner
      ? withRenderAttempt(parentOwner, () => host.resolveChildren(renderChild))
      : host.resolveChildren(renderChild);
    const nodes = scopeId
      ? createRenderResourceScopeRunner(scopeId)(resolve)
      : resolve();

    for (const node of nodes) {
      host.nodes.insertBefore(element, node, anchor);
    }
    return typeof before === "string" ? anchor! : undefined;
  }

  const parentOwner = getOwner();
  if (!parentOwner) {
    throw new Error("[vynn/render]: $insert() must run inside a render Owner.");
  }

  const rangeOwner = requiresRenderOwner ? createOwner(parentOwner) : parentOwner;
  let disposeRange: RenderRangeDisposer = () => {};
  const resourceScopeId = requiresRenderOwner
    ? undefined
    : getRenderOwnerResourceScope(parentOwner, true);
  const createRange = () => $nodes(
    renderChild,
    undefined,
    rangeOwner,
    dispose => { disposeRange = dispose; },
    resourceScopeId,
  );
  const nodes = typeof before === "string" && anchor && host.hydration?.isActive()
    ? host.hydration.withSlot(anchor, createRange)
    : createRange();

  for (const node of nodes) {
    host.nodes.insertBefore(element, node, anchor);
  }

  if (typeof before === "string") return anchor!;

  if (requiresRenderOwner) {
    let disposed = false;
    return () => {
      if (disposed) return;
      disposed = true;
      disposeOwner(rangeOwner);
    };
  }

  return () => disposeRange();
}
