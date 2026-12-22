import {
  createOwner,
  disposeOwner,
  getOwner,
  getOwnerCleanups,
  runWithOwner
} from "@vynn-new/reactivity";
import type { RenderValue } from "./dom/nodes.js";
import { appendValue } from "./dom/nodes.js";
import { createDOMRange, disposeDOMRange, findHydrationRangeEnd } from "./dom/range.js";
import {
  claimHydrationRange,
  createHydrationCursorForRange,
  getHydrationCursor,
  clearHydrationRemainder,
  withHydrationCursor
} from "./hydration/cursor.js";

export interface PortalProps {
  readonly mount: Element;
  readonly children?: RenderValue;
}

function findPortalContentRange(mount: Element, id: string): { start: Comment; end: Comment } | null {
  const startData = "vynn:portal-content:" + id;
  let current: Node | null = mount.firstChild;
  while (current) {
    if (current.nodeType === 8 && (current as Comment).data === startData) {
      const start = current as Comment;
      const end = findHydrationRangeEnd(start);
      if (!end) {
        throw new Error("[Vynn hydration] Portal content range is missing its closing marker.");
      }
      return { start, end };
    }
    current = current.nextSibling;
  }
  return null;
}

/** Renders children into a target element outside the component's normal location. */
export function Portal(props: PortalProps): DocumentFragment {
  if (!props.mount || typeof props.mount.insertBefore !== "function") {
    throw new TypeError("[Vynn] Portal requires a DOM mount element.");
  }

  const parent = getOwner();
  if (!parent) throw new Error("[Vynn] Portal must be rendered inside an active render scope.");

  const owner = createOwner(parent);
  const id = owner.identityID;
  const sourceStartData = "vynn:portal-source:" + id;
  const targetStartData = "vynn:portal-content:" + id;
  let source: DocumentFragment;
  let targetRange: { start: Comment; end: Comment };

  try {
    const rootCursor = getHydrationCursor();
    const claimedSource = rootCursor
      ? claimHydrationRange(rootCursor, "vynn:portal-source:" + id)
      : null;
    if (rootCursor && !claimedSource) {
      throw new Error("[Vynn hydration] Missing Portal source range for " + id + ".");
    }

    source = claimedSource?.fragment ?? document.createDocumentFragment();
    if (!claimedSource) {
      source.append(
        document.createComment(sourceStartData),
        document.createComment("/" + sourceStartData)
      );
    }

    const existingTarget = findPortalContentRange(props.mount, id);
    if (rootCursor && !existingTarget) {
      throw new Error("[Vynn hydration] Missing Portal target range for " + id + ".");
    }

    if (existingTarget) {
      targetRange = existingTarget;
      const targetCursor = createHydrationCursorForRange(targetRange.start, targetRange.end);
      const child = withHydrationCursor(targetCursor, () => runWithOwner(owner, () => props.children ?? null));
      clearHydrationRemainder(targetCursor);
      appendValue(props.mount, child, targetRange.end);
    } else {
      targetRange = createDOMRange(props.mount);
      targetRange.start.data = targetStartData;
      targetRange.end.data = "/" + targetStartData;
      const child = runWithOwner(owner, () => props.children ?? null);
      appendValue(props.mount, child, targetRange.end);
    }

    getOwnerCleanups(owner).push(() => disposeDOMRange(targetRange));
  } catch (error) {
    if (!owner.disposed) disposeOwner(owner);
    throw error;
  }

  return source;
}
