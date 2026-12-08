import { getActiveOwner, runWithOwnerExecution } from "./owner-execution";
import { assertNotInComputedGetter } from "../reactivity/graph";

export type OwnerCleanup = () => void;
export type OwnerContextRecord = Record<string | symbol, unknown>;

type OwnerIDReservations = Map<string, number>;
type OwnerIDTracker = Map<string, number>;

export interface OwnerCleanupHandle {
  owner: Owner | null;
  cleanup: OwnerCleanup | undefined;
  active: boolean;
  generation: number;
}

type OwnerCleanupEntry = OwnerCleanup | OwnerCleanupHandle;

export interface Owner {
  parent: Owner | null;
  firstChild: Owner | null;
  lastChild: Owner | null;
  nextSibling: Owner | null;
  previousSibling: Owner | null;
  cleanups?: OwnerCleanupEntry | OwnerCleanupEntry[];
  cleanupCount?: number;
  cleanupTombstones?: number;
  cleanupGeneration?: number;
  mount?: (() => void | (() => void))[];
  disposed?: boolean;
  /** Temporarily accepts re-entrant children while descendant cleanups are drained. */
  acceptingChildren?: boolean;
  context?: OwnerContextRecord | undefined;
  /** Stable hydration identity for this owner, when it owns an identity slot. */
  id?: string | undefined;
  /** Nearest ancestor (or self) that owns the hydration ID sequence. */
  identityOwner: Owner | null;
  /** Number of identity slots allocated by this owner. */
  nodeCount?: number;
  /** Reservation registry owned by the root identity scope. */
  identityReservations?: OwnerIDReservations;
  /** Nearest owner that installed the active owner-ID tracker stack. */
  identityTrackerOwner?: Owner | null;
  /** Tracker stack installed by this owner, including inherited trackers. */
  identityTrackers?: OwnerIDTracker[];
}

/** Links an ordinary child Owner at the head of the shared sibling chain. */
function linkOwnerChild(parent: Owner, child: Owner): void {
  const firstChild = parent.firstChild;

  child.previousSibling = null;
  child.nextSibling = firstChild;

  if (firstChild) firstChild.previousSibling = child;
  else parent.lastChild = child;

  parent.firstChild = child;
}

/**
 * Appends a computation Owner at the tail of the same sibling chain.
 * Ordinary children are always prepended, so teardown visits all ordinary
 * scopes first and computation nodes afterward, without maintaining a second
 * set of sibling pointers.
 */
function linkOwnerComputation(parent: Owner, child: Owner): void {
  const lastChild = parent.lastChild;

  child.previousSibling = lastChild;
  child.nextSibling = null;

  if (lastChild) lastChild.nextSibling = child;
  else parent.firstChild = child;

  parent.lastChild = child;
}

/** Unlinks one child without searching or shifting sibling entries. */
function unlinkOwnerChild(parent: Owner, child: Owner): void {
  const previousSibling = child.previousSibling;
  const nextSibling = child.nextSibling;

  if (previousSibling) previousSibling.nextSibling = nextSibling;
  else if (parent.firstChild === child) parent.firstChild = nextSibling;

  if (nextSibling) nextSibling.previousSibling = previousSibling;
  else if (parent.lastChild === child) parent.lastChild = previousSibling;

  child.previousSibling = null;
  child.nextSibling = null;
}

const OWNER_CLEANUP_COMPACTION_THRESHOLD = 8;

function getOwnerCleanupCount(
  owner: Owner,
  current: OwnerCleanupEntry | OwnerCleanupEntry[] | undefined,
): number {
  return owner.cleanupCount ??
    (Array.isArray(current) ? current.length : current ? 1 : 0);
}

/** Compacts inactive removable entries while preserving callback order. */
function compactOwnerCleanups(owner: Owner, current: OwnerCleanupEntry[]): void {
  const compacted: OwnerCleanupEntry[] = [];

  for (const entry of current) {
    if (typeof entry === "function" || entry.active) {
      compacted.push(entry);
    }
  }

  owner.cleanups =
    compacted.length === 1
      ? compacted[0]
      : compacted.length
        ? compacted
        : undefined;
  owner.cleanupCount = compacted.length;
  owner.cleanupTombstones = 0;
}

