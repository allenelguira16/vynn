import { getActiveOwner, runWithOwnerExecution } from "./owner-execution";
import {
  assertNotInComputedGetter,
  disposeComputedComputationChildren,
} from "../reactivity/graph";

export type OwnerCleanup = (() => void) | { dispose(): void };

export interface Owner {
  parent: Owner | null;
  children?: Owner[];
  cleanups?: OwnerCleanup[];
  mount?: (() => void | (() => void))[];
  disposed?: boolean;
  disposing?: boolean;
  context?: Map<string | symbol, unknown>;
  /** Stable hydration identity; absent on transparent lifecycle and graph nodes. */
  id?: string;
  /** Cached nearest ancestor (or self) owning the hydration ID sequence. */
  identityOwner?: Owner | null;
  /** Number of identity slots allocated; stored only by identity-bearing owners. */
  nodeCount?: number;
  /** Reactive graph teardown for computations that are also lifecycle nodes. */
  disposeGraph?: (owner: Owner) => void;
  /** True when this owner has structural lifecycle children alongside graph nodes. */
  hasLifecycleChildren?: boolean;
  /** True when descendants or cleanup, mount, context, or finalizer work require full teardown. */
  hasLifecycleWork?: boolean;
}

/** Lazily creates a child list and marks Owners that need recursive teardown. */
export function getOwnerChildren(owner: Owner): Owner[] {
  owner.hasLifecycleWork = true;
  return (owner.children ??= []);
}

/** Lazily creates a cleanup list only for owners that register cleanup work. */
export function getOwnerCleanups(owner: Owner): OwnerCleanup[] {
  owner.hasLifecycleWork = true;
  return (owner.cleanups ??= []);
}

/** Lazily creates mount callbacks only for owners that register onMount work. */
export function getOwnerMounts(owner: Owner): (() => void | (() => void))[] {
  owner.hasLifecycleWork = true;
  return (owner.mount ??= []);
}

/** Lazily creates a context map only for owners that actually provide context. */
export function getOwnerContextMap(owner: Owner): Map<string | symbol, unknown> {
  owner.hasLifecycleWork = true;
  return (owner.context ??= new Map<string | symbol, unknown>());
}

export type OwnerOptions = {
  /**
   * Transparent owners carry their parent's identity scope without consuming
   * a hydration ID. Use for lifecycle/context scopes absent from SSR markup.
   */
  identity?: boolean;
};

type OwnerIDReservations = Map<string, number>;
type OwnerIDTracker = Map<string, number>;

const ROOT_OWNER_ID = "0";

const transparentOwnerPrototype = Object.create(Object.prototype, {
  identityOwner: {
    configurable: true,
    get(this: Owner): Owner | null {
      let parent = this.parent;
      while (parent && !Object.prototype.hasOwnProperty.call(parent, "identityOwner")) {
        parent = parent.parent;
      }
      return parent?.identityOwner ?? null;
    },
  },
}) as Owner;

const ownerIDReservations = new WeakMap<Owner, OwnerIDReservations>();
const ownerIDTrackers = new WeakMap<Owner, OwnerIDTracker[]>();

const OWNER_DISPOSE_CALLBACK = Symbol("vynn.owner-dispose-callback");
const OWNER_DISPOSE_CALLBACK_OWNER_CONTEXT = Symbol("vynn.owner-dispose-callback-owner-context");
const OWNER_FINALIZER = Symbol("vynn.owner-finalizer");
const OWNER_FINALIZER_OWNER_CONTEXT = Symbol("vynn.owner-finalizer-owner-context");
const OWNER_ADDITIONAL_FINALIZERS = Symbol("vynn.owner-additional-finalizers");
type OwnerFinalizerEntry = {
  callback: (owner: Owner) => void;
  runInOwnerContext: boolean;
};
type OwnerWithAdditionalFinalizers = Owner & {
  [OWNER_ADDITIONAL_FINALIZERS]?: OwnerFinalizerEntry[];
};
type OwnerWithDisposeCallback = Owner & {
  [OWNER_DISPOSE_CALLBACK]?: (owner: Owner) => void;
  [OWNER_DISPOSE_CALLBACK_OWNER_CONTEXT]?: false;
};
type OwnerWithFinalizer = Owner & {
  [OWNER_FINALIZER]?: (owner: Owner) => void;
  [OWNER_FINALIZER_OWNER_CONTEXT]?: false;
};

