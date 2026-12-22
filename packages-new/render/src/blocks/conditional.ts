import {
  createOwner,
  disposeOwner,
  getOwner,
  getOwnerCleanups,
  runWithOwner,
  untrack,
  $renderEffectInternal,
  type Owner
} from "@vynn-new/reactivity";
import {
  clearHydrationRemainder,
  createHydrationCursorForRange,
  getHydrationCursor,
  withHydrationCursor
} from "../hydration/cursor.js";
import { appendValue, type RenderValue } from "../dom/nodes.js";
import {
  clearDOMRangeContents,
  extractDOMRangeContents,
  createDOMRange,
  createDOMRangeFromAnchor,
  disposeDOMRange,
  type DOMRange
} from "../dom/range.js";

export interface ConditionalBlock {
  readonly range: DOMRange;
  dispose(): void;
}

function createConditionalBlock(
  range: DOMRange,
  condition: () => unknown,
  whenTrue: () => RenderValue,
  whenFalse: () => RenderValue,
  retainedBranch: 0 | 1 | undefined = undefined,
  hydrateRetainedBranch?: () => boolean
): ConditionalBlock {
  const owner = createOwner(getOwner(), { identity: false });
  let active = -1;
  let branchOwner: Owner | null = null;
  const retained: Array<{ owner: Owner; fragment: DocumentFragment | null } | null> = [
    null,
    null
  ];

  getOwnerCleanups(owner).push(() => disposeDOMRange(range));
  runWithOwner(owner, () => {
    $renderEffectInternal(() => {
      const next = condition() ? 1 : 0;
      if (next === active) return;

      const hydration = active === -1 && getHydrationCursor() !== null;
      const retainedHydration =
        !hydration &&
        next === retainedBranch &&
        hydrateRetainedBranch?.() === true;
      const hydrateBranch = hydration || retainedHydration;

      if (active !== -1 && active === retainedBranch) {
        // Park the retained content branch, preserving its Owner and computations.
        const previous = retained[active];
        if (!previous) throw new Error("[Vynn] Missing retained conditional branch.");
        previous.fragment = extractDOMRangeContents(range);
        branchOwner = null;
      } else {
        // Non-retained branches, such as the Loading fallback, are disposed
        // as soon as they stop being displayed.
        if (branchOwner) {
          disposeOwner(branchOwner);
          branchOwner = null;
        }
        if (!hydrateBranch) clearDOMRangeContents(range);
      }
      active = next;

      const cached = next === retainedBranch ? retained[next] : null;
      if (cached) {
        branchOwner = cached.owner;
        const parent = range.start.parentNode;
        if (parent && parent === range.end.parentNode && cached.fragment) {
          appendValue(parent, cached.fragment, range.end);
          cached.fragment = null;
        }
        return;
      }

      branchOwner = createOwner(owner, { identity: false });
      if (next === retainedBranch) retained[next] = { owner: branchOwner, fragment: null };

      runWithOwner(branchOwner, () => {
        const renderBranch = () => untrack(next ? whenTrue : whenFalse);
        const value = hydrateBranch
          ? (() => {
              const cursor = createHydrationCursorForRange(range.start, range.end);
              const claimed = withHydrationCursor(cursor, renderBranch);
              clearHydrationRemainder(cursor);
              return claimed;
            })()
          : renderBranch();

        const parent = range.start.parentNode;
        if (parent && parent === range.end.parentNode) appendValue(parent, value, range.end);
      });
    });
  });

  return {
    range,
    dispose(): void {
      if (!owner.disposed) disposeOwner(owner);
    }
  };
}

export function conditionalBlock(
  parent: Node,
  condition: () => unknown,
  whenTrue: () => RenderValue,
  whenFalse: () => RenderValue = () => null,
  before: Node | null = null
): ConditionalBlock {
  return createConditionalBlock(createDOMRange(parent, before), condition, whenTrue, whenFalse);
}

export function conditionalBlockFromAnchor(
  anchor: Comment,
  condition: () => unknown,
  whenTrue: () => RenderValue,
  whenFalse: () => RenderValue = () => null
): ConditionalBlock {
  if (!anchor.parentNode) throw new Error("[Vynn] Conditional anchor is detached.");
  return createConditionalBlock(createDOMRangeFromAnchor(anchor), condition, whenTrue, whenFalse);
}

/** Retains the false/content branch while disposing transient true/fallback branches. */
export function retainedConditionalBlockFromAnchor(
  anchor: Comment,
  condition: () => unknown,
  whenTrue: () => RenderValue,
  whenFalse: () => RenderValue = () => null,
  hydrateRetainedBranch?: () => boolean
): ConditionalBlock {
  if (!anchor.parentNode) throw new Error("[Vynn] Conditional anchor is detached.");
  return createConditionalBlock(
    createDOMRangeFromAnchor(anchor),
    condition,
    whenTrue,
    whenFalse,
    0,
    hydrateRetainedBranch
  );
}