/** Appends either a plain callback or a removable cleanup handle. */
function appendOwnerCleanup(owner: Owner, cleanup: OwnerCleanupEntry): void {
  if (owner.disposed) return;

  let current = owner.cleanups;
  const tombstones = owner.cleanupTombstones ?? 0;

  // Removal stays O(1). Reclaim tombstone slots amortized when later work is
  // appended, rather than shifting the remaining callbacks during removal.
  if (
    Array.isArray(current) &&
    tombstones >= OWNER_CLEANUP_COMPACTION_THRESHOLD &&
    tombstones * 2 >= current.length
  ) {
    compactOwnerCleanups(owner, current);
    current = owner.cleanups;
  }

  const count = getOwnerCleanupCount(owner, current);

  if (!current) {
    owner.cleanups = cleanup;
  } else if (Array.isArray(current)) {
    current.push(cleanup);
  } else {
    owner.cleanups = [current, cleanup];
  }

  owner.cleanupCount = count + 1;
}

/** Registers a cleanup without allocating an array for the common single-item case. */
export function addOwnerCleanup(owner: Owner, cleanup: OwnerCleanup): void {
  appendOwnerCleanup(owner, cleanup);
}

/**
 * Registers a cleanup that can later be removed in O(1) without searching or
 * shifting the owner's cleanup queue.
 */
export function addOwnerCleanupHandle(
  owner: Owner,
  cleanup: OwnerCleanup,
): OwnerCleanupHandle {
  if (owner.disposed) {
    return {
      owner: null,
      cleanup: undefined,
      active: false,
      generation: owner.cleanupGeneration ?? 0,
    };
  }

  const generation = owner.cleanupGeneration ?? 0;
  owner.cleanupGeneration = generation;

  const handle: OwnerCleanupHandle = {
    owner,
    cleanup,
    active: true,
    generation,
  };

  appendOwnerCleanup(owner, handle);
  return handle;
}

/** Removes a cleanup registered with addOwnerCleanupHandle in O(1). */
export function removeOwnerCleanup(
  owner: Owner,
  handle: OwnerCleanupHandle,
): void {
  const current = owner.cleanups;

  if (
    handle.owner !== owner ||
    !handle.active ||
    handle.generation !== (owner.cleanupGeneration ?? 0) ||
    !current ||
    (!Array.isArray(current) && current !== handle)
  ) {
    return;
  }

  handle.active = false;
  handle.cleanup = undefined;
  handle.owner = null;

  const count = getOwnerCleanupCount(owner, current) - 1;
  owner.cleanupCount = count;

  if (count === 0) {
    owner.cleanups = undefined;
    owner.cleanupTombstones = 0;
    return;
  }

  if (!Array.isArray(current)) return;

  owner.cleanupTombstones = (owner.cleanupTombstones ?? 0) + 1;

  // Keep the common two-entry -> one-entry transition compact without a scan.
  if (current.length === 2 && count === 1) {
    owner.cleanups = current[0] === handle ? current[1] : current[0];
    owner.cleanupTombstones = 0;
  }
}

/** Lazily creates mount callbacks only for owners that register onMount work. */
export function getOwnerMounts(owner: Owner): (() => void | (() => void))[] {
  if (owner.disposed) return [];
  return (owner.mount ??= []);
}

export type OwnerOptions = {
  /**
   * Transparent owners carry their parent's identity scope without consuming
   * a hydration ID. Use for lifecycle/context scopes absent from SSR markup.
   */
  identity?: boolean;
};

const ROOT_OWNER_ID = "0";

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

/** Initializes Owner metadata directly on an existing reactive node. */
function initializeOwnerRecord(
  owner: Owner,
  parent: Owner | null,
  options: OwnerOptions,
  computationOwner = false,
): Owner {
  assertNotInComputedGetter("createOwner");

  if (parent?.disposed && !parent.acceptingChildren) {
    throw new Error("[vynn]: Cannot create an owner under an already disposed owner.");
  }

  const hasIdentity = options.identity !== false;
  const identityParent = parent?.identityOwner ?? null;
  const identityParentID = getOwnerIdentityID(identityParent);
  let id: string | undefined;

  if (hasIdentity) {
    if (parent === null) {
      id = ROOT_OWNER_ID;
    } else if (identityParent && identityParentID) {
      const index = identityParent.nodeCount ?? 0;
      identityParent.nodeCount = index + 1;
      id = appendOwnerIdentityID(identityParentID, index);
      recordOwnerIDReservation(parent, identityParent, index + 1);
    }
  }

  const reservations = getOwnerIDReservations(parent);

  Object.assign(owner, {
    parent,
    firstChild: null,
    lastChild: null,
    nextSibling: null,
    previousSibling: null,
    identityOwner: hasIdentity ? owner : identityParent,
  });

  // Only identity-bearing Owners need these own properties. In particular,
  // Computed/Effect Owners are transparent and omit their unused ID fields.
  if (hasIdentity) {
    owner.id = id;
    owner.nodeCount = id ? (reservations?.get(id) ?? 0) : 0;
  }

  // The reservation registry lives on the identity root, not as a duplicated
  // pointer on every descendant.
  if (parent === null && hasIdentity) {
    owner.identityReservations = new Map<string, number>();
  }

  // Avoid storing null tracker pointers on the overwhelmingly common path.
  const trackerOwner = parent?.identityTrackerOwner;
  if (trackerOwner) owner.identityTrackerOwner = trackerOwner;

  if (parent) {
    if (computationOwner) linkOwnerComputation(parent, owner);
    else linkOwnerChild(parent, owner);
  }
  return owner;
}