/**
 * Registers one shared finalizer for releasing private metadata after disposal.
 * Finalizers run in Owner context by default. Internal callbacks that do not
 * need an active Owner can opt out to avoid a redundant context transition.
 */
export function setOwnerDisposeCallback(
  owner: Owner,
  callback: ((owner: Owner) => void) | undefined,
  runInOwnerContext = true,
): void {
  const target = owner as OwnerWithDisposeCallback;

  if (callback) {
    owner.hasLifecycleWork = true;
    target[OWNER_DISPOSE_CALLBACK] = callback;
    if (runInOwnerContext) delete target[OWNER_DISPOSE_CALLBACK_OWNER_CONTEXT];
    else target[OWNER_DISPOSE_CALLBACK_OWNER_CONTEXT] = false;
  } else {
    delete target[OWNER_DISPOSE_CALLBACK];
    delete target[OWNER_DISPOSE_CALLBACK_OWNER_CONTEXT];
  }
}

/** Registers a finalizer independent of an effect's own cleanup callback. */
function hasOwnerFinalizers(owner: Owner): boolean {
  const target = owner as OwnerWithFinalizer & OwnerWithAdditionalFinalizers;
  return target[OWNER_FINALIZER] !== undefined ||
    (target[OWNER_ADDITIONAL_FINALIZERS]?.length ?? 0) > 0;
}

export function setOwnerFinalizer(
  owner: Owner,
  callback: ((owner: Owner) => void) | undefined,
  runInOwnerContext = true,
): void {
  const target = owner as OwnerWithFinalizer;

  if (callback) {
    target[OWNER_FINALIZER] = callback;
    if (runInOwnerContext) delete target[OWNER_FINALIZER_OWNER_CONTEXT];
    else target[OWNER_FINALIZER_OWNER_CONTEXT] = false;
  } else {
    delete target[OWNER_FINALIZER];
    delete target[OWNER_FINALIZER_OWNER_CONTEXT];
  }
}

/**
 * Adds a finalizer without replacing a finalizer already registered on the
 * Owner. The common single-finalizer case stays allocation-free; an ordered
 * list is materialized only when multiple independent finalizers are needed.
 */
export function addOwnerFinalizer(
  owner: Owner,
  callback: (owner: Owner) => void,
  runInOwnerContext = true,
): void {
  const target = owner as OwnerWithFinalizer & OwnerWithAdditionalFinalizers;

  if (
    target[OWNER_FINALIZER] === undefined &&
    target[OWNER_ADDITIONAL_FINALIZERS] === undefined
  ) {
    setOwnerFinalizer(owner, callback, runInOwnerContext);
    return;
  }

  const additional = target[OWNER_ADDITIONAL_FINALIZERS] ??= [];
  additional.push({ callback, runInOwnerContext });
}

/**
 * Encode one child index for a hierarchical Owner ID. Nonzero indexes use
 * base36 with uppercase width markers. Zero indexes use ".", and runs of
 * three or more zero indexes collapse into "~" plus a width-marked base36
 * count. The count is self-delimiting, so path segments still need no
 * separators.
 */
function encodeOwnerIdentityIndex(index: number): string {
  const value = index.toString(36);
  const width = value.length - 1;
  const marker = width > 0 ? String.fromCharCode(64 + width) : "";

  return marker + value;
}

/** Read a compressed zero run only when its count token reaches the ID end. */
function readTrailingOwnerIDZeroRun(parentID: string): number | undefined {
  const length = parentID.length;

  // The existing width markers make the count token self-delimiting:
  // one base36 digit, or A + 2 digits, B + 3 digits, and so on.
  for (let width = 0; width <= 26; width++) {
    const digitStart = length - (width + 1);
    const markerIndex = digitStart - 1;

    if (markerIndex <= 0) return undefined;

    if (width === 0) {
      if (parentID.charCodeAt(markerIndex) !== 126) continue;
    } else if (
      parentID.charCodeAt(markerIndex) !== 64 + width ||
      parentID.charCodeAt(markerIndex - 1) !== 126
    ) {
      continue;
    }

    for (let index = digitStart; index < length; index++) {
      const code = parentID.charCodeAt(index);
      if (!((code >= 48 && code <= 57) || (code >= 97 && code <= 122))) {
        return undefined;
      }
    }

    const count = Number.parseInt(parentID.slice(digitStart), 36);
    return Number.isSafeInteger(count) && count >= 3 ? count : undefined;
  }

  return undefined;
}

