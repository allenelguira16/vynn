import type { JSX } from "../types/jsx";

import {
  HYDRATION_SCOPE_END_SSR_MARKER,
  HYDRATION_SCOPE_START_SSR_MARKER,
} from "../const";
import {
  allocateOwnerIdentityID,
  createOwner,
  getOwner,
  addOwnerCleanup,
  runWithOwner,
} from "../life-cycle/owner";
import {
  discardServerRenderedHydrationScope,
  getServerRenderedHydrationScopeRange,
  withServerRenderedHydrationScope,
} from "../client/hydration-runtime";
import {
  hasRegisteredOwnerNode,
  registerOwnerNode,
  removeManagedNode,
} from "./$cmpnt.util";
import { createRenderSlotAccessor, getRenderSlotMetadata } from "./render-slot";
import { createSSRComment } from "./resolve-node";

/** Preserve the scope Owner when a deferred child accessor is resolved later. */
function bindScopeRenderSlots(
  value: JSX.Element,
  owner: ReturnType<typeof createOwner>,
): JSX.Element {
  if (Array.isArray(value)) {
    let next: JSX.Element[] | undefined;

    for (let index = 0; index < value.length; index++) {
      const child = value[index]!;
      const bound = bindScopeRenderSlots(child, owner);

      if (bound !== child) {
        next ??= value.slice();
        next[index] = bound;
      }
    }

    return next ?? value;
  }

  if (typeof value !== "function" || getRenderSlotMetadata(value)) {
    return value;
  }

  return createRenderSlotAccessor(
    value as () => JSX.Element,
    () => ({ owner }),
  );
}

function registerScopeNodes(value: JSX.Element, owner: ReturnType<typeof createOwner>): void {
  if (Array.isArray(value)) {
    for (const child of value) registerScopeNodes(child as JSX.Element, owner);
    return;
  }

  if (value instanceof Node && !hasRegisteredOwnerNode(value)) {
    registerOwnerNode(value, owner);
  }
}

function removeScopeNodes(value: JSX.Element, owner: ReturnType<typeof createOwner>): void {
  if (Array.isArray(value)) {
    for (const child of value) removeScopeNodes(child as JSX.Element, owner);
    return;
  }

  if (value instanceof Node) {
    removeManagedNode(value, { scopeOwner: owner, disposeOwners: false });
  }
}

function removeScopeRange(start: Node, end: Node, owner: ReturnType<typeof createOwner>): void {
  const parent = start.parentNode;

  if (parent && end.parentNode === parent) {
    while (start.nextSibling && start.nextSibling !== end) {
      removeManagedNode(start.nextSibling, { scopeOwner: owner, disposeOwners: false });
    }
  }

  removeManagedNode(start, { scopeOwner: owner, disposeOwners: false });
  removeManagedNode(end, { scopeOwner: owner, disposeOwners: false });
}

/**
 * Isolates JSX created outside the component's returned render tree.
 *
 * The scope owner reserves a stable identity before its contents are created.
 * SSR emits range markers around the resulting nodes; hydration collects the
 * nodes inside that range into a private element/text queue, so eager JSX
 * construction cannot consume claims belonging to unrelated siblings.
 */
export function $scope(render: () => JSX.Element): JSX.Element {
  const parent = getOwner();
  if (!parent) return render();

  // A hydration scope is not a component identity boundary. Reserve a range
  // ID from the nearest identity owner, but keep this Owner transparent so
  // context lookup and descendant identity allocation continue through parent.
  const id = allocateOwnerIdentityID(parent);
  const owner = createOwner(parent, { identity: false });

  if (id === undefined) {
    return runWithOwner(owner, () => {
      const content = bindScopeRenderSlots(render(), owner);

      if (!import.meta.env.SSR) {
        registerScopeNodes(content, owner);
        addOwnerCleanup(owner, () => removeScopeNodes(content, owner), false);
      }

      return content;
    });
  }

  if (import.meta.env.SSR) {
    return runWithOwner(owner, () => [
      createSSRComment(`${HYDRATION_SCOPE_START_SSR_MARKER}:${id}`),
      bindScopeRenderSlots(render(), owner),
      createSSRComment(`${HYDRATION_SCOPE_END_SSR_MARKER}:${id}`),
    ] as JSX.Element);
  }

  const range = getServerRenderedHydrationScopeRange(id);
  const start = range?.start ?? document.createTextNode("");
  const end = range?.end ?? document.createTextNode("");

  // Associate the complete range with this Owner. Removing any top-level
  // node disposes the scope, while nested component/range owners keep priority.
  registerOwnerNode(start, owner);
  registerOwnerNode(end, owner);

  return withServerRenderedHydrationScope(id, owner, () => {
    const content = bindScopeRenderSlots(render(), owner);
    registerScopeNodes(content, owner);
    addOwnerCleanup(owner, () => {
      discardServerRenderedHydrationScope(id);
      removeScopeRange(start, end, owner);
    }, false);

    return [start, content, end] as JSX.Element;
  });
}