/**
 * Makes a reactive node itself an Owner. Its original disposer runs as the
 * Owner's finalizer, after child scopes and registered cleanups are released.
 */
export function attachOwnerToNode<T extends { dispose: () => void }>(
  node: T,
  parent: Owner | null = getOwner(),
  onDispose?: () => void,
): T & Owner {
  const owner = initializeOwnerRecord(
    node as T & Owner,
    parent,
    { identity: false },
    true,
  );
  const disposeNode = node.dispose;

  setOwnerDisposeCallback(owner, () => {
    try {
      onDispose?.();
    } finally {
      disposeNode.call(node);
    }
  });

  node.dispose = () => disposeOwner(owner);
  return owner as T & Owner;
}

/**
 * Tears down the child scopes and cleanup registrations created during one
 * computation pass while keeping the computation's Owner alive for its next
 * execution.
 */
export function disposeOwnerScope(owner: Owner): void {
  const errors: unknown[] = [];

  while (owner.firstChild) {
    const child = owner.firstChild;
    try {
      disposeOwner(child);
    } catch (error) {
      errors.push(error);
    }
  }

  const cleanups = owner.cleanups;
  owner.cleanups = undefined;
  if (owner.cleanupCount !== undefined || cleanups) owner.cleanupCount = 0;
  if (owner.cleanupTombstones !== undefined) owner.cleanupTombstones = 0;
  if (owner.cleanupGeneration !== undefined) owner.cleanupGeneration++;

  const runCleanup = (entry: OwnerCleanupEntry): void => {
    let cleanup: OwnerCleanup | undefined;

    if (typeof entry === "function") {
      cleanup = entry;
    } else {
      cleanup = entry.active ? entry.cleanup : undefined;
      entry.active = false;
      entry.cleanup = undefined;
      entry.owner = null;
    }

    if (!cleanup) return;
    try {
      cleanup();
    } catch (error) {
      errors.push(error);
    }
  };

  if (cleanups) {
    if (Array.isArray(cleanups)) {
      for (const cleanup of cleanups) runCleanup(cleanup);
    } else {
      runCleanup(cleanups);
    }
  }

  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    throw new AggregateError(errors, "[Vynn] Multiple computation-scope cleanups failed.");
  }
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
    const reservations = owner.identityReservations;
    if (reservations) return reservations;
    owner = owner.parent;
  }

  return undefined;
}

function getOwnerIDTrackers(owner: Owner | null): OwnerIDTracker[] | undefined {
  return owner?.identityTrackerOwner?.identityTrackers;
}

/**
 * Updates cached tracker-owner references in descendants that inherited the
 * previous tracker scope. Nested tracker scopes keep their own references.
 *
 * This traversal is only needed when a tracker is installed after descendants
 * already exist. Normal boundary setup happens before child creation, leaving
 * tracker lookup itself constant-time.
 */
function updateOwnerIDTrackerDescendants(
  owner: Owner,
  previousTrackerOwner: Owner | null,
): void {
  const pending: Owner[] = [];
  if (owner.firstChild) pending.push(owner.firstChild);

  while (pending.length > 0) {
    const child = pending.pop()!;

    // A nested tracker scope blocks descent, not sibling traversal.
    if (child.nextSibling) pending.push(child.nextSibling);
    if ((child.identityTrackerOwner ?? null) !== previousTrackerOwner) continue;

    child.identityTrackerOwner = owner;
    if (child.firstChild) pending.push(child.firstChild);
  }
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

  const index = identityOwner.nodeCount ?? 0;
  identityOwner.nodeCount = index + 1;
  recordOwnerIDReservation(owner, identityOwner, index + 1);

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
  const previousTrackerOwner = owner.identityTrackerOwner ?? null;
  const inherited = previousTrackerOwner?.identityTrackers ?? [];
  owner.identityTrackers = [...inherited, tracker];

  if (previousTrackerOwner === owner) return;

  owner.identityTrackerOwner = owner;
  updateOwnerIDTrackerDescendants(owner, previousTrackerOwner);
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
  return initializeOwnerRecord({} as Owner, parent, options);
}