/** Append one identity slot, compressing consecutive zero-valued path segments. */
export function appendOwnerIdentityID(parentID: string, index: number): string {
  if (index !== 0) {
    return parentID + encodeOwnerIdentityIndex(index);
  }

  const zeroRun = readTrailingOwnerIDZeroRun(parentID);

  if (zeroRun !== undefined) {
    const previousCount = encodeOwnerIdentityIndex(zeroRun);
    return (
      parentID.slice(0, -(previousCount.length + 1)) +
      "~" +
      encodeOwnerIdentityIndex(zeroRun + 1)
    );
  }

  let trailingZeros = 0;
  for (
    let cursor = parentID.length - 1;
    cursor >= 0 && parentID.charCodeAt(cursor) === 46;
    cursor--
  ) {
    trailingZeros++;
  }

  if (trailingZeros >= 2) {
    return (
      parentID.slice(0, -trailingZeros) +
      "~" +
      encodeOwnerIdentityIndex(trailingZeros + 1)
    );
  }

  return parentID + ".";
}

function getOwnerIDReservations(owner: Owner | null): OwnerIDReservations | undefined {
  while (owner) {
    const reservations = ownerIDReservations.get(owner);
    if (reservations) return reservations;
    owner = owner.parent;
  }
  return undefined;
}

function getOwnerIDTrackers(owner: Owner | null): OwnerIDTracker[] | undefined {
  while (owner) {
    const trackers = ownerIDTrackers.get(owner);
    if (trackers) return trackers;
    owner = owner.parent;
  }
  return undefined;
}

/**
 * Resolve the nearest identity-bearing scope.
 *
 * Graph computations omit this cached pointer because their parent already
 * retains the same identity scope. Ordinary lifecycle owners keep the cache
 * to make repeated child creation constant-time.
 */
export function getOwnerIdentityOwner(owner: Owner | null): Owner | null {
  let current = owner;

  while (current) {
    const identityOwner = current.identityOwner;
    if (identityOwner !== undefined) return identityOwner;
    current = current.parent;
  }

  return null;
}

/** Resolve an owner's committed hydration identity. */
export function getOwnerIdentityID(owner: Owner | null): string | undefined {
  return owner?.id;
}

/**
 * Reserve the next identity slot under an owner's identity scope without
 * creating a lifecycle Owner. Async resources use these slots so they share
 * deterministic numbering with child Owners and participate in hydration
 * identity reservations.
 */
export function allocateOwnerIdentityID(owner = getOwner()): string | undefined {
  if (!owner) return undefined;

  const identityOwner = getOwnerIdentityOwner(owner) ?? owner;
  const parentID = getOwnerIdentityID(identityOwner);
  if (parentID === undefined) return undefined;

  const index = identityOwner.nodeCount ?? 0;
  const next = index + 1;
  identityOwner.nodeCount = next;
  recordOwnerIDReservation(owner, identityOwner, next);

  return appendOwnerIdentityID(parentID, index);
}

function recordOwnerIDReservation(
  scopeOwner: Owner | null,
  identityParent: Owner,
  next: number,
): void {
  const id = getOwnerIdentityID(identityParent);
  if (!id) return;

  // Read trackers from the actual owner scope. The identity parent can be
  // above a transparent owner that installed a nested tracker.
  const trackers = getOwnerIDTrackers(scopeOwner);

  for (const tracker of trackers ?? []) {
    tracker.set(id, Math.max(tracker.get(id) ?? 0, next));
  }

  const reservations = getOwnerIDReservations(scopeOwner);
  reservations?.set(id, Math.max(reservations.get(id) ?? 0, next));
}

/**
 * Add an owner-ID tracker to the current owner context. Trackers are inherited
 * as a stack so nested ErrorBoundaries record their own allocations while
 * outer boundaries still account for the complete descendant subtree.
 */
export function enterOwnerIDTracker(tracker: OwnerIDTracker): void {
  const owner = getOwner();
  if (!owner) return;
  const inherited = getOwnerIDTrackers(owner) ?? [];
  ownerIDTrackers.set(owner, [...inherited, tracker]);
}

/**
 * Restore owner-child cursors for descendants skipped by an SSR ErrorBoundary
 * fallback. Reservations for not-yet-created nested owners remain in the
 * request-local registry and are applied when those owners are created.
 */
