import { getOwner, onDestroy } from "@vynn/reactivity";
import type { RenderElement, Renderable, RenderNode } from "@vynn/render";
import { $insert } from "@vynn/render";
import {
  getRenderHost,
  getRenderOwnerResourceScope,
} from "@vynn/render/internal";

export type PortalProps = {
  /** Element that receives the portal's children. */
  mount: RenderElement;
  children?: Renderable;
};

type PortalRange = {
  start: RenderNode;
  end: RenderNode;
};

function findPortalRange(
  mount: RenderElement,
  startMarker: string,
  endMarker: string,
): PortalRange | undefined {
  const host = getRenderHost();
  let start: RenderNode | undefined;

  for (
    let node = host.nodes.firstChild(mount);
    node;
    node = host.nodes.nextSibling(node)
  ) {
    if (host.nodes.kind(node) !== "comment") continue;
    const value = host.nodes.commentData?.(node);
    if (value === undefined || value === null) continue;

    if (!start && value === startMarker) {
      start = node;
      continue;
    }

    if (value === endMarker) {
      if (!start) {
        throw new Error("[vynn]: A Portal range is missing its opening marker.");
      }
      return { start, end: node };
    }
  }

  if (start) {
    throw new Error("[vynn]: An SSR Portal range is missing its closing marker.");
  }

  return undefined;
}

function clearPortalContents(start: RenderNode, end: RenderNode): void {
  const host = getRenderHost();
  let node = host.nodes.nextSibling(start);

  while (node && node !== end) {
    const next = host.nodes.nextSibling(node);
    host.nodes.remove(node);
    node = next;
  }
}

/**
 * Render children into another element while leaving no output at the Portal's
 * original location. SSR writes marker-bounded content into the supplied
 * render element; the client reuses the markers and remounts that isolated
 * range after hydration.
 */
export function Portal(props: PortalProps): null {
  const { mount } = props;
  if (!mount) return null;

  const owner = getOwner();
  if (!owner) {
    throw new Error("[vynn]: Portal must be rendered inside an active render scope.");
  }

  const host = getRenderHost();
  if (!host.nodes.isNode(mount) || host.nodes.kind(mount) !== "element") {
    throw new TypeError("[vynn]: Portal mount must be a render element from the active host.");
  }

  const id = getRenderOwnerResourceScope(owner, true);
  const startMarker = "vynn:portal:start:" + id;
  const endMarker = "vynn:portal:end:" + id;
  const existing = findPortalRange(mount, startMarker, endMarker);
  const start = existing?.start ?? host.nodes.createComment(startMarker);
  const end = existing?.end ?? host.nodes.createComment(endMarker);

  if (existing) {
    clearPortalContents(start, end);
  } else {
    host.nodes.insertBefore(mount, start, null);
    host.nodes.insertBefore(mount, end, null);
  }

  if (host.platform === "server") {
    $insert(mount, () => props.children, end);
    return null;
  }

  let disposeContent: (() => void) | undefined;
  try {
    disposeContent = $insert(mount, () => props.children, end) as (() => void) | undefined;
    onDestroy(() => {
      try {
        disposeContent?.();
      } finally {
        host.nodes.remove(start);
        host.nodes.remove(end);
      }
    });
  } catch (cause) {
    disposeContent?.();
    host.nodes.remove(start);
    host.nodes.remove(end);
    throw cause;
  }

  return null;
}
