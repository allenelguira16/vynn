import {
  createOwner, createStateValue, disposeOwner, getOwner, getOwnerCleanups,
  runWithOwner, type State
} from "@vynn-new/reactivity";
import type { RenderValue } from "../dom/nodes.js";
import { conditionalFragment, markChildrenUsed } from "./dynamic.js";
import { conditionalBlockFromAnchor } from "./conditional.js";
import { claimHydrationRange, getHydrationCursor } from "../hydration/cursor.js";
import { enterErrorBoundary } from "../runtime-integration.js";

export interface CatchFallbackProps {
  readonly error: unknown;
  readonly reset: () => void;
}

export interface CatchProps {
  readonly children?: RenderValue | (() => RenderValue);
  readonly fallback?: RenderValue | ((props: CatchFallbackProps) => RenderValue);
}

function resolveChild(value: RenderValue | (() => RenderValue) | undefined): RenderValue {
  return typeof value === "function"
    ? (value as () => RenderValue)()
    : markChildrenUsed(value ?? null);
}


function readServerCatchError(marker: Comment): Error {
  const encoded = marker.data.slice("vynn-catch-error:".length);

  try {
    const value = JSON.parse(decodeURIComponent(encoded)) as {
      name?: unknown;
      message?: unknown;
    };
    const error = new Error(
      typeof value.message === "string" ? value.message : "Server rendering failed."
    );
    if (typeof value.name === "string" && value.name.length > 0) {
      error.name = value.name;
    }
    return error;
  } catch {
    return new Error("An error occurred during server rendering.");
  }
}

/** Owner-scoped error boundary. Fallback errors propagate to an outer Catch. */
export function Catch(props: CatchProps): DocumentFragment {
  const parent = getOwner();
  const owner = createOwner(parent, { identity: false });
  const error: State<unknown> = createStateValue<unknown>(undefined);
  const hasError: State<boolean> = createStateValue(false);
  let disposed = false;

  const reset = (): void => {
    if (!owner.disposed) {
      error.value = undefined;
      hasError.value = false;
    }
  };
  const renderFallback = (): RenderValue => typeof props.fallback === "function"
    ? (props.fallback as (value: CatchFallbackProps) => RenderValue)({ error: error.value, reset })
    : props.fallback ?? null;

  runWithOwner(owner, () => enterErrorBoundary(value => {
    if (!disposed && !owner.disposed) {
      error.value = value;
      hasError.value = true;
    }
  }));

  let fragment: DocumentFragment;
  try {
    const cursor = getHydrationCursor();
    const claimed = cursor ? claimHydrationRange(cursor, "vynn:catch") : null;

    if (claimed) {
      fragment = claimed.fragment;
      const errorMarker = Array.from(fragment.childNodes).find(node =>
        node.nodeType === 8 &&
        (node as Comment).data.startsWith("vynn-catch-error:")
      ) as Comment | undefined;

      if (errorMarker) {
        // If a stream failed after emitting part of its child branch, discard
        // that partial content before hydrating the server fallback.
        let current = claimed.start.nextSibling;
        while (current && current !== errorMarker) {
          const next = current.nextSibling;
          fragment.removeChild(current);
          current = next;
        }

        error.value = readServerCatchError(errorMarker);
        hasError.value = true;
        errorMarker.remove();
      }

      runWithOwner(owner, () => conditionalBlockFromAnchor(
        claimed.start,
        () => hasError.value,
        () => {
          enterErrorBoundary(null);
          return renderFallback();
        },
        () => resolveChild(props.children)
      ));
    } else {
      fragment = runWithOwner(owner, () => conditionalFragment(
        () => hasError.value,
        () => {
          enterErrorBoundary(null);
          return renderFallback();
        },
        () => resolveChild(props.children)
      ));
    }
  } catch (cause) {
    if (!owner.disposed) disposeOwner(owner);
    throw cause;
  }

  if (parent) {
    getOwnerCleanups(parent).push(() => {
      disposed = true;
      if (!owner.disposed) disposeOwner(owner);
    });
  }
  return fragment;
}