export function reserveOwnerIDReservations(reservations?: Record<string, number>): void {
  if (!reservations) return;

  const owner = getOwner();
  const registry = getOwnerIDReservations(owner);
  const activeIdentityOwner = getOwnerIdentityOwner(owner);
  const activeIdentityOwnerID = getOwnerIdentityID(activeIdentityOwner);

  for (const [id, next] of Object.entries(reservations)) {
    if (!Number.isSafeInteger(next) || next < 0) continue;

    const previous = registry?.get(id) ?? 0;
    if (registry && next > previous) {
      registry.set(id, next);
    }

    if (
      activeIdentityOwner &&
      activeIdentityOwnerID === id &&
      next > (activeIdentityOwner.nodeCount ?? 0)
    ) {
      activeIdentityOwner.nodeCount = next;
    }
  }
}

/**
 * Returns the owner currently associated with the executing code.
 *
 * @returns The owner, or null when no owner is active.
 */
export function getOwner(): Owner | null {
  return getActiveOwner();
}

/**
 * Creates a new owner and optionally attaches it to a parent owner.
 *
 * Identity-bearing owners consume one child slot from the nearest
 * identity-bearing parent. A root owner starts the compact owner-ID scope.
 * Pass { identity: false } for lifecycle-only scopes that should not affect
 * hydration identity allocation.
 *
 * @param parent The parent owner, or the current owner when omitted.
 * @param options Owner identity options.
 * @returns The newly created owner.
 */
export function createOwner(parent = getOwner(), options: OwnerOptions = {}): Owner {
  assertNotInComputedGetter("createOwner");

  if (parent?.disposed) {
    throw new Error("[Vynn] Cannot create an Owner under a disposed Owner.");
  }

  const hasIdentity = options.identity !== false;
  const identityParent = getOwnerIdentityOwner(parent);
  const identityParentID = getOwnerIdentityID(identityParent);
  let id: string | undefined;

  if (hasIdentity) {
    if (parent === null) {
      id = ROOT_OWNER_ID;
    } else if (identityParent && identityParentID) {
      const index = identityParent.nodeCount ?? 0;
      const next = index + 1;
      identityParent.nodeCount = next;
      id = appendOwnerIdentityID(identityParentID, index);
      recordOwnerIDReservation(parent, identityParent, next);
    }
  }

  const reservations = getOwnerIDReservations(parent);
  const owner: Owner = hasIdentity
    ? { parent, identityOwner: null }
    : Object.assign(Object.create(transparentOwnerPrototype) as Owner, { parent });

  // Transparent scopes do not allocate or own hydration identities. Keep
  // those fields off their instances instead of storing undefined/zero slots.
  if (id !== undefined) {
    owner.id = id;
    owner.nodeCount = reservations?.get(id) ?? 0;
  }

  if (hasIdentity) owner.identityOwner = owner;

  if (parent === null && hasIdentity) {
    ownerIDReservations.set(owner, new Map<string, number>());
  }

  if (parent) {
    // Computation children already carry their own graph teardown. Mark only
    // parents that also acquire structural Owner scopes so disposal can avoid
    // a two-pass child walk for graph-only reactive roots.
    parent.hasLifecycleChildren = true;
    getOwnerChildren(parent).push(owner);
  }

  return owner;
}

/**
 * Runs a synchronous callback with the specified Owner as current.
 *
 * The previous Owner is restored as soon as the callback returns or throws.
 * If the callback returns a Promise, this does not keep the Owner active
 * during that Promise's later continuations. Re-enter the Owner explicitly
 * after each await.
 *
 * @param owner The owner to activate.
 * @param fn The function to execute.
 * @returns The function's return value.
 */
export function runWithOwner<T>(owner: Owner | null, fn: () => T): T {
  if (owner?.disposed && !owner.disposing) {
    throw new Error("[Vynn] Cannot run code inside a disposed Owner.");
  }

  return runWithOwnerExecution(owner, fn);
}

/** Captures the Owner active in the current synchronous execution. */
export function captureOwner(): Owner | null {
  return getOwner();
}

/**
 * Binds a synchronous callback to the current Owner.
 *
 * Useful for Promise.then handlers, event handlers, and other callbacks
 * invoked later. The callback body must remain synchronous: wrapping an
 * async function does not preserve the Owner after its first await. For
 * async functions, capture the Owner and explicitly use runWithOwner()
 * around each continuation that needs it.
 */
