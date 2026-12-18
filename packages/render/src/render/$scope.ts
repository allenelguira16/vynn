import type { JSX } from "../types/jsx";

import {
  HYDRATION_SCOPE_END_SSR_MARKER,
  HYDRATION_SCOPE_START_SSR_MARKER,
} from "../const";
import {
  allocateOwnerIdentityID,
  createOwner,
  getOwner,
  getOwnerCleanups,
  runWithOwner,
} from "@vynn/reactivity";
import {
  getServerRenderedHydrationScopeRange,
  withServerRenderedHydrationScope,
} from "../client/hydration-runtime";
import {
  hasRegisteredOwnerNode,
  registerOwnerNode,
  removeManagedNode,
} from "./$cmpnt.util";
import { createSSRComment } from "./resolve-node";
import { getRenderHostOrUndefined } from "../host";

function isScopeNode(value: unknown): value is Node {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations) return operations.isNode(value);
  return typeof Node !== "undefined" && value instanceof Node;
}

function createScopeTextNode(): Node {
  const operations = getRenderHostOrUndefined()?.nodes;
  return (operations ? operations.createText("") : document.createTextNode("")) as Node;
}

function createScopeComment(value: string): JSX.Element {
  const operations = getRenderHostOrUndefined()?.nodes;
  return (operations ? operations.createComment(value) : createSSRComment(value)) as JSX.Element;
}

function getScopeNodeParent(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) return operations.parent(node) as Node | null;
  return node.parentNode;
}

function getScopeNodeNextSibling(node: Node): Node | null {
  const operations = getRenderHostOrUndefined()?.nodes;
  if (operations?.isNode(node)) return operations.nextSibling(node) as Node | null;
  return node.nextSibling;
}

function registerScopeNodes(value: JSX.Element, owner: ReturnType<typeof createOwner>): void {
  if (Array.isArray(value)) {
    for (const child of value) registerScopeNodes(child as JSX.Element, owner);
    return;
  }

  if (isScopeNode(value) && !hasRegisteredOwnerNode(value)) {
    registerOwnerNode(value, owner);
  }
}

function removeScopeNodes(value: JSX.Element, owner: ReturnType<typeof createOwner>): void {
  if (Array.isArray(value)) {
    for (const child of value) removeScopeNodes(child as JSX.Element, owner);
    return;
  }

  if (isScopeNode(value)) {
    removeManagedNode(value, { scopeOwner: owner, disposeOwners: false });
  }
}

function removeScopeRange(start: Node, end: Node, owner: ReturnType<typeof createOwner>): void {
  const parent = getScopeNodeParent(start);

  if (parent && getScopeNodeParent(end) === parent) {
    let current = getScopeNodeNextSibling(start);
    while (current && current !== end) {
      const next = getScopeNodeNextSibling(current);
      removeManagedNode(current, { scopeOwner: owner, disposeOwners: false });
      current = next;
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
      const content = render();

      if (!import.meta.env.SSR) {
        registerScopeNodes(content, owner);
        getOwnerCleanups(owner).push(() => removeScopeNodes(content, owner));
      }

      return content;
    });
  }

  if (import.meta.env.SSR) {
    return runWithOwner(owner, () => [
      createScopeComment(`${HYDRATION_SCOPE_START_SSR_MARKER}:${id}`),
      render(),
      createScopeComment(`${HYDRATION_SCOPE_END_SSR_MARKER}:${id}`),
    ] as JSX.Element);
  }

  const range = getServerRenderedHydrationScopeRange(id);
  const start = range?.start ?? createScopeTextNode();
  const end = range?.end ?? createScopeTextNode();

  // Associate the complete range with this Owner. Removing any top-level
  // node disposes the scope, while nested component/range owners keep priority.
  registerOwnerNode(start, owner);
  registerOwnerNode(end, owner);

  return withServerRenderedHydrationScope(id, owner, () => {
    const content = render();
    registerScopeNodes(content, owner);
    getOwnerCleanups(owner).push(() => removeScopeRange(start, end, owner));

    return [start, content, end] as JSX.Element;
  });
}
