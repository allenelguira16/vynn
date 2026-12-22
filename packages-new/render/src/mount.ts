import {
  createOwner,
  disposeOwner,
  getOwner,
  getOwnerCleanups,
  initializeAsyncHydrationRuntime,
  runOwnerTreeMounts,
  runWithOwner,
  type Owner
} from "@vynn-new/reactivity";
import { deserializeAsyncHydrationValue } from "@vynn-new/server-functions/serialization";
import {
  clearHydrationRemainder,
  createHydrationCursor,
  HydrationMismatchError,
  withHydrationCursor
} from "./hydration/cursor.js";
import { applyAsyncPatches, observeAsyncPatches } from "./hydration/async-patches.js";
import type { RenderValue } from "./dom/nodes.js";
import { appendValue } from "./dom/nodes.js";
import { createDOMRange, disposeDOMRange, type DOMRange } from "./dom/range.js";

export interface RenderRoot {
  readonly owner: Owner;
  readonly range: DOMRange;
  dispose(): void;
}

function createRenderRoot(range: DOMRange, owner: Owner): RenderRoot {
  getOwnerCleanups(owner).push(() => disposeDOMRange(range));
  return {
    owner,
    range,
    dispose(): void {
      if (!owner.disposed) disposeOwner(owner);
    }
  };
}

/** Mounts a compiled render function in one structural Owner. */
export function mount(
  render: () => RenderValue,
  container: Node,
  before: Node | null = null
): RenderRoot {
  const range = createDOMRange(container, before);
  const owner = createOwner(getOwner(), { identity: false });

  let root: RenderRoot;
  try {
    runWithOwner(owner, () => {
      appendValue(container, render(), range.end);
    });
    root = createRenderRoot(range, owner);
    runOwnerTreeMounts(owner);
  } catch (error) {
    disposeOwner(owner);
    throw error;
  }

  return root;
}

function hasPortalTransportTemplates(container: ParentNode): boolean {
  const pending: ParentNode[] = [container];
  while (pending.length > 0) {
    const current = pending.pop()!;
    for (const template of current.querySelectorAll("template")) {
      if (template.hasAttribute("data-vynn-portal")) return true;
      pending.push(template.content);
    }
  }
  return false;
}

function cleanupPortalBootstrap(container: ParentNode): void {
  if (hasPortalTransportTemplates(container)) return;
  for (const node of container.querySelectorAll(
    'script[data-vynn-portal-bootstrap],template[data-vynn-portal-complete]'
  )) node.remove();
}

function observePortalBootstrapCleanup(container: ParentNode, owner: Owner): void {
  if (typeof MutationObserver === "undefined") return;
  if (!container.querySelector(
    'script[data-vynn-portal-bootstrap],template[data-vynn-portal-complete]'
  )) return;

  let observer: MutationObserver;
  const cleanup = (): void => {
    const completion = container.querySelector("template[data-vynn-portal-complete]");
    if (!completion || hasPortalTransportTemplates(container)) return;

    completion.remove();
    for (const script of container.querySelectorAll("script[data-vynn-portal-bootstrap]")) {
      script.remove();
    }
    observer.disconnect();
  };

  observer = new MutationObserver(cleanup);
  observer.observe(container as Node, { childList: true, subtree: true });
  getOwnerCleanups(owner).push(() => observer.disconnect());
  cleanup();
}

function findRootRange(container: Node): DOMRange {
  let start: Comment | null = null;
  let current = container.firstChild;

  while (current) {
    if (current.nodeType === 8 && (current as Comment).data === "vynn-root") {
      start = current as Comment;
      break;
    }
    current = current.nextSibling;
  }

  if (!start) {
    throw new HydrationMismatchError("Missing <!--vynn-root--> marker in the hydration container.");
  }

  current = start.nextSibling;
  while (current) {
    if (current.nodeType === 8 && (current as Comment).data === "/vynn-root") {
      return { start, end: current as Comment };
    }
    current = current.nextSibling;
  }

  throw new HydrationMismatchError("Missing <!--/vynn-root--> closing marker.");
}

/**
 * Hydrates compiler-generated templates in place. Template blueprints claim
 * existing DOM nodes by static structure and preserve dynamic child ranges;
 * mismatches are explicit errors rather than silently duplicating markup.
 */
export function hydrate(
  render: () => RenderValue,
  container: Node
): RenderRoot {
  cleanupPortalBootstrap(container as ParentNode);
  const range = findRootRange(container);
  // SSR and hydration must allocate resource IDs from the same root identity.
  const owner = createOwner(getOwner());
  runWithOwner(owner, () =>
    initializeAsyncHydrationRuntime(deserializeAsyncHydrationValue)
  );
  const cursor = createHydrationCursor(container, range.start, range.end);

  let root: RenderRoot;
  try {
    const value = runWithOwner(owner, () =>
      withHydrationCursor(cursor, render)
    );
    clearHydrationRemainder(cursor);
    appendValue(container, value, range.end);

    root = createRenderRoot(range, owner);
    observePortalBootstrapCleanup(container as ParentNode, owner);
    const stopObservingPatches = observeAsyncPatches(container as ParentNode);
    getOwnerCleanups(owner).push(stopObservingPatches);
    runOwnerTreeMounts(owner);
  } catch (error) {
    disposeOwner(owner);
    throw error;
  }
  // Stream patches may already be present by the time the client bundle
  // hydrates. Apply them after the initial tree has claimed the fallback DOM.
  queueMicrotask(() => {
    if (!owner.disposed) applyAsyncPatches(container as ParentNode);
  });

  return root;
}