export function bindOwner<TArgs extends unknown[], TResult>(
  callback: (...args: TArgs) => TResult,
): (...args: TArgs) => TResult {
  const owner = getOwner();
  return (...args: TArgs) => runWithOwner(owner, () => callback(...args));
}

/**
 * Disposes an owner and all of its descendants.
 *
 * Children are disposed before the current owner's cleanups run.
 *
 * @param owner The owner to dispose.
 */
function disposeOwnerInternal(owner: Owner, detachParent: boolean): void {
  if (owner.disposed) {
    return;
  }

  // Most computed nodes have graph dependencies but no independent lifecycle
  // work. Avoid routing those through the general Owner teardown machinery:
  // the graph disposer already releases observers, queues, and async work.
  // Any node with children, cleanup callbacks, mount work, context, or a
  // user finalizer falls through to the complete lifecycle path below.
  const graphDisposer = owner.disposeGraph;
  const graphHasCancellation = (owner as Owner & {
    onDispose?: () => void;
  }).onDispose !== undefined;
  const fastFinalizerTarget = owner as OwnerWithFinalizer & OwnerWithAdditionalFinalizers;
  const graphHasFinalizer = hasOwnerFinalizers(owner);

  if (graphDisposer && owner.hasLifecycleWork !== true) {
    owner.disposed = true;
    // Cancellation hooks and renderer finalizers may need to re-enter this
    // Owner while the graph is being released.
    if (graphHasCancellation || graphHasFinalizer) owner.disposing = true;

    let errors: unknown[] | undefined;
    try {
      graphDisposer(owner);
    } catch (error) {
      (errors ??= []).push(error);
    }

    const fastFinalizer = fastFinalizerTarget[OWNER_FINALIZER];
    const fastAdditionalFinalizers = fastFinalizerTarget[OWNER_ADDITIONAL_FINALIZERS];
    const runFastFinalizerInOwnerContext =
      fastFinalizerTarget[OWNER_FINALIZER_OWNER_CONTEXT] !== false;
    delete fastFinalizerTarget[OWNER_FINALIZER];
    delete fastFinalizerTarget[OWNER_FINALIZER_OWNER_CONTEXT];
    delete fastFinalizerTarget[OWNER_ADDITIONAL_FINALIZERS];

    // A graph computation with only internal finalizers has no child Owners,
    // cleanups, mounts, or context to traverse. Run the callbacks here rather
    // than routing it through the general lifecycle teardown path.
    if (fastFinalizer) {
      try {
        if (runFastFinalizerInOwnerContext) runWithOwner(owner, () => fastFinalizer(owner));
        else fastFinalizer(owner);
      } catch (error) {
        (errors ??= []).push(error);
      }
    }

    if (fastAdditionalFinalizers) {
      for (const entry of fastAdditionalFinalizers) {
        try {
          if (entry.runInOwnerContext) runWithOwner(owner, () => entry.callback(owner));
          else entry.callback(owner);
        } catch (error) {
          (errors ??= []).push(error);
        }
      }
    }

    if (detachParent) {
      const siblings = owner.parent?.children;
      if (siblings) {
        const lastIndex = siblings.length - 1;
        if (siblings[lastIndex] === owner) siblings.pop();
        else {
          const index = siblings.indexOf(owner);
          if (index !== -1) siblings.splice(index, 1);
        }
      }
    }

    owner.parent = null;
    if (Object.prototype.hasOwnProperty.call(owner, "identityOwner")) owner.identityOwner = null;
    if ("context" in owner) owner.context = undefined;
    if (graphHasCancellation || graphHasFinalizer) owner.disposing = false;

    if (errors?.length === 1) throw errors[0];
    if (errors && errors.length > 1) {
      throw new AggregateError(errors, "[Vynn] Multiple owner cleanups failed.");
    }
    return;
  }

  owner.disposed = true;
  owner.disposing = true;
  let errors: unknown[] | undefined;

  // Computations are Owners too. Tear down their graph links through this
  // lifecycle path instead of allocating and retaining a wrapper Owner.
  // Mark the node disposed first so re-entrant teardown cannot enter twice.
  const disposeGraph = owner.disposeGraph;
  owner.disposeGraph = undefined;
  if (disposeGraph) {
    try {
      disposeGraph(owner);
    } catch (error) {
      (errors ??= []).push(error);
    }
  }

  // The child list is a single lifecycle graph. Preserve Vynn's teardown
  // contract within it: structural scopes unwind in reverse creation order,
  // then graph computations unwind in creation order (the former cleanup-list
  // order). Detach the list once so disposal stays linear rather than repeatedly
  // splicing a large sibling array.
  const children = owner.children;
  if (children) {
    owner.children = undefined;

    const computedChildrenDisposed = !owner.hasLifecycleChildren &&
      disposeComputedComputationChildren(children, owner, (error) => {
        (errors ??= []).push(error);
      });

    if (computedChildrenDisposed) {
      // A homogeneous group of simple synchronous computed nodes was released
      // in one graph-aware pass.
    } else if (!owner.hasLifecycleChildren) {
      // A reactive root containing other Computation children can dispose them
      // directly in creation order. No structural reverse-order pass is needed.
      for (let i = 0; i < children.length; i++) {
        const child = children[i]!;
        if (child.disposed) continue;

        const disposeGraph = child.disposeGraph;
        const childHasFinalizer = hasOwnerFinalizers(child);
        if (
          disposeGraph &&
          child.hasLifecycleWork !== true &&
          !childHasFinalizer
        ) {
          // Inline the graph-only teardown for this hot loop. Computations
          // normally have no nested lifecycle work, but fall back to the full
          // Owner path whenever one has been attached beneath the computation.
          const hasCancellation = (child as Owner & {
            onDispose?: () => void;
          }).onDispose !== undefined;
          child.disposed = true;
          if (hasCancellation) child.disposing = true;

          try {
            disposeGraph(child);
          } catch (error) {
            (errors ??= []).push(error);
          } finally {
            child.parent = null;
            if (hasCancellation) child.disposing = false;
          }
        } else {
          try {
            disposeOwnerInternal(child, false);
          } catch (error) {
            (errors ??= []).push(error);
          }
        }
      }
    } else {
      // Mixed lifecycle trees preserve the contract: structural scopes unwind
      // in reverse creation order, then graph computations unwind in creation order.
      for (let i = children.length - 1; i >= 0; i--) {
        const child = children[i]!;
        if (child.disposed || child.disposeGraph) continue;

        try {
          disposeOwnerInternal(child, false);
        } catch (error) {
          (errors ??= []).push(error);
        }
      }

      for (let i = 0; i < children.length; i++) {
        const child = children[i]!;
        if (child.disposed || !child.disposeGraph) continue;

        try {
          disposeOwnerInternal(child, false);
        } catch (error) {
          (errors ??= []).push(error);
        }
      }
    }

    // Preserve the existing observable contract: once allocated, a disposed
    // Owner keeps its child list as an empty array rather than undefined.
    children.length = 0;
    owner.children = children;
  }

  // Detach the list before running callbacks, matching splice(0)'s behavior:
  // cleanup work registered by a cleanup is not part of this disposal pass.
  const cleanups = owner.cleanups;
  owner.cleanups = undefined;

  // User cleanup callbacks observe their Owner context. Run the captured
  // cleanup list in one scope rather than re-entering for each callback.
  if (cleanups) {
    runWithOwner(owner, () => {
      for (const cleanup of cleanups) {
        try {
          if (typeof cleanup === "function") cleanup();
          else cleanup.dispose();
        } catch (error) {
          (errors ??= []).push(error);
        }
      }

      // Preserve the default callback context while sharing the cleanup scope.
      const target = owner as OwnerWithDisposeCallback;
      const disposeCallback = target[OWNER_DISPOSE_CALLBACK];
      if (
        disposeCallback &&
        target[OWNER_DISPOSE_CALLBACK_OWNER_CONTEXT] !== false
      ) {
        delete target[OWNER_DISPOSE_CALLBACK];
        delete target[OWNER_DISPOSE_CALLBACK_OWNER_CONTEXT];
        try {
          disposeCallback(owner);
        } catch (error) {
          (errors ??= []).push(error);
        }
      }
    });
  }

  // Context-free internal finalizers avoid an unnecessary Owner transition.
  // Callbacks retain the historical Owner context unless they explicitly opt out.
  const target = owner as OwnerWithDisposeCallback;
  const disposeCallback = target[OWNER_DISPOSE_CALLBACK];
  if (disposeCallback) {
    const runInOwnerContext = target[OWNER_DISPOSE_CALLBACK_OWNER_CONTEXT] !== false;
    delete target[OWNER_DISPOSE_CALLBACK];
    delete target[OWNER_DISPOSE_CALLBACK_OWNER_CONTEXT];

    try {
      if (runInOwnerContext) runWithOwner(owner, () => disposeCallback(owner));
      else disposeCallback(owner);
    } catch (error) {
      (errors ??= []).push(error);
    }
  }

  const finalizerTarget = owner as OwnerWithFinalizer & OwnerWithAdditionalFinalizers;
  const finalizer = finalizerTarget[OWNER_FINALIZER];
  const additionalFinalizers = finalizerTarget[OWNER_ADDITIONAL_FINALIZERS];
  const runFinalizerInOwnerContext = finalizerTarget[OWNER_FINALIZER_OWNER_CONTEXT] !== false;
  delete finalizerTarget[OWNER_FINALIZER];
  delete finalizerTarget[OWNER_FINALIZER_OWNER_CONTEXT];
  delete finalizerTarget[OWNER_ADDITIONAL_FINALIZERS];

  if (finalizer) {
    try {
      if (runFinalizerInOwnerContext) runWithOwner(owner, () => finalizer(owner));
      else finalizer(owner);
    } catch (error) {
      (errors ??= []).push(error);
    }
  }

  if (additionalFinalizers) {
    for (const entry of additionalFinalizers) {
      try {
        if (entry.runInOwnerContext) runWithOwner(owner, () => entry.callback(owner));
        else entry.callback(owner);
      } catch (error) {
        (errors ??= []).push(error);
      }
    }
  }

  if (detachParent) {
    const siblings = owner.parent?.children;
    if (siblings) {
      const lastIndex = siblings.length - 1;

      // Parent disposal already visits the last child first. Pop it directly
      // instead of scanning the array with indexOf for every descendant.
      if (siblings[lastIndex] === owner) {
        siblings.pop();
      } else {
        const index = siblings.indexOf(owner);
        if (index !== -1) siblings.splice(index, 1);
      }
    }
  }

  owner.parent = null;
  if (Object.prototype.hasOwnProperty.call(owner, "identityOwner")) owner.identityOwner = null;
  owner.context = undefined;
  owner.disposing = false;

  if (errors?.length === 1) {
    throw errors[0];
  }

  if (errors && errors.length > 1) {
    throw new AggregateError(errors, "[Vynn] Multiple owner cleanups failed.");
  }
}