/**
 * Runs a function with the specified owner as the current owner.
 *
 * The previous owner is restored after execution, including when the
 * function throws an error.
 *
 * @param owner The owner to activate.
 * @param fn The function to execute.
 * @returns The function's return value.
 */
export function runWithOwner<T>(owner: Owner | null, fn: () => T): T {
  return runWithOwnerExecution(owner, fn);
}

/**
 * Disposes an owner and all of its descendants.
 *
 * Children are disposed before the current owner's cleanups run.
 *
 * @param owner The owner to dispose.
 */
export function disposeOwner(owner: Owner): void {
  if (owner.disposed) {
    return;
  }

  owner.disposed = true;
  owner.acceptingChildren = true;
  owner.mount = undefined;
  const errors: unknown[] = [];

  // Detach the shared sibling chain before running user cleanups. The current
  // head points its previous link at itself as a sentinel: re-entrant disposal
  // can still unlink pending siblings from this detached chain without changing
  // the fresh owner.firstChild/lastChild list. Read nextSibling after disposal
  // because a cleanup may splice one or more pending siblings out of the chain.
  //
  // Ordinary Owners are prepended and computation Owners appended, so this
  // chain preserves the established order: ordinary child scopes first, then
  // computations in creation order. Descendant cleanups can create new
  // children on the fresh chain, which is drained in a subsequent pass.
  while (owner.firstChild) {
    let child: Owner | null = owner.firstChild;
    owner.firstChild = null;
    owner.lastChild = null;

    while (child) {
      child.previousSibling = child;

      try {
        disposeOwner(child);
      } catch (error) {
        errors.push(error);
      }

      const nextSibling: Owner | null = child.nextSibling;
      child.nextSibling = null;
      child = nextSibling;
    }
  }

  // No new child scope may be attached after the descendant drain completes.
  // The temporary flag preserves re-entrant child creation from descendant
  // cleanups without allowing orphan Owners after this disposal pass.
  delete owner.acceptingChildren;

  // Detach storage before callbacks run. Cleanup registered by a cleanup is
  // deliberately left out of this disposal pass. Advancing the generation
  // makes every outstanding handle inert before user callbacks execute.
  const cleanups = owner.cleanups;
  owner.cleanups = undefined;
  if (owner.cleanupCount !== undefined || cleanups) owner.cleanupCount = 0;
  if (owner.cleanupTombstones !== undefined) owner.cleanupTombstones = 0;
  if (owner.cleanupGeneration !== undefined) owner.cleanupGeneration++;

  const runCleanup = (entry: OwnerCleanupEntry): void => {
    let cleanup: OwnerCleanup | undefined;

    if (typeof entry === "function") {
      cleanup = entry;
    } else {
      cleanup = entry.active ? entry.cleanup : undefined;
      entry.active = false;
      entry.cleanup = undefined;
      entry.owner = null;
    }

    if (!cleanup) return;

    try {
      cleanup();
    } catch (error) {
      errors.push(error);
    }
  };

  if (cleanups) {
    if (Array.isArray(cleanups)) {
      for (const cleanup of cleanups) runCleanup(cleanup);
    } else {
      runCleanup(cleanups);
    }
  }

  const disposeCallback = (owner as OwnerWithDisposeCallback)[OWNER_DISPOSE_CALLBACK];
  if (disposeCallback) {
    delete (owner as OwnerWithDisposeCallback)[OWNER_DISPOSE_CALLBACK];
    try {
      disposeCallback(owner);
    } catch (error) {
      errors.push(error);
    }
  }

  // Reservations are scoped to the identity root. Remove this Owner's entry
  // so repeated subtree mount/unmount does not grow the root Map forever.
  const reservations = getOwnerIDReservations(owner);
  if (owner.id !== undefined) reservations?.delete(owner.id);

  const parent = owner.parent;
  const isDetachedListHead = owner.previousSibling === owner;

  // All child and computation Owners share one intrusive sibling chain.
  if (parent && !isDetachedListHead) unlinkOwnerChild(parent, owner);

  owner.parent = null;
  owner.identityOwner = null;
  owner.identityReservations = undefined;
  owner.identityTrackerOwner = undefined;
  owner.identityTrackers = undefined;
  owner.context = undefined;
  owner.firstChild = null;
  owner.lastChild = null;
  owner.previousSibling = null;

  if (!isDetachedListHead) {
    owner.nextSibling = null;
  }

  if (errors.length === 1) {
    throw errors[0];
  }

  if (errors.length > 1) {
    throw new AggregateError(errors, "[Vynn] Multiple owner cleanups failed.");
  }
}
