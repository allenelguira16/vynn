import { getOwner, getOwnerCleanups, untrack } from "@vynn-new/reactivity";
import {
  clearHydrationRemainder,
  createHydrationCursorForRange,
  getHydrationCursor,
  withHydrationCursor
} from "../hydration/cursor.js";
import { appendValue, type RenderValue } from "../dom/nodes.js";
import {
  clearDOMRangeContents,
  createDOMRangeFromAnchor,
  disposeDOMRange,
  type DOMRange
} from "../dom/range.js";

export interface ComponentBlock {
  readonly range: DOMRange;
  dispose(): void;
}

/** Function components are untracked and transparent to the Owner tree. */
export function renderComponent<P>(
  Component: (props: P) => RenderValue,
  props: P
): RenderValue {
  return untrack(() => Component(props));
}

export function componentBlockFromAnchor(
  anchor: Comment,
  render: () => RenderValue
): ComponentBlock {
  const parent = anchor.parentNode;
  if (!parent) throw new Error("[Vynn] Component anchor is detached.");
  const range = createDOMRangeFromAnchor(anchor);
  const owner = getOwner();
  if (owner) getOwnerCleanups(owner).push(() => disposeDOMRange(range));

  try {
    const activeCursor = getHydrationCursor();
    if (activeCursor) {
      const cursor = createHydrationCursorForRange(range.start, range.end);
      const value = withHydrationCursor(cursor, () => untrack(render));
      clearHydrationRemainder(cursor);
      appendValue(parent, value, range.end);
    } else {
      clearDOMRangeContents(range);
      appendValue(parent, untrack(render), range.end);
    }
  } catch (error) {
    disposeDOMRange(range);
    throw error;
  }

  return {
    range,
    dispose(): void {
      disposeDOMRange(range);
    }
  };
}