/**
 * Disposes an owner and all of its descendants.
 *
 * Children are disposed before the current owner's cleanups run.
 *
 * @param owner The owner to dispose.
 */
export function disposeOwner(owner: Owner): void {
  disposeOwnerInternal(owner, true);
}

/**
 * Disposes a group of Owners with one parent-list compaction.
 *
 * Keyed list reconciliation commonly removes many sibling row Owners at once.
 * Removing each one with Array#splice shifts the remaining siblings repeatedly,
 * turning a batch removal into quadratic work. Keep the parent list stable
 * during cleanup, then remove all disposed siblings in one linear pass.
 *
 * Cleanup callbacks still run in the supplied owner order. The surviving
 * siblings retain their original order.
 */
export function disposeOwners(
  owners: readonly Owner[],
  aggregateMessage = "[Vynn] Multiple owner cleanups failed.",
): void {
  if (owners.length === 0) return;

  let commonParent: Owner | null | undefined;
  let multipleParents: Set<Owner> | undefined;
  let errors: unknown[] | undefined;

  for (const owner of owners) {
    const parent = owner.parent;

    if (commonParent === undefined) {
      commonParent = parent;
    } else if (parent !== commonParent) {
      if (!multipleParents) {
        multipleParents = new Set<Owner>();
        if (commonParent) multipleParents.add(commonParent);
      }
      if (parent) multipleParents.add(parent);
    }

    try {
      disposeOwnerInternal(owner, false);
    } catch (error) {
      (errors ??= []).push(error);
    }
  }

  const compactChildren = (parent: Owner): void => {
    const children = parent.children;
    if (!children) return;

    let writeIndex = 0;
    for (let readIndex = 0; readIndex < children.length; readIndex++) {
      const child = children[readIndex]!;
      if (child.disposed) continue;

      children[writeIndex++] = child;
    }
    children.length = writeIndex;
  };

  if (multipleParents) {
    for (const parent of multipleParents) compactChildren(parent);
  } else if (commonParent) {
    compactChildren(commonParent);
  }

  if (errors?.length === 1) {
    throw errors[0];
  }

  if (errors && errors.length > 1) {
    throw new AggregateError(errors, aggregateMessage);
  }
}
