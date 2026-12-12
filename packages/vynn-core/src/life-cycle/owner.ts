import { getActiveOwner, runWithOwnerExecution } from "./owner-execution";
import { assertNotInComputedGetter } from "../reactivity/graph";

export type OwnerCleanup = (() => void) | { dispose(): void };

export interface Owner {
  parent: Owner | null;
  children?: Owner[];
  cleanups?: OwnerCleanup[];
  mount?: (() => void | (() => void))[];
  disposed?: boolean;
  disposing?: boolean;
  context?: Map<string | symbol, unknown>;
  /** Stable hydration identity for this owner, when it owns an identity slot. */
  id: string | undefined;
  /** Nearest ancestor (or self) that owns the hydration ID sequence. */
  identityOwner: Owner | null;
  /** Number of identity slots allocated by this owner. */
  nodeCount: number;
}

/** Lazily creates a child list only for owners that actually acquire children. */
export function getOwnerChildren(owner: Owner): Owner[] {
  return (owner.children ??= []);
}

/** Lazily creates a cleanup list only for owners that register cleanup work. */
export function getOwnerCleanups(owner: Owner): OwnerCleanup[] {
  return (owner.cleanups ??= []);
}

/** Lazily creates mount callbacks only for owners that register onMount work. */
export function getOwnerMounts(owner: Owner): (() => void | (() => void))[] {
  return (owner.mount ??= []);
}

/** Lazily creates a context map only for owners that actually provide context. */
export function getOwnerContextMap(owner: Owner): Map<string | symbol, unknown> {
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

const ownerIDReservations = new WeakMap<Owner, OwnerIDReservations>();
const ownerIDTrackers = new WeakMap<Owner, OwnerIDTracker[]>();

const OWNER_DISPOSE_CALLBACK = Symbol("vynn.owner-dispose-callback");
type OwnerWithDisposeCallback = Owner & {
  [OWNER_DISPOSE_CALLBACK]?: (owner: Owner) => void;
};

/** Registers one shared finalizer for releasing private metadata after disposal. */
export function setOwnerDisposeCallback(
  owner: Owner,
  callback: (owner: Owner) => void,
): void {
  (owner as OwnerWithDisposeCallback)[OWNER_DISPOSE_CALLBACK] = callback;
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

  const identityOwner = owner.identityOwner ?? owner;
  const parentID = getOwnerIdentityID(identityOwner);
  if (parentID === undefined) return undefined;

  const index = identityOwner.nodeCount++;
  recordOwnerIDReservation(owner, identityOwner, identityOwner.nodeCount);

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
  const activeIdentityOwner = owner?.identityOwner ?? null;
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
      next > activeIdentityOwner.nodeCount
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
  const identityParent = parent?.identityOwner ?? null;
  const identityParentID = getOwnerIdentityID(identityParent);
  let id: string | undefined;

  if (hasIdentity) {
    if (parent === null) {
      id = ROOT_OWNER_ID;
    } else if (identityParent && identityParentID) {
      const index = identityParent.nodeCount++;
      id = appendOwnerIdentityID(identityParentID, index);
      recordOwnerIDReservation(parent, identityParent, identityParent.nodeCount);
    }
  }

  const reservations = getOwnerIDReservations(parent);

  const owner: Owner = {
    parent,
    id,
    identityOwner: null,
    nodeCount: id ? (reservations?.get(id) ?? 0) : 0,
  };

  owner.identityOwner = hasIdentity ? owner : identityParent;

  if (parent === null && hasIdentity) {
    ownerIDReservations.set(owner, new Map<string, number>());
  }

  if (parent) getOwnerChildren(parent).push(owner);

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

  owner.disposed = true;
  owner.disposing = true;
  let errors: unknown[] | undefined;

  // Dispose children in reverse creation order. A child being disposed by a
  // surrounding batch can still be present in this array; remove that stale
  // reference so re-entrant parent disposal cannot get stuck on it.
  const children = owner.children;
  if (children) {
    while (children.length > 0) {
      const child = children[children.length - 1]!;
      if (child.disposed) {
        children.pop();
        continue;
      }

      try {
        disposeOwnerInternal(child, true);
      } catch (error) {
        (errors ??= []).push(error);
      }
    }
  }

  // Detach the list before running callbacks, matching splice(0)'s behavior:
  // cleanup work registered by a cleanup is not part of this disposal pass.
  const cleanups = owner.cleanups;
  owner.cleanups = undefined;

  // Every callback in one Owner's cleanup phase runs in the same execution
  // scope. Re-entering the owner for each cleanup and its finalizer is
  // redundant: no user code runs between callbacks, and each callback still
  // observes this Owner as active. This avoids several context switches per
  // row during large list removal and root disposal.
  if (cleanups || (owner as OwnerWithDisposeCallback)[OWNER_DISPOSE_CALLBACK]) {
    runWithOwner(owner, () => {
      if (cleanups) {
        for (const cleanup of cleanups) {
          try {
            if (typeof cleanup === "function") cleanup();
            else cleanup.dispose();
          } catch (error) {
            (errors ??= []).push(error);
          }
        }
      }

      // Read the finalizer after cleanups, preserving the ability for a cleanup
      // to replace it. It still runs after every captured cleanup callback.
      const disposeCallback = (owner as OwnerWithDisposeCallback)[OWNER_DISPOSE_CALLBACK];
      if (disposeCallback) {
        delete (owner as OwnerWithDisposeCallback)[OWNER_DISPOSE_CALLBACK];
        try {
          disposeCallback(owner);
        } catch (error) {
          (errors ??= []).push(error);
        }
      }
    });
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
  owner.identityOwner = null;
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
