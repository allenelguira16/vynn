import type { JSX } from "../types/jsx";
import { createOwner, disposeOwner, getOwner, registerOwnerCleanup, runWithOwner } from "../life-cycle/owner";
import { hasNodeOwner, registerNodeOwner } from "./component";
import { registerRenderedRange, unregisterRenderedRange } from "./range";

function registerNodes(value: unknown, owner: ReturnType<typeof createOwner>): void {
  if (Array.isArray(value)) {
    for (const child of value) registerNodes(child, owner);
    return;
  }

  if (value && typeof value === "object" && "nodeType" in value) {
    const node = value as Node;

    if (node.nodeType === 11) {
      for (const child of Array.from(node.childNodes)) registerNodes(child, owner);
    } else if (!hasNodeOwner(node)) {
      registerNodeOwner(node, owner);
    }
  }
}

function bindAccessors(value: unknown, owner: ReturnType<typeof createOwner>): unknown {
  if (typeof value === "function") {
    return () => runWithOwner(owner, () => bindAccessors((value as () => unknown)(), owner));
  }

  if (Array.isArray(value)) {
    return value.map(child => bindAccessors(child, owner));
  }

  return value;
}

/**
 * Creates a transparent lifecycle scope around eagerly constructed JSX.
 * The scope's markers delimit the complete range so later reconciliation can
 * move or dispose nested dynamic content without losing inserted siblings.
 */
export function $scope(render: () => JSX.Element): JSX.Element {
  const parent = getOwner();
  if (import.meta.env.SSR) {
    return parent ? runWithOwner(parent, render) : render();
  }
  if (!parent) return render();

  if (import.meta.env.SSR) {
    throw new Error("[vynn/core] $scope() is client-only until hydration ranges are implemented.");
  }

  const owner = createOwner(parent);
  const start = document.createTextNode("");
  const end = document.createTextNode("");

  registerRenderedRange(start, end);
  registerNodeOwner(start, owner);
  registerNodeOwner(end, owner);

  try {
    const content = runWithOwner(owner, render);
    registerNodes(content, owner);

    registerOwnerCleanup(owner, () => {
      unregisterRenderedRange(start);

      const rangeParent = start.parentNode;
      if (rangeParent && end.parentNode === rangeParent) {
        while (start.nextSibling && start.nextSibling !== end) {
          rangeParent.removeChild(start.nextSibling);
        }

        rangeParent.removeChild(start);
        rangeParent.removeChild(end);
        return;
      }

      start.parentNode?.removeChild(start);
      end.parentNode?.removeChild(end);
    });

    return [start, bindAccessors(content, owner), end] as unknown as JSX.Element;
  } catch (error) {
    disposeOwner(owner);
    throw error;
  }
}
