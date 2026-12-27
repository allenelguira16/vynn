/* eslint-disable @typescript-eslint/no-explicit-any */

export const REF: unique symbol = Symbol("vynn.reactivity.ref");
export const WRITABLE_REF: unique symbol = Symbol("vynn.reactivity.writable-ref");
export const ASYNC_DATA_SSR_KEY = "$AD";
export const ASYNC_PENDING_STATUS_KEY = "$pending";

export interface ReactiveRef<T> {
  readonly [REF]: T;
  readonly value: T;
}

export interface WritableReactiveRef<T> extends ReactiveRef<T> {
  value: T;
}

export type State<T> = WritableReactiveRef<T>;
export type Computed<T> = ReactiveRef<T>;
type StoreArrayValue<T> = T extends ReactiveRef<unknown> ? T : StoreValue<T>;
type StoreCollectionValue<T> = T extends ReactiveRef<unknown> ? T : StoreValue<T>;

export type StoreValue<T> =
  T extends ReactiveRef<infer Value>
    ? Value
    : T extends Function | Date | Error | RegExp | PromiseLike<unknown>
      ? T
      : T extends Map<infer Key, infer Value>
        ? Map<Key, StoreCollectionValue<Value>>
        : T extends ReadonlyMap<infer Key, infer Value>
          ? ReadonlyMap<Key, StoreCollectionValue<Value>>
          : T extends Set<infer Value>
            ? Set<StoreCollectionValue<Value>>
            : T extends ReadonlySet<infer Value>
              ? ReadonlySet<StoreCollectionValue<Value>>
              : T extends WeakMap<infer Key extends object, infer Value>
                ? WeakMap<Key, Value>
                : T extends WeakSet<infer Value extends object>
                  ? WeakSet<Value>
                  : T extends readonly unknown[]
                    ? { [Key in keyof T]: StoreArrayValue<T[Key]> }
                    : T extends object
                      ? { [Key in keyof T]: StoreValue<T[Key]> }
                      : T;
export type Store<T extends object> = StoreValue<T>;
export type Async<T> = State<T>;
export type OwnerCleanup = (() => void) | { dispose(): void };

export interface Source {
  /** The common one-subscriber case stays inline. */
  observer?: Computation;
  /** Reverse dependency index for the first inline observer. */
  observerSlot?: number;
  /** The second subscriber also stays inline. */
  observer2?: Computation;
  /** Reverse dependency index for the second inline observer. */
  observerSlot2?: number;
  /** Three or more subscribers promote to indexed arrays. */
  observers?: Computation[];
  /** Reverse indices into each observer's dependency list. */
  observerSlots?: number[];
  /** Metadata lets store property sources release themselves when unobserved. */
  storeTarget?: object;
  storeKey?: unknown;
  version?: number;
}

export interface Computation extends Source, Owner {
  readonly kind: "computed" | "effect" | "resource";
  hydratedValueWhilePending?: boolean;
  hydrationProbeComplete?: boolean;
  resourceReadOwner?: Owner | null;
  resourceReadOwners?: Set<Owner>;
  refresh?: () => void;
  exposeOwnerDuringRun?: boolean;
  version: number;
  /** Compatibility alias for parent. Computations are themselves owner nodes. */
  readonly owner: Owner | null;
  /** Dependency storage is inline for the common one- and two-source cases. */
  dependency0?: Source;
  dependency1?: Source;
  dependencySlot0?: number;
  dependencySlot1?: number;
  dependencyList?: Source[];
  dependencySlotList?: number[];
  /** Read-only snapshots retained for internal tooling compatibility. */
  readonly dependencies: Source[];
  readonly dependencySlots: number[];
  readonly priority: 0 | 1 | 2;
  execute: (signal?: AbortSignal) => unknown;
  /** Legacy inspection alias retained for existing internal tests/tooling. */
  callback?: (signal?: AbortSignal) => unknown;
  /** Manually runs the computation once, matching the previous internal API. */
  run: () => void;
  dirty: boolean;
  running: boolean;
  queued: boolean;
  runID: number;
  controller?: AbortController;
  cleanup?: () => void;
  currentValue?: unknown;
  hasValue?: boolean;
  pending?: boolean;
  pendingPromise?: Promise<unknown>;
  error?: unknown;
  hasError?: boolean;
  writable?: boolean;
  equals?: false | ((previous: unknown, next: unknown) => boolean);
  resourceID?: string;
  asyncResource?: boolean;
  /** Excludes lazy module resources from SSR value serialization. */
  lazyGetter?: boolean;
  onDispose?: () => void;
  /** Active synchronous generator execution; cancelled before rerun/disposal. */
  generator?: Generator<unknown, unknown, unknown>;
  cancelGenerator?: () => void;
  /** A hydration probe may create a generator before its first live step. */
  initialResult?: unknown;
  initialResultReady?: boolean;
  initialController?: AbortController;
  dispose: () => void;
}

export interface Owner {
  readonly kind: "owner" | "computed" | "effect" | "resource";
  parent: Owner | null;
  children?: Owner[];
  /** The first two cleanup registrations stay inline on the Owner. */
  cleanup1?: OwnerCleanup;
  cleanup2?: OwnerCleanup;
  /** Promoted storage for three or more cleanup registrations or array access. */
  cleanups?: OwnerCleanup[];
  /** One shared finalizer without allocating a cleanup array for single-callback Owners. */
  disposeCallback?: OwnerCleanup;
  mounts?: Array<() => void | (() => void)>;
  context?: Map<string | symbol, unknown>;
  readonly identity: boolean;
  readonly identityID: string;
  /** Compatibility alias for identity-bearing Owners used by lazy SSR markers. */
  readonly id?: string;
  /** Compatibility alias retained for the existing renderer's mount queue. */
  mount?: Array<() => void | (() => void)>;
  readonly disposed: boolean;
  /** True while teardown callbacks are running. */
  disposing?: boolean;
  /** Compatibility marker and graph-only teardown hook for renderer internals. */
  disposeGraph?: (owner: Owner) => void;
  /** Identity-bearing Owners lazily own child ID compatibility counters. */
  nextChildID?: number;
  nextNodeID?: number;
  mountsRun: boolean;
}

export interface OwnerOptions {
  identity?: boolean;
}

export class NotReadyError extends Error {
  readonly promise: Promise<unknown>;
  readonly boundary?: (promise: Promise<unknown>) => void;

  constructor(promise: Promise<unknown>, boundary?: (promise: Promise<unknown>) => void) {
    super();
    this.name = "NotReadyError";
    this.promise = promise;
    this.boundary = boundary;
  }
}
export class PendingReadError extends NotReadyError {
  readonly source: Source;
  readonly registerBoundary: boolean;

  constructor(promise: Promise<unknown>, source: Source, registerBoundary = true) {
    const boundary = getRuntimeAsyncBoundary();
    super(promise, boundary);
    this.name = "PendingReadError";
    this.source = source;
    this.registerBoundary = registerBoundary;
    if (registerBoundary && boundary) {
      runBoundaryHandler(() => boundary(promise));
    }
  }
}
type ErrorBoundary = (error: Error) => void;
export type AsyncBoundaryHandler = (promise: Promise<unknown>) => void;

let activeOwner: Owner | null = null;
let hasActiveOwnerOverride = false;
let activeComputation: Computation | null = null;
let activeComputationCreationScope: Computation | null = null;

const OWNER_SCOPE_KIND = Symbol("vynn.owner-context-scope");
const OWNER_EXECUTION_SCOPE_KIND = Symbol("vynn.owner-execution-scope");
type OwnerScopeOverlay = {
  [OWNER_SCOPE_KIND]: true;
  ownerContext: Owner | null | undefined;
  resourceReadOwner: Owner | null | undefined;
};
type OwnerExecutionScope = {
  [OWNER_EXECUTION_SCOPE_KIND]: true;
  ownerContext: Owner | null | undefined;
  resourceReadOwner: Owner | null | undefined;
  parentScope?: OwnerScopeValue;
};
type ComputedOwnerScope = {
  parent: Owner | null;
  computedOwner?: Owner | null;
};
type OwnerScopeValue = OwnerScopeOverlay | OwnerExecutionScope | ComputedOwnerScope;
let activeOwnerScope: OwnerScopeValue | undefined;
let tracking = true;
/** Boundary state changes must be allowed to invalidate the render effect that read the old boundary state. */
let notifyingActiveObserver = false;
let batchDepth = 0;
let flushingSync = false;
let effectFlushScheduled = false;
let flushingEffects = false;

const syncQueues: [Set<Computation>, Set<Computation>] = [new Set(), new Set()];
const effectQueue = new Set<Computation>();
const errorBoundaries = new WeakMap<Owner, ErrorBoundary | null>();
const asyncBoundaries = new WeakMap<Owner, AsyncBoundaryHandler | null>();
const mountedOwners = new WeakSet<Owner>();
const queuedOwnerMounts = new WeakSet<Owner>();
let runtimeErrorBoundary: (() => ErrorBoundary | undefined) | undefined;

export interface ReactivityRuntimeIntegration {
  getErrorBoundary?: () => ErrorBoundary | undefined;
  getAsyncBoundary?: () => AsyncBoundaryHandler | undefined;
  areHydrationClaimsDisabled?: () => boolean;
  withHydrationClaimsDisabled?: <T>(callback: () => T) => T;
  /** Schedules a status transition after root and lazy hydration complete. */
  runAfterHydration?: (callback: () => void) => void;
  beginHydrationAttempt?: () => unknown;
  rollbackHydrationAttempt?: (snapshot: unknown) => void;
}
let runtimeIntegration: ReactivityRuntimeIntegration | undefined;


function isPromiseLike<T = unknown>(value: unknown): value is PromiseLike<T> {
  return value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function";
}

function isGenerator(value: unknown): value is Generator<unknown, unknown, unknown> {
  return value !== null &&
    typeof value === "object" &&
    typeof (value as { next?: unknown }).next === "function" &&
    typeof (value as { throw?: unknown }).throw === "function";
}

function getRootOwner(owner: Owner | null): Owner | null {
  let root = owner;
  while (root?.parent) root = root.parent;
  return root;
}

function getIdentityOwner(owner: Owner | null): Owner | null {
  let current = owner;
  while (current && !current.identity) current = current.parent;
  return current;
}

function isOwnerScopeOverlay(scope: OwnerScopeValue): scope is OwnerScopeOverlay {
  return OWNER_SCOPE_KIND in scope;
}
function isOwnerExecutionScope(scope: OwnerScopeValue): scope is OwnerExecutionScope {
  return OWNER_EXECUTION_SCOPE_KIND in scope;
}

function getComputedScopeOwner(scope: ComputedOwnerScope): Owner | null {
  return scope.parent ?? scope.computedOwner ?? null;
}

function getOwnerScopeValue(
  scope: OwnerScopeValue | undefined,
  kind: "context" | "resource"
): Owner | null | undefined {
  if (!scope) {
    const computedOwner = activeComputedOwnerResolver?.();
    if (computedOwner !== undefined) return computedOwner;
    // An explicit runWithOwner(null) masks async-local fallbacks.
    return hasActiveOwnerOverride ? undefined : asyncOwnerResolver?.();
  }
  if (isOwnerScopeOverlay(scope)) {
    return kind === "context" ? scope.ownerContext : scope.resourceReadOwner;
  }
  if (isOwnerExecutionScope(scope)) {
    if (kind === "context") return scope.ownerContext;
    return scope.resourceReadOwner !== undefined
      ? scope.resourceReadOwner
      : getOwnerScopeValue(scope.parentScope, "resource");
  }
  return getComputedScopeOwner(scope);
}

function getOwnerCreationScope(): Owner | null {
  // Effects expose their captured parent through getOwner(), but implicit
  // lifecycle work created by an effect belongs to the effect Computation.
  // Explicit nested runWithOwner() calls clear this marker and take priority.
  if (
    activeComputation?.kind === "effect" &&
    activeComputationCreationScope === activeComputation &&
    activeComputation.running &&
    !activeComputation.disposed
  ) {
    return activeComputation;
  }

  if (activeOwner) return activeOwner;
  const scope = activeOwnerScope;
  if (scope) {
    // Owner overlays represent the current committed/draft lifecycle scope.
    // This must precede the null activeOwner override installed by computed
    // execution, otherwise speculative children become ownerless.
    return isOwnerScopeOverlay(scope) || isOwnerExecutionScope(scope)
      ? scope.ownerContext ?? null
      : scope as Owner;
  }
  return activeComputation ?? resolveActiveOwner() ?? null;
}

function runOwnerScope<T>(scope: OwnerScopeValue, callback: () => T): T {
  const previous = activeOwnerScope;
  activeOwnerScope = scope;
  try {
    return callback();
  } finally {
    activeOwnerScope = previous;
  }
}

let activeComputedOwnerResolver: (() => Owner | null | undefined) | undefined;
let asyncOwnerResolver: (() => Owner | null | undefined) | undefined;

function isOwnerMounted(owner: Owner | null): boolean {
  let current = owner;
  while (current) {
    if (mountedOwners.has(current)) return true;
    current = current.parent;
  }
  return false;
}

function scheduleOwnerTreeMounts(owner: Owner): void {
  if (!owner.parent || !isOwnerMounted(owner.parent) || queuedOwnerMounts.has(owner)) return;
  queuedOwnerMounts.add(owner);
  queueMicrotask(() => {
    queuedOwnerMounts.delete(owner);
    if (!owner.disposed) runOwnerTreeMounts(owner);
  });
}

function resolveActiveOwner(): Owner | null {
  if (hasActiveOwnerOverride) return activeOwner;
  return asyncOwnerResolver?.() ?? null;
}

export function getOwner(): Owner | null { return resolveActiveOwner(); }
export function captureOwner(): Owner | null { return resolveActiveOwner(); }

export function runWithOwner<T>(owner: Owner | null, callback: () => T): T {
  if (owner?.disposed && !owner.disposing) {
    throw new Error("[Vynn] Cannot run code inside a disposed Owner.");
  }
  const previous = activeOwner;
  const previousOverride = hasActiveOwnerOverride;
  const previousCreationScope = activeComputationCreationScope;
  activeOwner = owner;
  hasActiveOwnerOverride = true;
  activeComputationCreationScope = null;
  try {
    return runOwnerScope({
      [OWNER_EXECUTION_SCOPE_KIND]: true,
      ownerContext: owner ?? undefined,
      resourceReadOwner: owner ?? undefined,
      parentScope: activeOwnerScope
    }, callback);
  } finally {
    activeOwner = previous;
    hasActiveOwnerOverride = previousOverride;
    activeComputationCreationScope = previousCreationScope;
  }
}

function runWithComputationOwnerScope<T>(
  computation: Computation,
  callback: () => T,
  exposeParent: boolean
): T {
  const previousOwner = activeOwner;
  const previousOverride = hasActiveOwnerOverride;
  const previousCreationScope = activeComputationCreationScope;

  const exposedOwner = exposeParent
    ? computation.parent ?? computation
    : null;
  activeOwner = exposedOwner;
  hasActiveOwnerOverride = true;
  activeComputationCreationScope = computation;

  try {
    return runOwnerScope({
      [OWNER_EXECUTION_SCOPE_KIND]: true,
      ownerContext: exposedOwner ?? undefined,
      resourceReadOwner: computation.parent ?? undefined,
      parentScope: activeOwnerScope
    }, callback);
  } finally {
    activeOwner = previousOwner;
    hasActiveOwnerOverride = previousOverride;
    activeComputationCreationScope = previousCreationScope;
  }
}

export function bindOwner<Args extends unknown[], Result>(
  callback: (...args: Args) => Result
): (...args: Args) => Result {
  const owner = resolveActiveOwner();
  return (...args) => runWithOwner(owner, () => callback(...args));
}

function createOwnerNode(parent: Owner | null, options: OwnerOptions, attach: boolean): Owner {
  if (parent?.disposed) throw new Error("[Vynn] Cannot create an Owner under a disposed Owner.");
  const identity = options.identity !== false;
  const identityOwner = getIdentityOwner(parent);
  const identityID = identity
    ? (identityOwner
      ? appendOwnerIdentityID(identityOwner.identityID, identityOwner.nextChildID!++)
      : "0")
    : (identityOwner?.identityID ?? "0");
  if (identity && identityOwner) identityOwner.nextNodeID = identityOwner.nextChildID;
  const owner: Owner = {
    kind: "owner",
    parent,
    identity,
    identityID,
    ...(identity ? { id: identityID, nextChildID: 0, nextNodeID: 0 } : {}),
    disposed: false,
    mountsRun: false
  };
  if (attach && parent) {
    (parent.children ??= []).push(owner);
    scheduleOwnerTreeMounts(owner);
  }
  return owner;
}

export function createOwner(parent: Owner | null = getOwnerCreationScope(), options: OwnerOptions = {}): Owner {
  return createOwnerNode(parent, options, true);
}

function isComputationNode(owner: Owner): owner is Computation {
  return owner.kind === "computed" || owner.kind === "effect" || owner.kind === "resource";
}

function runOwnerCleanup(owner: Owner, cleanup: OwnerCleanup): void {
  runWithOwner(owner, () => untrack(() => {
    if (typeof cleanup === "function") cleanup();
    else cleanup.dispose();
  }));
}

/** Adds a cleanup without allocating an array for the common one/two callback cases. */
export function addOwnerCleanup(owner: Owner, cleanup: OwnerCleanup): void {
  if (owner.cleanups) {
    owner.cleanups.push(cleanup);
  } else if (owner.cleanup1 === undefined) {
    owner.cleanup1 = cleanup;
  } else if (owner.cleanup2 === undefined) {
    owner.cleanup2 = cleanup;
  } else {
    owner.cleanups = [owner.cleanup1, owner.cleanup2, cleanup];
    owner.cleanup1 = undefined;
    owner.cleanup2 = undefined;
  }
}

/** Removes one cleanup, including either inline slot, without materializing an array. */
export function removeOwnerCleanup(owner: Owner, cleanup: OwnerCleanup): void {
  if (owner.cleanup1 === cleanup) {
    owner.cleanup1 = owner.cleanup2;
    owner.cleanup2 = undefined;
    return;
  }
  if (owner.cleanup2 === cleanup) {
    owner.cleanup2 = undefined;
    return;
  }
  const cleanups = owner.cleanups;
  if (!cleanups) return;
  const index = cleanups.indexOf(cleanup);
  if (index !== -1) cleanups.splice(index, 1);
}

/** Snapshots cleanup entries before executing them so late registrations are deferred. */
function runOwnerCleanups(owner: Owner, errors: unknown[]): void {
  const first = owner.cleanup1;
  const second = owner.cleanup2;
  const cleanups = owner.cleanups;
  owner.cleanup1 = undefined;
  owner.cleanup2 = undefined;
  owner.cleanups = undefined;

  if (first !== undefined) {
    try { runOwnerCleanup(owner, first); }
    catch (error) { errors.push(error); }
  }
  if (second !== undefined) {
    try { runOwnerCleanup(owner, second); }
    catch (error) { errors.push(error); }
  }
  if (cleanups) {
    for (const cleanup of cleanups) {
      try { runOwnerCleanup(owner, cleanup); }
      catch (error) { errors.push(error); }
    }
  }
}

function runOwnerDisposeCallback(owner: Owner, errors: unknown[]): void {
  const callback = owner.disposeCallback;
  owner.disposeCallback = undefined;
  if (!callback) return;
  try { runOwnerCleanup(owner, callback); }
  catch (error) { errors.push(error); }
}

function throwDisposalErrors(errors: unknown[], message: string): void {
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, message);
}

function disposeOwnerScope(owner: Owner): void {
  const errors: unknown[] = [];
  disposeOwnerChildren(owner, errors);
  runOwnerDisposeCallback(owner, errors);

  // Clear all current cleanup entries before running them. Registrations made
  // during teardown belong to the next scope and are not consumed by this pass.
  runOwnerCleanups(owner, errors);

  if (owner.mounts ?? owner.mount) {
    const mounts = owner.mounts ?? owner.mount!;
    mounts.length = 0;
    owner.mounts = undefined;
    owner.mount = undefined;
  }
  owner.mountsRun = false;
  throwDisposalErrors(errors, "[Vynn] Multiple Owner scope cleanups failed.");
}

function disposeComputation(computation: Computation): void {
  disposeOwner(computation);
}

const NOOP_EXECUTE = (): undefined => undefined;

function stopResourceInitializer(computation: Computation): void {
  if (computation.kind !== "resource" || !computation.writable) return;

  detachDependencies(computation);
  disposeOwnerScope(computation);
  computation.execute = NOOP_EXECUTE;
  computation.callback = NOOP_EXECUTE;
  computation.dirty = false;
  computation.queued = false;
  computation.controller = undefined;
  syncQueues[0].delete(computation);
  syncQueues[1].delete(computation);
  effectQueue.delete(computation);

  const parent = computation.parent;
  const children = parent?.children;
  if (children) {
    const index = children.indexOf(computation);
    if (index >= 0) children.splice(index, 1);
    if (children.length === 0) parent!.children = undefined;
  }

  computation.resourceReadOwner = undefined;
  computation.resourceReadOwners = undefined;
}

function disposeComputationGraph(owner: Owner): void {
  const computation = owner as Computation;
  computation.callback = undefined;
  computation.execute = NOOP_EXECUTE;
  releaseDisposedComputationFromUpdate(computation);
  computation.runID++;
  const wasPending = computation.pending;
  computation.controller?.abort();
  computation.controller = undefined;
  computation.pending = false;
  if (wasPending) notify(pendingStatusSource(computation));
  computation.cancelGenerator?.();
  computation.cancelGenerator = undefined;
  computation.generator = undefined;
  computation.queued = false;
  syncQueues[0].delete(computation);
  syncQueues[1].delete(computation);
  effectQueue.delete(computation);
  detachDependencies(computation);

  const cleanup = computation.cleanup;
  computation.cleanup = undefined;
  const errors: unknown[] = [];
  if (cleanup) {
    try { runWithOwner(computation, () => untrack(cleanup)); }
    catch (error) { errors.push(error); }
  }
  if (computation.onDispose) {
    const onDispose = computation.onDispose;
    computation.onDispose = undefined;
    try { runWithOwner(computation, () => untrack(onDispose)); }
    catch (error) { errors.push(error); }
  } else {
    computation.onDispose = undefined;
  }
  throwDisposalErrors(errors, "[Vynn] Multiple Computation cleanups failed.");
}

function disposeOwnerChildren(owner: Owner, errors: unknown[]): void {
  const children = owner.children;
  if (!children) return;

  // Snapshot because each child's disposal unlinks itself from this parent.
  // Owner siblings tear down in reverse creation order; computation scopes
  // tear down in creation order, after their nested Owner branches.
  const snapshot = [...children];
  for (let pass = 0; pass < 2; pass++) {
    const group = snapshot.filter(child => isComputationNode(child) === (pass === 1));
    const ordered = pass === 0 ? group.reverse() : group;
    for (const child of ordered) {
      if (child.disposed) continue;
      try { disposeOwner(child); }
      catch (error) { errors.push(error); }
    }
  }

  // Preserve the array identity for callers that retain owner.children.
  children.length = 0;
}

export function disposeOwner(owner: Owner): void {
  if (owner.disposed) return;
  (owner as { disposed: boolean }).disposed = true;
  owner.disposing = true;
  try {
    mountedOwners.delete(owner);
    queuedOwnerMounts.delete(owner);

    const errors: unknown[] = [];
    disposeOwnerChildren(owner, errors);

    if (isComputationNode(owner)) {
      const disposeGraph = owner.disposeGraph;
      owner.disposeGraph = undefined;
      if (disposeGraph) {
        try { disposeGraph(owner); }
        catch (error) { errors.push(error); }
      }
    }

    runOwnerDisposeCallback(owner, errors);

    // Run only the entries captured at the beginning of this teardown.
    runOwnerCleanups(owner, errors);

    if (owner.mounts ?? owner.mount) {
      const mounts = owner.mounts ?? owner.mount!;
      mounts.length = 0;
      owner.mounts = undefined;
      owner.mount = undefined;
    }
    owner.mountsRun = false;
    owner.context = undefined;
    errorBoundaries.delete(owner);
    asyncBoundaries.delete(owner);
    throwDisposalErrors(errors, "[Vynn] Multiple Owner cleanups failed.");
  } finally {
    owner.disposing = false;
    const parent = owner.parent;
    const children = parent?.children;
    if (children) {
      const index = children.indexOf(owner);
      if (index >= 0) children.splice(index, 1);
    }
    owner.parent = null;
  }
}

export function disposeOwners(
  owners: readonly Owner[],
  aggregateMessage = "[Vynn] Multiple owner cleanups failed."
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
      disposeOwner(owner);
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

  if (errors?.length === 1) throw errors[0];
  if (errors && errors.length > 1) throw new AggregateError(errors, aggregateMessage);
}

export function getOwnerChildren(owner: Owner): Array<Owner | Computation> {
  return owner.children ??= [];
}

export function getOwnerCleanups(owner: Owner): OwnerCleanup[] {
  if (owner.cleanups) return owner.cleanups;

  // Preserve the public mutable-array API by materializing inline entries only
  // when a caller explicitly requests the cleanup collection.
  const cleanups: OwnerCleanup[] = [];
  if (owner.cleanup1 !== undefined) cleanups.push(owner.cleanup1);
  if (owner.cleanup2 !== undefined) cleanups.push(owner.cleanup2);
  owner.cleanup1 = undefined;
  owner.cleanup2 = undefined;
  return owner.cleanups = cleanups;
}

export function getOwnerMounts(owner: Owner): Array<() => void | (() => void)> {
  const mounts = owner.mounts ?? owner.mount ?? [];
  owner.mounts = mounts;
  owner.mount = mounts;
  return mounts;
}
export function runOwnerMounts(owner: Owner): void {
  if (owner.disposed || owner.mountsRun) return;
  owner.mountsRun = true;
  mountedOwners.add(owner);

  const mounts = getOwnerMounts(owner);
  if (!mounts.length) return;
  for (const mount of mounts) {
    const cleanup = runWithOwner(owner, mount);
    if (typeof cleanup === "function") addOwnerCleanup(owner, cleanup);
  }
}

/** Runs mount hooks for an Owner and its committed descendants, parent first. */
export function runOwnerTreeMounts(owner: Owner): void {
  if (owner.disposed) return;
  runOwnerMounts(owner);
  const children = owner.children;
  if (!children) return;
  for (const child of [...children]) runOwnerTreeMounts(child);
}
export function onMount(callback: () => void | (() => void)): void {
  const owner = resolveActiveOwner() ?? getOwnerCreationScope();
  if (!owner) throw new Error("onMount must be called within an active owner");
  if (owner.disposed) throw new Error("[Vynn] Cannot register onMount on a disposed Owner.");
  getOwnerMounts(owner).push(callback);
}
export function onDestroy(callback: () => void): void {
  const owner = resolveActiveOwner() ?? getOwnerCreationScope();
  if (!owner) throw new Error("onDestroy must be called within an active owner");
  if (owner.disposed) throw new Error("[Vynn] Cannot register onDestroy on a disposed Owner.");
  addOwnerCleanup(owner, callback);
}

export function setOwnerDisposeCallback(
  value: Owner,
  callback: ((value: any) => void) | undefined,
  before = true
): void {
  const invoke = (): void => {
    if (!callback) return;
    if (before) callback(value);
    else runWithOwner(null, () => callback(value));
  };

  if (!isComputationNode(value)) {
    if (callback) addOwnerCleanup(value, invoke);
    return;
  }
  value.onDispose = callback ? invoke : undefined;
}

function encodeOwnerIdentityIndex(index: number): string {
  const value = index.toString(36);
  const width = value.length - 1;
  return (width > 0 ? String.fromCharCode(64 + width) : "") + value;
}
function readTrailingOwnerIDZeroRun(parentID: string): number | undefined {
  const length = parentID.length;
  for (let width = 0; width <= 26; width++) {
    const digitStart = length - (width + 1);
    const markerIndex = digitStart - 1;
    if (markerIndex <= 0) return undefined;
    if (width === 0) {
      if (parentID.charCodeAt(markerIndex) !== 126) continue;
    } else if (
      parentID.charCodeAt(markerIndex) !== 64 + width ||
      parentID.charCodeAt(markerIndex - 1) !== 126
    ) continue;
    for (let index = digitStart; index < length; index++) {
      const code = parentID.charCodeAt(index);
      if (!((code >= 48 && code <= 57) || (code >= 97 && code <= 122))) return undefined;
    }
    const count = Number.parseInt(parentID.slice(digitStart), 36);
    return Number.isSafeInteger(count) && count >= 3 ? count : undefined;
  }
  return undefined;
}
export function appendOwnerIdentityID(identityID: string, index: number): string {
  if (index !== 0) return identityID + encodeOwnerIdentityIndex(index);
  const zeroRun = readTrailingOwnerIDZeroRun(identityID);
  if (zeroRun !== undefined) {
    const previousCount = encodeOwnerIdentityIndex(zeroRun);
    return identityID.slice(0, -(previousCount.length + 1)) + "~" + encodeOwnerIdentityIndex(zeroRun + 1);
  }
  let trailingZeros = 0;
  for (let cursor = identityID.length - 1; cursor >= 0 && identityID.charCodeAt(cursor) === 46; cursor--) trailingZeros++;
  if (trailingZeros >= 2) {
    return identityID.slice(0, -trailingZeros) + "~" + encodeOwnerIdentityIndex(trailingZeros + 1);
  }
  return identityID + ".";
}
export function allocateOwnerIdentityID(owner: Owner | null = resolveActiveOwner()): string | undefined {
  const identityOwner = getIdentityOwner(owner);
  if (!identityOwner) return undefined;
  const index = identityOwner.nextChildID ?? 0;
  identityOwner.nextChildID = index + 1;
  identityOwner.nextNodeID = identityOwner.nextChildID;
  for (const tracker of getOwnerIDTrackers(owner) ?? []) {
    tracker.set(identityOwner.identityID, Math.max(tracker.get(identityOwner.identityID) ?? 0, identityOwner.nextChildID));
  }
  return appendOwnerIdentityID(identityOwner.identityID, index);
}

export function getOwnerIdentityID(owner: Owner | null = activeOwner): string | undefined {
  return getIdentityOwner(owner)?.identityID;
}

export function getOwnerIdentityOwner(owner: Owner | null = activeOwner): Owner | null {
  return getIdentityOwner(owner);
}

export type OwnerIDTracker = Map<string, number>;
const ownerIDTrackers = new WeakMap<Owner, OwnerIDTracker[]>();
const ownerIDReservations = new WeakMap<Owner, Map<string, number>>();

function getOwnerIDTrackers(owner: Owner | null): OwnerIDTracker[] | undefined {
  let current = owner;
  while (current) {
    const trackers = ownerIDTrackers.get(current);
    if (trackers) return trackers;
    current = current.parent;
  }
  return undefined;
}

export function enterOwnerIDTracker(tracker: OwnerIDTracker): void {
  if (!activeOwner) return;
  ownerIDTrackers.set(activeOwner, [...(getOwnerIDTrackers(activeOwner) ?? []), tracker]);
}

export function reserveOwnerIDReservations(reservations?: Record<string, number>): void {
  if (!reservations || !activeOwner) return;
  let registry = ownerIDReservations.get(activeOwner);
  if (!registry) ownerIDReservations.set(activeOwner, registry = new Map());
  const identityOwner = getIdentityOwner(activeOwner);
  for (const [id, next] of Object.entries(reservations)) {
    if (!Number.isSafeInteger(next) || next < 0) continue;
    registry.set(id, Math.max(registry.get(id) ?? 0, next));
    if (identityOwner?.identityID === id && next > (identityOwner.nextChildID ?? 0)) {
      identityOwner.nextChildID = next;
    }
  }
}

export function getOwnerContextMap(owner: Owner): Map<string | symbol, unknown> {
  return owner.context ??= new Map();
}

function getActiveContextOwner(): Owner | null | undefined {
  // Explicit runWithOwner(non-null) scopes take precedence over an enclosing
  // computed scope. A null override still permits the computed getter's
  // transparent parent scope, but masks async-local fallback outside it.
  if (hasActiveOwnerOverride && activeOwner) return activeOwner;
  const scopedOwner = getOwnerContextScope();
  if (scopedOwner !== undefined) return scopedOwner;
  return hasActiveOwnerOverride ? activeOwner : resolveActiveOwner();
}

export function getOwnerContext<T>(key: string | symbol): T | undefined {
  let owner = getActiveContextOwner();
  while (owner) {
    if (owner.context?.has(key)) return owner.context.get(key) as T;
    owner = owner.parent;
  }
  return undefined;
}
export function getNearestOwnerContext<T>(
  keys: readonly [string | symbol, string | symbol]
): { key: string | symbol; value: T } | undefined {
  let owner = getActiveContextOwner();
  while (owner) {
    for (const key of keys) {
      if (owner.context?.has(key)) return { key, value: owner.context.get(key) as T };
    }
    owner = owner.parent;
  }
  return undefined;
}
export function setOwnerContext<T>(key: string | symbol, value: T): void {
  const owner = getActiveContextOwner();
  if (!owner) throw new Error("[Vynn] Context values require an active Owner.");
  (owner.context ??= new Map()).set(key, value);
}

export function setRootOwnerContext<T>(key: string | symbol, value: T): void {
  const owner = getActiveContextOwner();
  const root = getRootOwner(owner ?? null);
  if (root) (root.context ??= new Map()).set(key, value);
}

export function modifyOwnerContext<T>(
  key: string | symbol,
  updater: (current: T) => T
): boolean {
  let owner = getActiveContextOwner();
  while (owner) {
    if (owner.context?.has(key)) {
      owner.context.set(key, updater(owner.context.get(key) as T));
      return true;
    }
    owner = owner.parent;
  }
  return false;
}

export function runWithOwnerContext<T>(
  owner: Owner | null,
  callback: () => T
): T {
  return runWithOwnerContextScope(owner, callback);
}

export function configureReactivityRuntime(options: ReactivityRuntimeIntegration): void {
  runtimeIntegration = { ...runtimeIntegration, ...options };
  if (options.getErrorBoundary) runtimeErrorBoundary = options.getErrorBoundary;
}
export function getRuntimeErrorBoundary(): ErrorBoundary | undefined {
  return runtimeErrorBoundary?.() ?? runtimeIntegration?.getErrorBoundary?.();
}

export function getRuntimeAsyncBoundary(): AsyncBoundaryHandler | undefined {
  return runtimeIntegration?.getAsyncBoundary?.() ?? getAsyncBoundary();
}

export function areRuntimeHydrationClaimsDisabled(): boolean {
  return runtimeIntegration?.areHydrationClaimsDisabled?.() ?? false;
}

export function withRuntimeHydrationClaimsDisabled<T>(callback: () => T): T {
  return runtimeIntegration?.withHydrationClaimsDisabled
    ? runtimeIntegration.withHydrationClaimsDisabled(callback)
    : callback();
}

export function beginRuntimeHydrationAttempt(): unknown {
  return runtimeIntegration?.beginHydrationAttempt?.();
}

export function rollbackRuntimeHydrationAttempt(snapshot: unknown): void {
  if (snapshot !== undefined) runtimeIntegration?.rollbackHydrationAttempt?.(snapshot);
}
export function enterAsyncBoundary(handler: AsyncBoundaryHandler | null): void {
  const owner = getActiveContextOwner();
  if (!owner) throw new Error("[Vynn] enterAsyncBoundary() requires an active Owner.");
  asyncBoundaries.set(owner, handler);
}

export function getAsyncBoundary(): AsyncBoundaryHandler | undefined {
  const external = runtimeIntegration?.getAsyncBoundary?.();
  if (external) return external;
  let owner = getActiveContextOwner();
  while (owner) {
    if (asyncBoundaries.has(owner)) return asyncBoundaries.get(owner) ?? undefined;
    owner = owner.parent;
  }
  return undefined;
}
export function node(target?: object, key?: unknown): Source {
  // Observer arrays are allocated by track() on first subscription. Most
  // sources are never observed, and sink computations are never read as sources.
  return {
    ...(target === undefined ? {} : { storeTarget: target, storeKey: key }),
    version: 0
  };
}

function getDependencyCount(computation: Computation): number {
  return computation.dependencyList?.length ?? (
    computation.dependency1 ? 2 : computation.dependency0 ? 1 : 0
  );
}

function getDependency(computation: Computation, index: number): Source | undefined {
  return computation.dependencyList
    ? computation.dependencyList[index]
    : index === 0 ? computation.dependency0 : index === 1 ? computation.dependency1 : undefined;
}

function getDependencySlot(computation: Computation, index: number): number | undefined {
  return computation.dependencySlotList
    ? computation.dependencySlotList[index]
    : index === 0 ? computation.dependencySlot0 : index === 1 ? computation.dependencySlot1 : undefined;
}

function setDependencySlot(computation: Computation, index: number, value: number): void {
  if (computation.dependencySlotList) {
    computation.dependencySlotList[index] = value;
  } else if (index === 0) {
    computation.dependencySlot0 = value;
  } else if (index === 1) {
    computation.dependencySlot1 = value;
  }
}

function addDependency(computation: Computation, source: Source, observerIndex: number): void {
  if (computation.dependencyList) {
    computation.dependencyList.push(source);
    computation.dependencySlotList!.push(observerIndex);
    return;
  }
  if (!computation.dependency0) {
    computation.dependency0 = source;
    computation.dependencySlot0 = observerIndex;
    return;
  }
  if (!computation.dependency1) {
    computation.dependency1 = source;
    computation.dependencySlot1 = observerIndex;
    return;
  }
  computation.dependencyList = [computation.dependency0, computation.dependency1, source];
  computation.dependencySlotList = [computation.dependencySlot0 ?? 0, computation.dependencySlot1 ?? 0, observerIndex];
  computation.dependency0 = undefined;
  computation.dependency1 = undefined;
  computation.dependencySlot0 = undefined;
  computation.dependencySlot1 = undefined;
}

function clearDependencies(computation: Computation): void {
  computation.dependency0 = undefined;
  computation.dependency1 = undefined;
  computation.dependencySlot0 = undefined;
  computation.dependencySlot1 = undefined;
  computation.dependencyList = undefined;
  computation.dependencySlotList = undefined;
}

function hasDependency(computation: Computation, source: Source): boolean {
  for (let index = 0, count = getDependencyCount(computation); index < count; index++) {
    if (getDependency(computation, index) === source) return true;
  }
  return false;
}

function getDependencySnapshot(computation: Computation, slots = false): Source[] | number[] {
  const count = getDependencyCount(computation);
  const result = new Array<Source | number>(count);
  for (let index = 0; index < count; index++) {
    result[index] = slots ? getDependencySlot(computation, index) ?? 0 : getDependency(computation, index)!;
  }
  return result as Source[] | number[];
}

const computationPrototype: ThisType<Computation> & {
  disposeGraph: (owner: Owner) => void;
  dispose: (this: Computation) => void;
  run: (this: Computation) => void;
  owner: Owner | null;
  identity: boolean;
  callback: Computation["callback"];
  dependencies: Source[];
  dependencySlots: number[];
} = {
  disposeGraph: disposeComputationGraphForOwner,
  dispose(this: Computation): void {
    disposeComputation(this);
  },
  run(this: Computation): void {
    runComputation(this);
  },
  identity: false,
  get owner(): Owner | null {
    return this.parent;
  },
  get callback(): Computation["callback"] {
    return this.disposed ? undefined : this.execute as Computation["callback"];
  },
  set callback(callback: Computation["callback"]) {
    this.execute = callback ?? NOOP_EXECUTE;
  },
  get dependencies(): Source[] {
    return getDependencySnapshot(this as Computation) as Source[];
  },
  get dependencySlots(): number[] {
    return getDependencySnapshot(this as Computation, true) as number[];
  },
};

function getSourceObserverCount(source: Source): number {
  return source.observers?.length ?? (
    source.observer2 ? 2 : source.observer ? 1 : 0
  );
}

function getSourceObserver(source: Source, index: number): Computation | undefined {
  if (source.observers) return source.observers[index];
  return index === 0 ? source.observer : index === 1 ? source.observer2 : undefined;
}

function addSourceObserver(source: Source, computation: Computation, dependencyIndex: number): number {
  const observers = source.observers;
  if (observers) {
    const index = observers.length;
    observers.push(computation);
    source.observerSlots!.push(dependencyIndex);
    return index;
  }

  if (!source.observer) {
    source.observer = computation;
    source.observerSlot = dependencyIndex;
    return 0;
  }

  if (!source.observer2) {
    source.observer2 = computation;
    source.observerSlot2 = dependencyIndex;
    return 1;
  }

  source.observers = [source.observer, source.observer2, computation];
  source.observerSlots = [
    source.observerSlot ?? 0,
    source.observerSlot2 ?? 0,
    dependencyIndex,
  ];
  source.observer = undefined;
  source.observerSlot = undefined;
  source.observer2 = undefined;
  source.observerSlot2 = undefined;
  return 2;
}

function removeSourceObserver(source: Source, index: number): void {
  const observers = source.observers;
  const slots = source.observerSlots;
  if (!observers || !slots) {
    if (index === 0) {
      if (source.observer2) {
        const promotedObserver = source.observer2;
        const promotedDependencyIndex = source.observerSlot2 ?? 0;
        // The second inline observer becomes index zero when promoted.
        setDependencySlot(promotedObserver, promotedDependencyIndex, 0);
        source.observer = promotedObserver;
        source.observerSlot = promotedDependencyIndex;
      } else {
        source.observer = undefined;
        source.observerSlot = undefined;
      }
      source.observer2 = undefined;
      source.observerSlot2 = undefined;
    } else if (index === 1) {
      source.observer2 = undefined;
      source.observerSlot2 = undefined;
    }
    return;
  }

  const last = observers.length - 1;
  if (index < 0 || index > last) return;
  if (index !== last) {
    const movedObserver = observers[last];
    const movedDependencyIndex = slots[last];
    if (movedObserver && movedDependencyIndex !== undefined) {
      observers[index] = movedObserver;
      slots[index] = movedDependencyIndex;
      setDependencySlot(movedObserver, movedDependencyIndex, index);
    }
  }
  observers.pop();
  slots.pop();

  if (observers.length === 2) {
    source.observer = observers[0];
    source.observerSlot = slots[0];
    source.observer2 = observers[1];
    source.observerSlot2 = slots[1];
    source.observers = undefined;
    source.observerSlots = undefined;
  } else if (observers.length === 1) {
    source.observer = observers[0];
    source.observerSlot = slots[0];
    source.observer2 = undefined;
    source.observerSlot2 = undefined;
    source.observers = undefined;
    source.observerSlots = undefined;
  } else if (observers.length === 0) {
    source.observer = undefined;
    source.observerSlot = undefined;
    source.observer2 = undefined;
    source.observerSlot2 = undefined;
    source.observers = undefined;
    source.observerSlots = undefined;
  }
}

export function track(source: Source): void {
  const computation = activeComputation;
  if (!tracking || !computation || computation.disposed || source === computation) return;

  if (activeDraftUpdate) {
    let dependencies = activeDraftUpdate.dependencies.get(computation);
    if (!dependencies) activeDraftUpdate.dependencies.set(computation, dependencies = new Set());
    if (dependencies.has(source)) return;
    dependencies.add(source);
    let observers = activeDraftUpdate.observers.get(source);
    if (!observers) activeDraftUpdate.observers.set(source, observers = new Set());
    observers.add(computation);
    return;
  }

  if (hasDependency(computation, source)) return;
  const dependencyIndex = getDependencyCount(computation);
  const observerIndex = addSourceObserver(source, computation, dependencyIndex);
  addDependency(computation, source, observerIndex);
}

function scheduleEffects(): void {
  if (effectFlushScheduled || flushingEffects) return;
  effectFlushScheduled = true;
  Promise.resolve().then(flushEffects);
}

function enqueue(computation: Computation): void {
  if (computation.disposed || computation.queued) return;
  computation.queued = true;
  if (computation.priority === 2) {
    effectQueue.add(computation);
    scheduleEffects();
  } else {
    syncQueues[computation.priority].add(computation);
    // A boundary may invalidate the computation currently running. Defer
    // the flush until it finishes instead of dequeuing a still-running node.
    if (batchDepth === 0 && !computation.running) flushSync();
  }
}

function runBoundaryHandler(callback: () => void): void {
  const previous = notifyingActiveObserver;
  notifyingActiveObserver = true;
  try {
    callback();
  } finally {
    notifyingActiveObserver = previous;
  }
}

function markDirty(computation: Computation): void {
  if (computation.disposed || computation.dirty) return;
  computation.dirty = true;
  enqueue(computation);
  // Derived nodes are value boundaries. Their observers are invalidated only
  // after recomputation publishes a value that is not equal to the old one.
}

export function notify(source: Source): void {
  source.version = (source.version ?? 0) + 1;
  if (getSourceObserverCount(source) === 0 && activeAsyncUpdates.size === 0) return;

  batchDepth++;
  try {
    // A held update owns a speculative dependency graph. Notifications must
    // follow that graph rather than also rerunning the committed computation
    // through dependencies that the speculative run has already replaced.
    const draftObservers = new Set<Computation>();
    for (const update of activeAsyncUpdates) {
      const affected = update.observers.get(source);
      if (!affected) continue;
      // Restarting a draft replaces its dependency edges in this same set.
      // Iterate a snapshot so deleting and re-adding the current observer
      // cannot make the Set iterator visit it forever.
      for (const observer of [...affected]) {
        if (observer.disposed || !update.affected.has(observer)) continue;
        draftObservers.add(observer);
        invalidateDraftComputation(update, observer);
      }
    }

    for (let index = 0; index < getSourceObserverCount(source); index++) {
      const observer = getSourceObserver(source, index);
      if (!observer) continue;

      if (observer.kind !== "effect" && draftObservers.has(observer)) continue;

      const update = computationUpdates.get(observer);
      if (observer.kind !== "effect" && update?.active && update.affected.has(observer)) {
        const draftDependencies = update.dependencies.get(observer);
        // The old committed dependency may no longer exist in the staged
        // graph. Keep it readable, but don't let it start a competing run.
        if (!draftDependencies || !draftDependencies.has(source)) continue;
        if (draftObservers.has(observer)) continue;
        draftObservers.add(observer);
        invalidateDraftComputation(update, observer);
        continue;
      }

      if (
        observer !== activeComputation ||
        (observer.kind === "effect" && observer.priority === 1) ||
        notifyingActiveObserver
      ) {
        markDirty(observer);
      }
    }
  } finally {
    batchDepth--;
    if (batchDepth === 0) flushSync();
  }
}
function withTracking<T>(computation: Computation, callback: () => T): T {
  const previous = activeComputation;
  const previousTracking = tracking;
  activeComputation = computation;
  tracking = true;
  try {
    return callback();
  } finally {
    activeComputation = previous;
    tracking = previousTracking;
  }
}

function detachDependencies(computation: Computation): void {
  // Remove reverse edges in O(1), repairing the moved observer's back pointer.
  for (let index = getDependencyCount(computation) - 1; index >= 0; index--) {
    const dependency = getDependency(computation, index);
    const observerIndex = getDependencySlot(computation, index);
    if (!dependency || observerIndex === undefined) continue;
    if (getSourceObserver(dependency, observerIndex)) {
      removeSourceObserver(dependency, observerIndex);
    }
    if (getSourceObserverCount(dependency) === 0) releaseStoreSource(dependency);
  }
  clearDependencies(computation);
}

function isEqual(computation: Computation, previous: unknown, next: unknown): boolean {
  if (computation.equals === false) return false;
  const equals = computation.equals ?? Object.is;
  return equals(previous, next);
}

function applyResourceValue(
  computation: Computation,
  value: unknown,
  runID: number,
  asyncSettlement = false
): void {
  if (computation.disposed || computation.runID !== runID) return;
  const changed = !computation.hasValue || !isEqual(computation, computation.currentValue, value);
  computation.currentValue = value;
  computation.hasValue = true;
  computation.hydratedValueWhilePending = false;
  if (!asyncSettlement) computation.hydrationProbeComplete = true;
  computation.pending = false;
  if (Object.prototype.hasOwnProperty.call(computation, "pendingPromise")) {
    computation.pendingPromise = undefined;
  }
  computation.controller = undefined;
  computation.hasError = false;
  computation.error = undefined;

  if (computation.asyncResource && typeof window === "undefined") {
    const owners = computation.owner
      ? [computation.owner]
      : [...(computation.resourceReadOwners ?? [])];
    for (const owner of owners) {
      const resourceID = computation.owner
        ? computation.resourceID
        : allocateAsyncResourceIDFor(computation, owner);
      if (resourceID) writeAsyncResourceValue(resourceID, value, owner);
    }
  }

  if (changed) notify(computation);
  notify(pendingStatusSource(computation));

  if (computation.kind === "resource" && computation.writable &&
      (asyncSettlement ? getDependencyCount(computation) === 0 : !computation.asyncResource)) {
    stopResourceInitializer(computation);
  }
}

function applyResourceError(computation: Computation, error: unknown, runID: number): void {
  if (computation.disposed || computation.runID !== runID) return;
  computation.hydratedValueWhilePending = false;
  computation.pending = false;
  computation.pendingPromise = undefined;
  computation.controller = undefined;
  computation.error = error;
  computation.hasError = true;
  notify(computation);
  notify(pendingStatusSource(computation));
  if (computation.kind === "resource" && computation.writable &&
      getDependencyCount(computation) === 0) {
    stopResourceInitializer(computation);
  }
}

function executeWithOwner<T>(computation: Computation, callback: () => T): T {
  if (computation.kind === "effect") {
    // Effects expose their captured parent through getOwner(), while their
    // implicit lifecycle scope remains the Computation. Explicit nested
    // runWithOwner() calls temporarily replace that lifecycle scope.
    return runWithComputationOwnerScope(computation, callback, true);
  }
  if ((computation as Computation & { exposeOwnerDuringRun?: boolean }).exposeOwnerDuringRun) {
    return runWithOwner(computation, callback);
  }
  // Computed/resource execution carries the parent context and resource
  // scope, but does not expose a lifecycle Owner through getOwner(). Keep the
  // existing execution scope so speculative Owner overlays remain authoritative.
  return runWithOwner(null, () =>
    runWithComputedOwnerScopes(computation.parent, computation, callback)
  );
}


interface StateRecord {
  readonly source: Source;
  readonly ref: object;
  value: unknown;
}

interface AsyncUpdate {
  active: boolean;
  readonly rootWrites: Map<StateRecord, unknown>;
  readonly affected: Set<Computation>;
  readonly values: Map<Computation, unknown>;
  readonly errors: Map<Computation, unknown>;
  readonly pending: Map<Computation, Promise<unknown>>;
  readonly controllers: Map<Computation, AbortController>;
  readonly generations: Map<Computation, number>;
  readonly evaluating: Set<Computation>;
  readonly blocked: Set<Computation>;
  readonly firstLoads: Set<Computation>;
  readonly dependencies: Map<Computation, Set<Source>>;
  readonly observers: Map<Source, Set<Computation>>;
  readonly invalidated: Set<Computation>;
  /** Detached ownership scopes created by speculative computation runs. */
  readonly ownerScopes: Map<Computation, Owner>;
  notified: boolean;
}

class DraftDependencyPending extends Error {
  constructor(readonly computation: Computation) {
    super("[Vynn] A speculative computation depends on an unsettled async value.");
    this.name = "DraftDependencyPending";
  }
}

class DraftFirstLoadPending extends Error {
  constructor(readonly computation: Computation) {
    super("[Vynn] A first async load does not hold an already committed update.");
    this.name = "DraftFirstLoadPending";
  }
}

const stateRecords = new WeakMap<object, StateRecord>();
const stateUpdates = new WeakMap<StateRecord, AsyncUpdate>();
const computationUpdates = new WeakMap<Computation, AsyncUpdate>();
// Async stores expose a Proxy facade over a resource-backed State. Keep the
// resource identity available to APIs such as isPending() without changing
// the store's public object shape or proxy traps.
const storeResourceRefs = new WeakMap<object, ReactiveRef<unknown>>();
const pendingStatusSources = new WeakMap<object, Source>();
const latestValueSources = new WeakMap<object, Source>();
const activeAsyncUpdates = new Set<AsyncUpdate>();
const batchedStateWrites = new Map<StateRecord, unknown>();
let activeDraftUpdate: AsyncUpdate | null = null;

function auxiliarySource(map: WeakMap<object, Source>, value: object): Source {
  let source = map.get(value);
  if (!source) map.set(value, source = node());
  return source;
}

function pendingStatusSource(value: object): Source {
  return auxiliarySource(pendingStatusSources, value);
}

function latestValueSource(value: object): Source {
  return auxiliarySource(latestValueSources, value);
}

function updateForRef(value: object): AsyncUpdate | undefined {
  const state = stateRecords.get(value);
  const update = state ? stateUpdates.get(state) : computationUpdates.get(value as Computation);
  return update?.active ? update : undefined;
}

function notifyUpdateStatus(refs: Iterable<object>, latest = true): void {
  for (const ref of refs) {
    // A speculative update normally preserves committed values, so ordinary
    // consumers should not re-render until commit. Consumers inside an async
    // boundary are different: they must retry the read so the resource can
    // suspend and the boundary can reveal its fallback.
    const computation = ref as Partial<Computation>;
    if (getSourceObserverCount(computation as Source) > 0) {
      for (const observer of getCurrentObservers(computation as Computation)) {
        if (observer.disposed) continue;
        const boundary = runWithOwner(observer, () => getAsyncBoundary());
        if (boundary) markDirty(observer);
      }
    }

    notify(pendingStatusSource(ref));
    if (latest) notify(latestValueSource(ref));
  }
}

function getUpdateObservers(update: AsyncUpdate, source: Source): Set<Computation> {
  const result = new Set<Computation>();
  for (let index = 0; index < getSourceObserverCount(source); index++) {
    const observer = getSourceObserver(source, index);
    if (!observer || observer.disposed) continue;
    const replacement = update.dependencies.get(observer);
    if (!replacement || replacement.has(source)) result.add(observer);
  }
  for (const observer of update.observers.get(source) ?? []) {
    if (!observer.disposed) result.add(observer);
  }
  return result;
}

function getCurrentObservers(source: Source): Set<Computation> {
  const result = new Set<Computation>();
  for (let index = 0; index < getSourceObserverCount(source); index++) {
    const observer = getSourceObserver(source, index);
    if (!observer || observer.disposed) continue;
    const update = computationUpdates.get(observer);
    if (update?.active && update.affected.has(observer)) {
      const replacement = update.dependencies.get(observer);
      if (replacement && !replacement.has(source)) continue;
    }
    result.add(observer);
  }
  for (const update of activeAsyncUpdates) {
    for (const observer of update.observers.get(source) ?? []) {
      if (!observer.disposed && update.affected.has(observer)) result.add(observer);
    }
  }
  return result;
}

function collectUpdateAffected(update: AsyncUpdate, source: Source, visited: Set<Source>): void {
  if (visited.has(source)) return;
  visited.add(source);
  // New writes are compared against the currently visible graph, including
  // speculative dependency replacements from already-held transactions.
  for (const observer of getCurrentObservers(source)) {
    if (update.affected.has(observer)) continue;
    update.affected.add(observer);
    collectUpdateAffected(update, observer, visited);
  }
}

function updateHasResolvedAsyncWork(update: AsyncUpdate): boolean {
  for (const computation of update.affected) {
    if (computation.kind === "resource" && computation.hasValue && computation.asyncResource) return true;
  }
  return false;
}

function sourceConnectsToUpdate(update: AsyncUpdate, source: Source, visited = new Set<Source>()): boolean {
  if (visited.has(source)) return false;
  visited.add(source);
  for (const observer of getUpdateObservers(update, source)) {
    if (update.affected.has(observer)) return true;
    if (sourceConnectsToUpdate(update, observer, visited)) return true;
  }
  return false;
}

function updatesOverlap(left: AsyncUpdate, right: AsyncUpdate): boolean {
  for (const computation of left.affected) {
    if (right.affected.has(computation)) return true;
  }
  for (const source of left.rootWrites.keys()) {
    if (right.rootWrites.has(source)) return true;
  }
  for (const state of right.rootWrites.keys()) {
    if (sourceConnectsToUpdate(left, state.source)) return true;
  }
  return false;
}

function disposeDraftOwnerScope(update: AsyncUpdate, computation: Computation): void {
  const scope = update.ownerScopes.get(computation);
  if (!scope) return;
  update.ownerScopes.delete(computation);
  disposeOwner(scope);
}

function disposeDraftOwnerScopes(update: AsyncUpdate): void {
  for (const computation of [...update.ownerScopes.keys()]) {
    disposeDraftOwnerScope(update, computation);
  }
}

function commitDraftOwnerScopes(update: AsyncUpdate): void {
  for (const [computation, scope] of update.ownerScopes) {
    update.ownerScopes.delete(computation);
    if (computation.disposed ||
        (!update.values.has(computation) && !update.errors.has(computation))) {
      disposeOwner(scope);
      continue;
    }

    // Replace committed children only when the speculative result is committed.
    const wasMounted = computation.mountsRun;
    disposeOwnerScope(computation);
    (computation.children ??= []).push(scope);
    // Computations may already be mounted when an async refresh commits. Run
    // the winning draft's mount hooks now; discarded drafts never reach here.
    if (wasMounted) runOwnerTreeMounts(scope);
  }
}

function closeAsyncUpdate(update: AsyncUpdate, preserveOwnerScopes = false): void {
  if (!update.active) return;
  update.active = false;
  activeAsyncUpdates.delete(update);
  for (const controller of update.controllers.values()) controller.abort();
  update.controllers.clear();
  for (const state of update.rootWrites.keys()) {
    if (stateUpdates.get(state) === update) stateUpdates.delete(state);
  }
  for (const computation of update.affected) {
    if (computationUpdates.get(computation) === update) computationUpdates.delete(computation);
  }

  // Draft-only dependency edges are not present in Source.observers. Release
  // the store key sources they created when the speculative graph is discarded.
  for (const dependencies of update.dependencies.values()) {
    for (const dependency of dependencies) {
      if (getSourceObserverCount(dependency) === 0) releaseStoreSource(dependency);
    }
  }

  if (!preserveOwnerScopes) disposeDraftOwnerScopes(update);
}

function replaceDependencies(computation: Computation, dependencies: Set<Source>): void {
  detachDependencies(computation);
  for (const dependency of dependencies) {
    if (dependency === computation) continue;
    const dependencyIndex = getDependencyCount(computation);
    const observerIndex = addSourceObserver(dependency, computation, dependencyIndex);
    addDependency(computation, dependency, observerIndex);
  }
}

function createDraftOwnerScope(computation: Computation): Owner {
  // Inherit the computation's context and identity ancestry without publishing
  // speculative ownership through the committed Owner tree.
  return createOwnerNode(computation, { identity: false }, false);
}

function runInDraft<T>(update: AsyncUpdate, computation: Computation, callback: () => T): T {
  const previous = activeDraftUpdate;
  const ownerScope = update.ownerScopes.get(computation);
  if (!ownerScope) throw new Error("[Vynn] Missing speculative Owner scope.");
  activeDraftUpdate = update;
  try {
    // Keep the public lifecycle Owner masked inside computed getters, while
    // context, resource reads and child ownership resolve to the speculative
    // scope that will either be committed or disposed.
    return runWithOwner(null, () =>
      runWithOwnerContextScope(ownerScope, () =>
        runWithResourceReadOwnerScope(ownerScope, () =>
          withTracking(computation, callback)
        )
      )
    );
  } finally {
    activeDraftUpdate = previous;
  }
}

function continueDraftGenerator(
  update: AsyncUpdate,
  computation: Computation,
  generator: Generator<unknown, unknown, unknown>,
  first: IteratorResult<unknown, unknown>,
  generation: number
): Promise<unknown> {
  return (async () => {
    let step = first;
    while (!step.done) {
      const yielded = await step.value;
      if (!update.active || update.generations.get(computation) !== generation) {
        try { generator.return?.(undefined); } catch {}
        return undefined;
      }
      step = runInDraft(update, computation, () => generator.next(yielded));
    }
    return step.value;
  })();
}

function propagateDraftValue(update: AsyncUpdate, source: Source): void {
  for (const observer of getUpdateObservers(update, source)) {
    update.affected.add(observer);
    if (observer.priority === 0) runDraftComputation(update, observer);
  }
}

function runDraftComputation(update: AsyncUpdate, computation: Computation): void {
  if (!update.active || computation.disposed || computation.kind === "effect" ||
      !update.affected.has(computation) || update.evaluating.has(computation) ||
      update.values.has(computation) || update.pending.has(computation) ||
      update.errors.has(computation)) return;

  update.firstLoads.delete(computation);
  disposeDraftOwnerScope(update, computation);
  // Disposing a speculative scope runs user cleanups. A cleanup can synchronously
  // supersede this transaction or dispose the computation itself.
  if (!update.active || computation.disposed) return;
  update.ownerScopes.set(computation, createDraftOwnerScope(computation));
  update.controllers.get(computation)?.abort();
  update.pending.delete(computation);
  update.values.delete(computation);
  update.errors.delete(computation);
  update.blocked.delete(computation);

  const oldDependencies = update.dependencies.get(computation);
  if (oldDependencies) {
    for (const dependency of oldDependencies) update.observers.get(dependency)?.delete(computation);
  }
  const nextDependencies = new Set<Source>();
  update.dependencies.set(computation, nextDependencies);

  const controller = new AbortController();
  update.controllers.set(computation, controller);
  const generation = (update.generations.get(computation) ?? 0) + 1;
  update.generations.set(computation, generation);
  update.evaluating.add(computation);

  try {
    const result = runInDraft(update, computation, () => computation.execute(controller.signal));
    let value: unknown = result;
    if (isGenerator(result)) {
      const first = runInDraft(update, computation, () => result.next());
      value = first.done
        ? first.value
        : continueDraftGenerator(update, computation, result, first, generation);
    }

    if (isPromiseLike(value)) {
      computation.asyncResource = true;
      asyncComputedValues.add(computation);
      const promise = Promise.resolve(value);
      update.pending.set(computation, promise);
      void promise.then(
        resolved => {
          if (!update.active || update.generations.get(computation) !== generation) return;
          update.pending.delete(computation);
          update.values.set(computation, resolved);
          update.errors.delete(computation);
          propagateDraftValue(update, computation);
          finishAsyncUpdateIfReady(update);
        },
        error => {
          if (!update.active || update.generations.get(computation) !== generation) return;
          update.pending.delete(computation);
          if (error instanceof DraftDependencyPending) {
            // An async getter converts a synchronous dependency-pending throw
            // into a rejected Promise. Preserve the dependency edge and park
            // this node until that dependency publishes its staged value.
            update.blocked.add(computation);
            update.errors.delete(computation);
            update.values.delete(computation);
          } else if (error instanceof DraftFirstLoadPending) {
            // First loads do not hold a previously committed transaction.
            update.firstLoads.add(computation);
            update.blocked.delete(computation);
            update.errors.delete(computation);
            update.values.delete(computation);
          } else {
            update.errors.set(computation, error);
            update.values.delete(computation);
          }
          propagateDraftValue(update, computation);
          finishAsyncUpdateIfReady(update);
        }
      );
    } else {
      update.values.set(computation, value);
      propagateDraftValue(update, computation);
    }
  } catch (error) {
    if (error instanceof DraftDependencyPending) {
      update.blocked.add(computation);
    } else if (error instanceof DraftFirstLoadPending) {
      update.firstLoads.add(computation);
    } else {
      update.errors.set(computation, error);
      propagateDraftValue(update, computation);
    }
  } finally {
    update.evaluating.delete(computation);
    if (update.invalidated.delete(computation)) {
      invalidateDraftComputation(update, computation);
    }
  }
}

function invalidateDraftComputation(update: AsyncUpdate, computation: Computation): void {
  if (!update.active || computation.disposed || computation.kind === "effect" ||
      !update.affected.has(computation)) return;

  // A notification can occur synchronously while a speculative getter is
  // executing. Coalesce it and rerun after the current evaluation unwinds.
  if (update.evaluating.has(computation)) {
    update.invalidated.add(computation);
    return;
  }

  update.controllers.get(computation)?.abort();
  update.controllers.delete(computation);
  update.pending.delete(computation);
  update.values.delete(computation);
  update.errors.delete(computation);
  update.blocked.delete(computation);
  update.firstLoads.delete(computation);

  runDraftComputation(update, computation);
  finishAsyncUpdateIfReady(update);
}

function readDraftResource(computation: Computation, update: AsyncUpdate): unknown {
  track(computation);
  if (update.firstLoads.has(computation) ||
      (computation.kind === "resource" && !computation.hasValue)) {
    throw new DraftFirstLoadPending(computation);
  }
  if (update.affected.has(computation) &&
      !update.values.has(computation) &&
      !update.errors.has(computation) &&
      !update.pending.has(computation) &&
      !update.blocked.has(computation)) {
    runDraftComputation(update, computation);
  }
  if (update.errors.has(computation)) throw update.errors.get(computation);
  if (update.pending.has(computation) || update.blocked.has(computation)) {
    throw new DraftDependencyPending(computation);
  }
  if (update.values.has(computation)) return update.values.get(computation);
  if (computation.hasError) throw computation.error;
  return computation.currentValue;
}

function finishAsyncUpdateIfReady(update: AsyncUpdate): void {
  if (!update.active || update.pending.size > 0 || update.blocked.size > 0 ||
      update.evaluating.size > 0) return;

  const changedRefs: object[] = [];
  const pendingStatusRefs: object[] = [];
  const changedSources: Source[] = [];

  for (const [state, value] of update.rootWrites) {
    if (!Object.is(state.value, value)) {
      state.value = value;
      changedRefs.push(state.ref);
      pendingStatusRefs.push(state.ref);
      changedSources.push(state.source);
      state.source.version = (state.source.version ?? 0) + 1;
    }
  }

  for (const [computation, value] of update.values) {
    if (computation.disposed) continue;
    pendingStatusRefs.push(computation);
    const changed = !computation.hasValue || !isEqual(computation, computation.currentValue, value);
    computation.currentValue = value;
    computation.hasValue = true;
    computation.pending = false;
    computation.pendingPromise = undefined;
    computation.hasError = false;
    computation.error = undefined;
    computation.dirty = false;
    // Normal async resolution writes the value into the SSR hydration snapshot.
    // Held updates commit values here instead of through applyResourceValue.
    if (computation.asyncResource && computation.resourceID &&
        typeof window === "undefined" && computation.owner) {
      writeAsyncResourceValue(computation.resourceID, value, computation.owner);
    }
    if (changed) {
      computation.version++;
      changedRefs.push(computation);
      changedSources.push(computation);
    }
  }

  for (const [computation, error] of update.errors) {
    if (computation.disposed) continue;
    pendingStatusRefs.push(computation);
    computation.pending = false;
    computation.pendingPromise = undefined;
    computation.error = error;
    computation.hasError = true;
    computation.dirty = false;
    computation.version++;
    changedRefs.push(computation);
    changedSources.push(computation);
  }

  for (const [computation, dependencies] of update.dependencies) {
    if (!computation.disposed) replaceDependencies(computation, dependencies);
  }

  const effects = [...update.affected].filter(
    computation => computation.kind === "effect" && !computation.disposed
  );
  const firstLoads = [...update.firstLoads].filter(computation => !computation.disposed);
  // Deactivate the update before owner cleanups run; cleanups may write state.
  closeAsyncUpdate(update, true);

  batchDepth++;
  try {
    commitDraftOwnerScopes(update);
    for (const source of changedSources) {
      for (let index = 0; index < getSourceObserverCount(source); index++) {
        const observer = getSourceObserver(source, index);
        if (observer && !update.affected.has(observer)) markDirty(observer);
      }
    }
    for (const firstLoad of firstLoads) {
      // markDirty owns the dirty transition and queue insertion. Setting
      // dirty first makes it return early without ever enqueueing the node.
      markDirty(firstLoad);
    }
    for (const effect of effects) markDirty(effect);
    // Pending status must settle even when a resource resolves to an equal
    // value. Keep latest-value notifications selective so equal results do
    // not wake consumers that only read latest().
    notifyUpdateStatus(pendingStatusRefs, false);
    for (const ref of changedRefs) notify(latestValueSource(ref));
  } finally {
    batchDepth--;
    if (batchDepth === 0) {
      flushBatchedStateWrites();
      flushSync();
    }
  }
}
function createAsyncUpdate(writes: Map<StateRecord, unknown>): AsyncUpdate {
  const update: AsyncUpdate = {
    active: true,
    rootWrites: new Map(writes),
    affected: new Set(),
    values: new Map(),
    errors: new Map(),
    pending: new Map(),
    controllers: new Map(),
    generations: new Map(),
    evaluating: new Set(),
    blocked: new Set(),
    firstLoads: new Set(),
    dependencies: new Map(),
    observers: new Map(),
    invalidated: new Set(),
    ownerScopes: new Map(),
    notified: false
  };
  const visited = new Set<Source>();
  for (const state of writes.keys()) collectUpdateAffected(update, state.source, visited);
  return update;
}

function startAsyncUpdate(update: AsyncUpdate): void {
  activeAsyncUpdates.add(update);
  for (const state of update.rootWrites.keys()) stateUpdates.set(state, update);
  for (const computation of update.affected) computationUpdates.set(computation, update);

  for (const computation of update.affected) {
    if (computation.priority !== 0) continue;
    if (computation.kind === "resource" && !computation.hasValue) {
      update.firstLoads.add(computation);
      continue;
    }
    runDraftComputation(update, computation);
  }

  if (update.pending.size > 0 || update.blocked.size > 0) {
    update.notified = true;
    const refs = [
      ...[...update.rootWrites.keys()].map(state => state.ref),
      ...update.affected
    ];
    notifyUpdateStatus(refs);
  } else {
    finishAsyncUpdateIfReady(update);
  }
}

function applyStateWrites(writes: Map<StateRecord, unknown>): void {
  if (writes.size === 0) return;

  const probe = createAsyncUpdate(writes);
  const merged = new Set<AsyncUpdate>();
  for (const existing of activeAsyncUpdates) {
    if (updatesOverlap(existing, probe)) merged.add(existing);
  }

  const combined = new Map<StateRecord, unknown>();
  for (const existing of merged) {
    for (const [state, value] of existing.rootWrites) combined.set(state, value);
  }
  for (const [state, value] of writes) combined.set(state, value);

  for (const existing of merged) closeAsyncUpdate(existing);
  const update = createAsyncUpdate(combined);

  if (updateHasResolvedAsyncWork(update)) {
    startAsyncUpdate(update);
    return;
  }

  batchDepth++;
  try {
    for (const [state, value] of combined) {
      if (Object.is(state.value, value)) continue;
      state.value = value;
      notify(state.source);
    }
  } finally {
    batchDepth--;
    if (batchDepth === 0) flushSync();
  }
}

function flushBatchedStateWrites(): void {
  if (batchedStateWrites.size === 0) return;
  const writes = new Map(batchedStateWrites);
  batchedStateWrites.clear();
  applyStateWrites(writes);
}

function releaseDisposedComputationFromUpdate(computation: Computation): void {
  const update = computationUpdates.get(computation);
  if (!update?.active) return;
  update.pending.delete(computation);
  update.blocked.delete(computation);
  update.values.delete(computation);
  update.errors.delete(computation);
  update.affected.delete(computation);
  disposeDraftOwnerScope(update, computation);
  update.controllers.get(computation)?.abort();
  update.controllers.delete(computation);
  computationUpdates.delete(computation);
  finishAsyncUpdateIfReady(update);
}

function readLatestValue<T>(value: ReactiveRef<T>): T {
  const state = stateRecords.get(value as object);
  if (activeDraftUpdate && state && activeDraftUpdate.rootWrites.has(state)) {
    return activeDraftUpdate.rootWrites.get(state) as T;
  }
  const update = updateForRef(value as object);
  if (state && update?.active && update.rootWrites.has(state)) {
    return update.rootWrites.get(state) as T;
  }

  const computation = value as unknown as Partial<Computation>;
  if (computation && typeof computation === "object" && computation.kind &&
      (computation.kind === "computed" || computation.kind === "effect" || computation.kind === "resource")) {
    const current = computation as Computation;
    if (activeDraftUpdate?.values.has(current)) {
      return activeDraftUpdate.values.get(current) as T;
    }
    if (update?.active && update.values.has(current)) {
      return update.values.get(current) as T;
    }
    // latest() returns the last committed answer while a newer async answer
    // is pending or has failed. An initial load still follows the not-ready path.
    if (current.hasValue) return current.currentValue as T;
  }
  return value.value;
}

function continueGenerator(
  computation: Computation,
  generator: Generator<unknown, unknown, unknown>,
  first: IteratorResult<unknown, unknown>,
  runID: number
): Promise<unknown> {
  let completed = false;
  let cancelled = false;
  let closing = false;
  let resolveCancellation!: () => void;
  const cancellation = new Promise<void>(resolve => { resolveCancellation = resolve; });

  const invoke = <T>(callback: () => T, shouldTrack = true): T =>
    executeWithOwner(computation, () =>
      withTracking(computation, () => shouldTrack ? callback() : untrack(callback))
    );

  const finishClose = (step: IteratorResult<unknown, unknown>): void => {
    if (step.done) {
      completed = true;
      closing = false;
      if (computation.generator === generator) computation.generator = undefined;
      if (computation.cancelGenerator === cancel) computation.cancelGenerator = undefined;
      return;
    }
    void Promise.resolve(step.value).then(
      value => {
        if (!closing) return;
        try { finishClose(invoke(() => generator.next(value), false)); }
        catch { completed = true; closing = false; }
      },
      cause => {
        if (!closing) return;
        try { finishClose(invoke(() => generator.throw(cause), false)); }
        catch { completed = true; closing = false; }
      }
    );
  };

  const cancel = (): void => {
    if (completed || closing) return;
    cancelled = true;
    closing = true;
    resolveCancellation();
    try {
      finishClose(invoke(() => generator.return!(undefined), false));
    } catch {
      completed = true;
      closing = false;
    }
  };

  computation.generator = generator;
  computation.cancelGenerator = cancel;

  const advance = (step: IteratorResult<unknown, unknown>): Promise<unknown> | unknown => {
    if (step.done) {
      completed = true;
      if (computation.generator === generator) computation.generator = undefined;
      if (computation.cancelGenerator === cancel) computation.cancelGenerator = undefined;
      return step.value;
    }
    if (cancelled || computation.disposed || computation.runID !== runID) {
      cancel();
      return undefined;
    }

    const waiting = Promise.resolve(step.value).then(
      value => ({ kind: "value" as const, value }),
      cause => ({ kind: "error" as const, cause })
    );

    return Promise.race([
      waiting,
      cancellation.then(() => ({ kind: "cancelled" as const }))
    ]).then(result => {
      if (result.kind === "cancelled" || cancelled ||
          computation.disposed || computation.runID !== runID) {
        cancel();
        return undefined;
      }
      try {
        const next = result.kind === "error"
          ? invoke(() => generator.throw(result.cause))
          : invoke(() => generator.next(result.value));
        return advance(next);
      } catch (error) {
        completed = true;
        if (computation.generator === generator) computation.generator = undefined;
        if (computation.cancelGenerator === cancel) computation.cancelGenerator = undefined;
        throw error;
      }
    });
  };

  return Promise.resolve(advance(first));
}

function runComputation(computation: Computation): void {
  if (computation.disposed || computation.running || !computation.dirty) return;
  computation.queued = false;
  computation.dirty = false;
  computation.running = true;
  computation.runID++;
  const runID = computation.runID;

  // Computation nodes are Owners; reruns replace their owned child scope.
  disposeOwnerScope(computation);
  const previousCleanup = computation.cleanup;
  computation.cleanup = undefined;
  if (previousCleanup) runWithOwner(computation, () => untrack(previousCleanup));

  computation.controller?.abort();
  if (computation.cancelGenerator) {
    computation.cancelGenerator();
    computation.cancelGenerator = undefined;
    computation.generator = undefined;
  }
  let controller: AbortController | undefined;
  if (computation.kind !== "effect") {
    controller = computation.initialController ?? new AbortController();
    computation.initialController = undefined;
    computation.controller = controller;
  }
  detachDependencies(computation);
  const hydrationAttempt = computation.kind === "effect" && computation.priority === 1
    ? beginRuntimeHydrationAttempt()
    : undefined;

  try {
    const result = computation.initialResultReady
      ? computation.initialResult
      : executeWithOwner(computation, () =>
          withTracking(computation, () => computation.execute(controller?.signal))
        );
    computation.initialResultReady = false;
    computation.initialResult = undefined;
    let value: unknown = result;
    if (isGenerator(result)) {
      const first = executeWithOwner(computation, () =>
        withTracking(computation, () => result.next())
      );
      value = first.done ? first.value : continueGenerator(computation, result, first, runID);
    }

    if (computation.kind === "effect") {
      if (typeof value === "function") computation.cleanup = value as () => void;
      return;
    }

    if (isPromiseLike(value)) {
      if (computation.kind === "resource") {
        computation.asyncResource = true;
        asyncComputedValues.add(computation);
        const resourceOwner = computation.owner ?? computation.resourceReadOwner ?? getAsyncResourceReadOwner();
        if (resourceOwner && !computation.lazyGetter) {
          const hydrationID = peekAsyncHydrationResourceID(resourceOwner);
          if (!computation.resourceID && computation.owner) {
            computation.resourceID = allocateAsyncResourceID(resourceOwner);
          }
          if (computation.owner && hydrationID && computation.resourceID === hydrationID) {
            const hydrated = readAsyncResourceValue(computation.resourceID, resourceOwner);
            if (hydrated.found) {
              if (computation.generator) {
                computation.currentValue = hydrated.value;
                computation.hasValue = true;
                computation.hydratedValueWhilePending = true;
              } else {
                computation.runID++;
                controller?.abort();
                computation.controller = undefined;
                computation.currentValue = hydrated.value;
                computation.hasValue = true;
                computation.pending = false;
                computation.pendingPromise = undefined;
                computation.hydratedValueWhilePending = false;
                computation.hasError = false;
                computation.error = undefined;
                computation.dirty = false;
                void Promise.resolve(value).catch(noop);
                notify(computation);
                notify(pendingStatusSource(computation));
                return;
              }
            }
          }
        }
      }
      const promise = Promise.resolve(value);
      if (computation.kind === "resource" && !computation.owner) {
        ensureOwnerlessComputedRefresh(computation);
      }
      if (computation.lazyGetter) registerPromiseFromLazy(promise);
      computation.pending = true;
      computation.pendingPromise = promise;
      computation.hasError = false;
      computation.error = undefined;
      notify(computation);
      notify(pendingStatusSource(computation));

      void promise.then(
        resolved => applyResourceValue(computation, resolved, runID, true),
        error => applyResourceError(computation, error, runID)
      );
      return;
    }

    applyResourceValue(computation, value, runID);
  } catch (error) {
    if (
      error instanceof NotReadyError &&
      computation.kind === "effect" &&
      computation.priority === 1
    ) {
      rollbackRuntimeHydrationAttempt(hydrationAttempt);
    }
    if (computation.kind === "effect") {
      reportEffectError(error, computation);
    } else if (error instanceof NotReadyError) {
      computation.pending = true;
      computation.pendingPromise = error.promise;
      computation.error = undefined;
      computation.hasError = false;
      notify(computation);
      notify(pendingStatusSource(computation));

      const hasTrackedPendingSource =
        error instanceof PendingReadError && hasDependency(computation, error.source);
      if (!hasTrackedPendingSource) {
        const pendingPromise = error.promise;
        void pendingPromise.then(
          () => {
            if (computation.disposed || computation.runID !== runID ||
                computation.pendingPromise !== pendingPromise) return;
            computation.pending = false;
            computation.pendingPromise = undefined;
            markDirty(computation);
            if (batchDepth === 0) flushSync();
          },
          cause => applyResourceError(computation, cause, runID)
        );
      }
    } else {
      computation.pending = false;
      computation.pendingPromise = undefined;
      computation.error = error;
      computation.hasError = true;
      notify(computation);
      notify(pendingStatusSource(computation));
      if (computation.kind === "resource" && computation.writable &&
          getDependencyCount(computation) === 0) {
        stopResourceInitializer(computation);
      }
    }
  } finally {
    computation.running = false;
    if (!computation.disposed && isOwnerMounted(computation.parent)) {
      runOwnerTreeMounts(computation);
    }
    // Boundary callbacks can invalidate this computation while it is running.
    // Retry only after its current execution has unwound.
    if (computation.queued && computation.priority !== 2 && batchDepth === 0 && !flushingSync) {
      flushSync();
    }
  }
}

function reportEffectError(error: unknown, computation: Computation): void {
  if (error instanceof NotReadyError) return;
  // The computation itself is an Owner now. Start boundary lookup there so
  // boundaries registered by work created during this computation are visible.
  const boundary = runWithOwner(computation, getRuntimeErrorBoundary);
  if (boundary) {
    runBoundaryHandler(() => boundary(error instanceof Error ? error : new Error(String(error))));
    return;
  }
  throw error;
}
function takeRunnable(
  queue: Set<Computation>,
  deferred: Computation[]
): Computation | undefined {
  while (queue.size > 0) {
    const candidate = queue.values().next().value as Computation | undefined;
    if (!candidate) return undefined;
    queue.delete(candidate);

    if (candidate.disposed) {
      candidate.queued = false;
      continue;
    }
    if (candidate.running) {
      // Temporarily rotate active computations so later runnable work is not
      // blocked behind them. They are restored once this flush has drained.
      deferred.push(candidate);
      continue;
    }

    candidate.queued = false;
    return candidate;
  }
  return undefined;
}

function restoreDeferred(
  deferred: Computation[],
  queueFor: (computation: Computation) => Set<Computation>
): void {
  for (const computation of deferred) {
    if (computation.disposed) {
      computation.queued = false;
      continue;
    }
    if (computation.queued) queueFor(computation).add(computation);
  }
}

function flushSync(): void {
  if (flushingSync || batchDepth > 0) return;
  flushingSync = true;
  const deferred: Computation[] = [];
  try {
    while (true) {
      const next =
        takeRunnable(syncQueues[0], deferred) ??
        takeRunnable(syncQueues[1], deferred);
      if (!next) break;
      if (next.dirty && !next.disposed) runComputation(next);
    }
  } finally {
    restoreDeferred(deferred, computation =>
      computation.priority === 0 ? syncQueues[0] : syncQueues[1]
    );
    flushingSync = false;
  }
}

function flushEffects(): void {
  effectFlushScheduled = false;
  if (flushingEffects) return;
  flushingEffects = true;
  const deferred: Computation[] = [];
  try {
    flushSync();
    while (true) {
      const next = takeRunnable(effectQueue, deferred);
      if (!next) break;
      if (next.dirty && !next.disposed) runComputation(next);
      flushSync();
    }
  } finally {
    restoreDeferred(deferred, () => effectQueue);
    flushingEffects = false;
    if (effectQueue.size > 0) scheduleEffects();
  }
}

export function batch<T>(callback: () => T): T {
  batchDepth++;
  try {
    return callback();
  } finally {
    batchDepth--;
    if (batchDepth === 0) {
      flushBatchedStateWrites();
      flushSync();
    }
  }
}

export function transaction<T>(callback: () => T): T {
  return batch(callback);
}

export function untrack<T>(callback: () => T): T {
  const previous = tracking;
  tracking = false;
  try {
    return callback();
  } finally {
    tracking = previous;
  }
}

function disposeComputationGraphForOwner(owner: Owner): void {
  disposeComputationGraph(owner);
}

function createBaseComputation(
  kind: Computation["kind"],
  execute: (signal?: AbortSignal) => unknown,
  priority: 0 | 1 | 2,
  bindDispose = true
): Computation {
  const owner = getOwnerCreationScope();
  if (owner?.disposed) throw new Error("[Vynn] Cannot create reactive work inside a disposed Owner.");
  // Assign directly onto the computation instance. Object.assign with an
  // object literal creates a second short-lived object for every effect.
  type MutableComputation = {
    -readonly [Key in keyof Computation]: Computation[Key];
  };
  const computation = Object.create(computationPrototype) as MutableComputation;
  computation.version = 0;
  computation.kind = kind;
  computation.parent = owner;
  computation.identityID = getIdentityOwner(owner)?.identityID ?? "0";
  computation.disposed = false;
  computation.mountsRun = false;
  computation.priority = priority;
  computation.execute = execute;
  computation.dirty = true;
  computation.running = false;
  computation.queued = false;
  computation.runID = 0;
  // Public computations retain a bound cleanup callback for compatibility.
  // Internal render effects use the prototype method and are disposed through
  // their owning scope, avoiding one closure per dynamic DOM binding.
  if (bindDispose) {
    computation.dispose = () => disposeComputation(computation);
  }
  if (owner) (owner.children ??= []).push(computation);
  return computation;
}

export function createComputation(
  execute: (signal?: AbortSignal) => unknown,
  priority: 0 | 1 | 2 = 0
): Computation {
  const computation = createBaseComputation("computed", execute, priority);
  (computation as Computation & { exposeOwnerDuringRun?: boolean }).exposeOwnerDuringRun = true;
  return computation;
}

export function createComputedComputation(
  execute: (signal?: AbortSignal) => unknown,
  priority: 0 | 1 | 2 = 0
): Computation {
  return createBaseComputation("computed", execute, priority);
}

export function executeInitialComputation<T>(
  computation: Computation,
  execute?: (computation: Computation) => T
): T | undefined {
  if (execute) return execute(computation);
  runComputation(computation);
  return undefined;
}

export function getActiveComputedOwnerScope(): Owner | null | undefined {
  const computation = activeComputation;
  if (!computation || computation.priority !== 0 || computation.disposed || !computation.running) {
    return undefined;
  }
  return computation.parent ?? (computation as Computation & { computedOwner?: Owner | null }).computedOwner ?? null;
}

setActiveComputedOwnerResolver(getActiveComputedOwnerScope);

export function assertNotInComputedGetter(name: string): void {
  if (
    activeComputation?.kind === "computed" ||
    (activeComputation?.kind === "resource" && !activeComputation.writable)
  ) {
    throw new Error(
      `[vynn]: ${name}() cannot be created inside a $computed getter. Create it outside the getter and read its value instead.`
    );
  }
}

export function createStateValue<T>(initial: T): State<T> {
  const source: Source = node();
  let state!: WritableReactiveRef<T>;
  const record: StateRecord = { source, ref: null as unknown as object, value: initial };
  state = {
    get value(): T {
      track(source);
      if (activeDraftUpdate?.rootWrites.has(record)) {
        return activeDraftUpdate.rootWrites.get(record) as T;
      }
      if (batchDepth > 0 && batchedStateWrites.has(record)) {
        return batchedStateWrites.get(record) as T;
      }
      return record.value as T;
    },
    set value(next: T) {
      const currentUpdate = stateUpdates.get(record);
      const current = currentUpdate?.active && currentUpdate.rootWrites.has(record)
        ? currentUpdate.rootWrites.get(record)
        : batchDepth > 0 && batchedStateWrites.has(record)
          ? batchedStateWrites.get(record)
          : record.value;
      if (Object.is(current, next)) return;
      if (activeDraftUpdate) {
        activeDraftUpdate.rootWrites.set(record, next);
        return;
      }
      if (batchDepth > 0) {
        batchedStateWrites.set(record, next);
        return;
      }
      applyStateWrites(new Map([[record, next]]));
    }
  } as WritableReactiveRef<T>;
  (record as { ref: object }).ref = state;
  stateRecords.set(state as object, record);
  markRef(state, true);
  return state;
}

export function markRef<T extends object, Value = unknown>(value: T, writable = false): T & { readonly [REF]: Value } {
  Object.defineProperty(value, REF, { value: true });
  if (writable) Object.defineProperty(value, WRITABLE_REF, { value: true });
  return value as T & { readonly [REF]: Value };
}

export function isRef(value: unknown): value is ReactiveRef<unknown> {
  return value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    REF in value;
}

export function isWritableRef(value: unknown): value is WritableReactiveRef<unknown> {
  return value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    WRITABLE_REF in value;
}
const asyncComputedValues = new WeakSet<object>();

interface ResourceRuntime {
  values: Record<string, unknown>;
  hydrationValues: Record<string, unknown>;
  resourceIDs: WeakMap<object, string>;
  /** Resources whose pending status selected an SSR branch. */
  pendingStatusIDs: Set<string>;
  /** SSR pending branches that must be preserved during initial hydration. */
  hydrationPendingStatusIDs: Set<string>;
  scheduledHydrationPendingStatusIDs: Set<string>;
}

const resourceRuntimes = new WeakMap<Owner, ResourceRuntime>();
let asyncValueDeserializer: ((value: unknown) => unknown) | undefined;
let asyncHydrationProbe: ((callback: () => unknown) => unknown) | undefined;

const NativePromise = Promise;
const noop = (): void => {};
const NEVER_PROMISE: Promise<never> = {
  then: () => NEVER_PROMISE,
  catch: () => NEVER_PROMISE,
  finally: () => NEVER_PROMISE,
  [Symbol.toStringTag]: "Promise"
} as unknown as Promise<never>;

type FakePromiseExecutor = (
  resolve: (value?: unknown) => void,
  reject: (reason?: unknown) => void
) => void;

const FakePromise = Object.assign(
  function FakePromise(executor?: FakePromiseExecutor): Promise<never> {
    if (executor) {
      try {
        executor(noop, noop);
      } catch {
        // Hydration probes collect synchronous reads only.
      }
    }
    return NEVER_PROMISE;
  },
  {
    resolve: (..._values: unknown[]) => NEVER_PROMISE,
    reject: (..._values: unknown[]) => NEVER_PROMISE,
    all: (..._values: unknown[]) => NEVER_PROMISE,
    allSettled: (..._values: unknown[]) => NEVER_PROMISE,
    race: (..._values: unknown[]) => NEVER_PROMISE,
    any: (..._values: unknown[]) => NEVER_PROMISE,
    withResolvers: () => ({ promise: NEVER_PROMISE, resolve: noop, reject: noop })
  }
) as unknown as PromiseConstructor;

function restoreGlobal(key: "Promise" | "fetch", descriptor: PropertyDescriptor | undefined): void {
  if (descriptor) Object.defineProperty(globalThis, key, descriptor);
  else Reflect.deleteProperty(globalThis, key);
}

const promisesFromLazy = new WeakSet<Promise<unknown>>();
const asyncGettersFromLazy = new WeakSet<object>();

function ensureResourceRuntime(owner: Owner | null = activeOwner): ResourceRuntime | undefined {
  const root = getRootOwner(owner);
  if (!root) return undefined;
  let runtime = resourceRuntimes.get(root);
  if (!runtime) {
    runtime = {
      values: Object.create(null),
      hydrationValues: Object.create(null),
      resourceIDs: new WeakMap(),
      pendingStatusIDs: new Set(),
      hydrationPendingStatusIDs: new Set(),
      scheduledHydrationPendingStatusIDs: new Set()
    };
    resourceRuntimes.set(root, runtime);
  }
  return runtime;
}

export function allocateAsyncResourceID(owner: Owner | null = activeOwner): string | undefined {
  return allocateOwnerIdentityID(owner);
}

export function allocateAsyncResourceIDFor(
  resource: object,
  owner: Owner | null = activeOwner
): string | undefined {
  const runtime = ensureResourceRuntime(owner);
  if (!runtime || !owner) return undefined;
  const existing = runtime.resourceIDs.get(resource);
  if (existing) return existing;
  const id = allocateAsyncResourceID(owner);
  if (id) runtime.resourceIDs.set(resource, id);
  return id;
}

export function peekAsyncResourceID(owner: Owner | null = activeOwner): string | undefined {
  const identityOwner = getIdentityOwner(owner);
  return identityOwner
    ? appendOwnerIdentityID(identityOwner.identityID, identityOwner.nextChildID ?? 0)
    : undefined;
}

export function peekAsyncHydrationResourceID(owner: Owner | null = activeOwner): string | undefined {
  if (!owner || typeof window === "undefined") return undefined;
  const resourceID = peekAsyncResourceID(owner);
  return hasAsyncResourceValue(resourceID, owner) ? resourceID : undefined;
}

export function getAsyncResourceReadOwner(): Owner | null {
  const scopedOwner = getResourceReadOwnerScope();
  return scopedOwner === undefined ? resolveActiveOwner() : scopedOwner;
}

export function withAsyncResourceReadOwner<T>(owner: Owner | null, callback: () => T): T {
  const inherited = getResourceReadOwnerScope();
  const readOwner = owner ?? (inherited === undefined ? resolveActiveOwner() : inherited);
  if (inherited === readOwner || (inherited === undefined && readOwner === null)) {
    return callback();
  }
  return runWithResourceReadOwnerScope(readOwner, callback);
}

export function withAsyncResourceScope<T>(_resourceID: string | undefined, callback: () => T): T {
  return callback();
}

export function createAsyncResourceScopeRunner(
  _resourceID: string | undefined,
  owner: Owner | null = activeOwner
): <T>(callback: () => T) => T {
  return callback => runWithOwner(owner, callback);
}

export function setAsyncValueDeserializer(deserializer: (value: unknown) => unknown): void {
  asyncValueDeserializer = deserializer;
}

export function withAsyncHydrationProbe<T>(callback: () => T): T {
  return asyncHydrationProbe ? asyncHydrationProbe(callback) as T : callback();
}
export function setAsyncHydrationProbe(probe: <T>(callback: () => T) => T): void {
  asyncHydrationProbe = probe as (callback: () => unknown) => unknown;
}
export function withFakeAsyncApis<T>(callback: () => T): T {
  const promiseDescriptor = Object.getOwnPropertyDescriptor(globalThis, "Promise");
  const fetchDescriptor = Object.getOwnPropertyDescriptor(globalThis, "fetch");
  const originalFetch = globalThis.fetch;

  try {
    Object.defineProperty(globalThis, "Promise", {
      configurable: true,
      enumerable: promiseDescriptor?.enumerable ?? false,
      writable: true,
      value: FakePromise
    });

    if (typeof originalFetch === "function") {
      Object.defineProperty(globalThis, "fetch", {
        configurable: true,
        enumerable: fetchDescriptor?.enumerable ?? false,
        writable: true,
        value: () => NEVER_PROMISE as Promise<Response>
      });
    }

    const result = callback();
    if (isPromiseLike(result)) {
      void NativePromise.resolve(result as PromiseLike<unknown>).catch(noop);
    }
    return result;
  } finally {
    restoreGlobal("fetch", fetchDescriptor);
    restoreGlobal("Promise", promiseDescriptor);
  }
}
export function registerPromiseFromLazy(promise: Promise<unknown>): void { promisesFromLazy.add(promise); }
export function isPromiseFromLazy(promise: Promise<unknown>): boolean { return promisesFromLazy.has(promise); }
export function regsterAsyncGetterFromLazy(getter: object): void { asyncGettersFromLazy.add(getter); }
export const registerAsyncGetterFromLazy = regsterAsyncGetterFromLazy;
export function isAsyncGetterFromLazy(getter: object): boolean { return asyncGettersFromLazy.has(getter);}

export function initializeAsyncRuntime(): void {
  const runtime = ensureResourceRuntime(activeOwner);
  if (!runtime) return;
  const host = globalThis as typeof globalThis & { window?: Record<string, unknown> };
  const payload = host.window?.[ASYNC_DATA_SSR_KEY];
  const hydrationValues = payload && typeof payload === "object"
    ? { ...(payload as Record<string, unknown>) }
    : Object.create(null);
  const pendingStatusIDs = hydrationValues[ASYNC_PENDING_STATUS_KEY];
  delete hydrationValues[ASYNC_PENDING_STATUS_KEY];

  runtime.hydrationValues = hydrationValues;
  runtime.hydrationPendingStatusIDs = new Set(
    Array.isArray(pendingStatusIDs)
      ? pendingStatusIDs.filter((id): id is string => typeof id === "string")
      : []
  );
  runtime.pendingStatusIDs = new Set();
  runtime.scheduledHydrationPendingStatusIDs = new Set();
  runtime.values = Object.create(null);
}

export function initializeAsyncHydrationRuntime(
  deserialize: (value: unknown) => unknown
): void {
  if (!activeOwner) return;
  setAsyncValueDeserializer(deserialize);
  initializeAsyncRuntime();
  setAsyncHydrationProbe(withFakeAsyncApis);
}

export function hasAsyncResourceValue(
  resourceID: string | undefined,
  owner: Owner | null = activeOwner
): boolean {
  if (!resourceID || typeof window === "undefined") return false;
  const runtime = ensureResourceRuntime(owner);
  return !!runtime && Object.prototype.hasOwnProperty.call(runtime.hydrationValues, resourceID);
}

export function readAsyncResourceValue<T = unknown>(
  resourceID: string | undefined,
  owner: Owner | null = activeOwner
): { found: boolean; value: T | undefined } {
  if (!resourceID || typeof window === "undefined") return { found: false, value: undefined };
  const runtime = ensureResourceRuntime(owner);
  if (!runtime || !Object.prototype.hasOwnProperty.call(runtime.hydrationValues, resourceID)) {
    return { found: false, value: undefined };
  }
  const encoded = runtime.hydrationValues[resourceID];
  delete runtime.hydrationValues[resourceID];
  return {
    found: true,
    value: (asyncValueDeserializer ? asyncValueDeserializer(encoded) : encoded) as T
  };
}

export function writeAsyncResourceValue(
  resourceID: string | undefined,
  value: unknown,
  owner: Owner | null = activeOwner
): void {
  if (!resourceID || !owner) return;
  const runtime = ensureResourceRuntime(owner);
  if (runtime) runtime.values[resourceID] = value;
}

export function getAsyncResourceValues(owner: Owner | null = activeOwner): Record<string, unknown> | undefined {
  return ensureResourceRuntime(owner)?.values;
}

export function getAsyncResourcePendingStatusIDs(owner: Owner | null = activeOwner): string[] {
  return [...(ensureResourceRuntime(owner)?.pendingStatusIDs ?? [])];
}

function createResource<T>(
  getter: (signal: AbortSignal) => T | PromiseLike<T> | Generator<unknown, T, unknown>,
  writable: boolean,
  equals: ComputedOptions<T>["equals"] = undefined
): State<T> | Computed<T> {
  const computation = createBaseComputation("resource", signal => getter(signal as AbortSignal), 0);
  computation.writable = writable;
  computation.equals = equals as Computation["equals"];
  computation.hasValue = false;
  computation.pending = false;
  computation.hasError = false;
  computation.lazyGetter = isAsyncGetterFromLazy(getter);
  // Async-only identity and refresh fields are materialized only after the
  // getter actually produces asynchronous work.
  const valueDescriptor: PropertyDescriptor = {
    enumerable: true,
    configurable: true,
    get(): T {
      if (computation.disposed) {
        if (!computation.hasValue) {
          if (computation.writable && computation.pendingPromise) {
            throw new PendingReadError(computation.pendingPromise, computation);
          }
          throw new Error("[Vynn] Cannot read a computed value after its owner was disposed before initialization.");
        }
        return computation.currentValue as T;
      }
      if (computation.running && activeComputation === computation) {
        throw new Error("Circular computed dependency detected.");
      }
      if (activeDraftUpdate) {
        return readDraftResource(computation, activeDraftUpdate) as T;
      }
      const currentReadOwner = getAsyncResourceReadOwner();
      if (!computation.owner && currentReadOwner) {
        computation.resourceReadOwner = currentReadOwner;
        (computation.resourceReadOwners ??= new Set()).add(currentReadOwner);
      }

      track(computation);
      if (computation.dirty) runComputation(computation);

      // A module-level resource is shared independently of any render Owner.
      // Resolve its hydration identity per root rather than caching one root's
      // ID on the shared computation.
      const resourceReadOwner = !computation.owner && computation.asyncResource
        ? currentReadOwner ?? computation.resourceReadOwner ?? null
        : null;
      if (resourceReadOwner && !computation.lazyGetter) {
        const resourceID = allocateAsyncResourceIDFor(computation, resourceReadOwner);
        if (resourceID && typeof window !== "undefined" &&
            hasAsyncResourceValue(resourceID, resourceReadOwner)) {
          const hydrated = readAsyncResourceValue<T>(resourceID, resourceReadOwner);
          if (hydrated.found) {
            const changed = !computation.hasValue ||
              !isEqual(computation, computation.currentValue, hydrated.value);
            if (computation.generator) {
              computation.hydratedValueWhilePending = true;
            } else {
              computation.runID++;
              computation.controller?.abort();
              computation.controller = undefined;
              computation.pending = false;
              computation.pendingPromise = undefined;
              computation.hydratedValueWhilePending = false;
              computation.dirty = false;
            }
            computation.currentValue = hydrated.value;
            computation.hasValue = true;
            computation.hasError = false;
            computation.error = undefined;
            if (changed) notify(computation);
            notify(pendingStatusSource(computation));
          }
        } else if (resourceID && typeof window === "undefined" &&
                   computation.hasValue && !computation.pending) {
          writeAsyncResourceValue(resourceID, computation.currentValue, resourceReadOwner);
        }
      }

      const pendingUpdate = updateForRef(computation);
      const updatePendingPromise = pendingUpdate?.pending.get(computation) ??
        (pendingUpdate?.blocked.has(computation)
          ? pendingUpdate.pending.values().next().value
          : undefined);
      // Async boundaries suspend reactive reads, not imperative reads from
      // event handlers. Outside a running computation, a writable resource
      // can expose its last committed value while a refresh is pending.
      const shouldSuspend = activeComputation !== null && getAsyncBoundary() !== undefined;
      if (
        updatePendingPromise &&
        shouldSuspend &&
        !computation.hydratedValueWhilePending
      ) {
        throw new PendingReadError(updatePendingPromise, computation);
      }

      if (computation.pending && computation.pendingPromise &&
          (!computation.hasValue || shouldSuspend) &&
          !computation.hydratedValueWhilePending) {
        throw new PendingReadError(
          computation.pendingPromise,
          computation,
          !(computation.lazyGetter && import.meta.env.SSR)
        );
      }
      if (computation.hasError) throw computation.error;
      return computation.currentValue as T;
    }
  };

  if (writable) {
    valueDescriptor.set = (next: T): void => {
      computation.runID++;
      computation.controller?.abort();
      computation.controller = undefined;
      computation.cancelGenerator?.();
      computation.cancelGenerator = undefined;
      computation.generator = undefined;
      computation.pending = false;
      computation.pendingPromise = undefined;
      computation.hydratedValueWhilePending = false;
      computation.hasError = false;
      computation.error = undefined;
      const changed = !computation.hasValue || !isEqual(computation, computation.currentValue, next);
      computation.currentValue = next;
      computation.hasValue = true;
      computation.dirty = false;
      if (changed) notify(computation);
      notify(pendingStatusSource(computation));
      if (computation.asyncResource && getDependencyCount(computation) === 0) {
        stopResourceInitializer(computation);
      }
    };
  }
  Object.defineProperty(computation, "value", valueDescriptor);
  markRef(computation, writable);

  runComputation(computation);
  if (computation.kind === "resource" && isAsyncResource(computation)) {
    asyncComputedValues.add(computation);
  }
  return computation as unknown as State<T> | Computed<T>;
}
function isAsyncResource(computation: Computation): boolean {
  return computation.pending === true || computation.pendingPromise !== undefined;
}

export function $state<T>(initializer: (signal: AbortSignal) => T | PromiseLike<T> | Generator<unknown, T, unknown>): State<T>;
export function $state<T>(initializer: () => T | PromiseLike<T>): State<T>;
export function $state<T>(initial?: T): State<T>;
export function $state<T>(input?: T | ((signal: AbortSignal) => T | PromiseLike<T> | Generator<unknown, T, unknown>)): State<T> {
  assertNotInComputedGetter("$state");
  if (typeof input === "function") {
    return createResource(input as (signal: AbortSignal) => T | PromiseLike<T>, true) as State<T>;
  }
  return createStateValue(input as T);
}

export interface ComputedOptions<T> {
  equals?: false | ((previous: T, next: T) => boolean);
}

export function $computed<T>(
  getter: (signal: AbortSignal) => T | PromiseLike<T> | Generator<unknown, T, unknown>,
  options?: ComputedOptions<T>
): Computed<T> {
  assertNotInComputedGetter("$computed");
  if (typeof getter !== "function") throw new TypeError("[Vynn] $computed() requires a getter function.");
  const computed = createResource(getter, false, options?.equals);
  if (computed && typeof computed === "object" && isAsyncResource(computed as unknown as Computation)) {
    asyncComputedValues.add(computed as object);
  }
  return computed as Computed<T>;
}

function ensureOwnerlessComputedRefresh(computation: Computation): void {
  if (computation.owner || computation.refresh) return;
  Object.defineProperty(computation, "refresh", {
    configurable: true,
    enumerable: false,
    value: () => {
      if (computation.disposed) return;
      try {
        void (computation as unknown as ReactiveRef<unknown>).value;
      } catch {
        // Pending and failed values remain observable through ordinary reads.
      }
      notify(pendingStatusSource(computation));
    }
  });
}

export function isAsyncComputed(value: object): boolean {
  return asyncComputedValues.has(value);
}

function getAsyncResourceHydrationIdentity(
  computation: Computation
): { resourceID: string; runtime: ResourceRuntime; owner: Owner } | undefined {
  const owner = computation.owner ??
    computation.resourceReadOwner ??
    getAsyncResourceReadOwner();
  if (!owner) return undefined;

  if (!computation.owner) {
    computation.resourceReadOwner = owner;
    (computation.resourceReadOwners ??= new Set()).add(owner);
  }

  const resourceID = computation.owner
    ? (computation.resourceID ??= allocateAsyncResourceID(owner))
    : allocateAsyncResourceIDFor(computation, owner);
  if (!resourceID) return undefined;

  const runtime = ensureResourceRuntime(owner);
  const rootOwner = getRootOwner(owner) ?? owner;
  return runtime ? { resourceID, runtime, owner: rootOwner } : undefined;
}

function recordSSRPendingStatus(computation: Computation): void {
  if (
    typeof window !== "undefined" ||
    !computation.asyncResource ||
    computation.lazyGetter
  ) return;

  const identity = getAsyncResourceHydrationIdentity(computation);
  identity?.runtime.pendingStatusIDs.add(identity.resourceID);
}

function hasHydrationPendingStatus(computation: Computation): boolean {
  if (
    typeof window === "undefined" ||
    !computation.asyncResource ||
    computation.lazyGetter
  ) return false;

  const identity = getAsyncResourceHydrationIdentity(computation);
  if (!identity?.runtime.hydrationPendingStatusIDs.has(identity.resourceID)) {
    return false;
  }

  const { runtime, resourceID, owner } = identity;

  if (!runtime.scheduledHydrationPendingStatusIDs.has(resourceID)) {
    runtime.scheduledHydrationPendingStatusIDs.add(resourceID);

    const releasePendingStatus = (): void => {
      runtime.scheduledHydrationPendingStatusIDs.delete(resourceID);
      if (!runtime.hydrationPendingStatusIDs.delete(resourceID)) return;
      if (!computation.disposed) notify(pendingStatusSource(computation));
    };

    if (runtimeIntegration?.runAfterHydration) {
      // Keep the one-shot release attached to the hydration root, not to a
      // short-lived component that may be disposed before the root finishes.
      runWithOwner(owner, () => runtimeIntegration!.runAfterHydration!(releasePendingStatus));
    } else {
      queueMicrotask(releasePendingStatus);
    }
  }

  return true;
}

export function isPending(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;

  // Async $store() returns a Proxy around its backing resource. Resolve that
  // identity before checking REF, because the store Proxy delegates has checks
  // to the loaded object and must not expose internal metadata through them.
  const ref = storeResourceRefs.get(value) ?? value;
  if (!isRef(ref)) return false;

  const computation = ref as unknown as Computation;
  if (computation.disposed) return false;
  track(pendingStatusSource(ref));

  const update = updateForRef(ref);
  const pending = update?.active === true || computation.pending === true;

  if (pending) recordSSRPendingStatus(computation);
  return pending || hasHydrationPendingStatus(computation);
}

export function latest<T>(value: ReactiveRef<T>): T {
  if (!isRef(value)) {
    throw new TypeError("[Vynn] latest() expects a reactive reference.");
  }
  track(latestValueSource(value as object));
  return readLatestValue(value);
}

export function isPendingInternal(value: object): boolean {
  if (!value || typeof value !== "object") return false;
  const ref = storeResourceRefs.get(value) ?? value;
  const computation = ref as Computation;
  if (computation.disposed) return false;
  if (isComputationNode(computation)) track(computation);
  return updateForRef(ref)?.active === true || computation.pending === true;
}
export function createStateValueInternal<T>(value: T): State<T> {
  return createStateValue(value);
}

export interface EffectCleanup {
  (): void;
}

function createEffectComputation(
  callback: () => void | EffectCleanup | Generator<unknown, void | EffectCleanup, unknown>,
  priority: 1 | 2,
  bindDispose = true
): Computation {
  if (priority === 2) assertNotInComputedGetter("$effect");
  const computation = createBaseComputation("effect", callback, priority, bindDispose);
  // Vynn executes the initial effect callback immediately. Later invalidations
  // still flow through the priority-specific scheduler.
  runComputation(computation);
  return computation;
}

function createEffect(
  callback: () => void | EffectCleanup | Generator<unknown, void | EffectCleanup, unknown>,
  priority: 1 | 2
): () => void {
  return createEffectComputation(callback, priority).dispose;
}

export function $effect(
  callback: () => void | EffectCleanup | Generator<unknown, void | EffectCleanup, unknown>
): () => void {
  return createEffect(callback, 2);
}

export function $renderEffect(callback: () => void): () => void {
  return createEffect(callback, 1);
}

export function $renderEffectInternalHandle(callback: () => void): Computation {
  // Internal renderer paths that may remove a DOM slot before its parent scope
  // is disposed need the computation handle, but no bound per-effect disposer.
  return createEffectComputation(callback, 1, false);
}

export function $renderEffectInternal(callback: () => void): void {
  createEffectComputation(callback, 1, false);
}

export function isPromisePending(value: unknown): boolean {
  return isPending(value);
}

export function resolve<T>(source: () => T): Promise<Awaited<T>>;
export function resolve<T>(source: ReactiveRef<T>): Promise<Awaited<T>>;
export function resolve<T extends object>(source: T): Promise<T>;
export async function resolve(source: object | (() => unknown)): Promise<unknown> {
  if (source === null || (typeof source !== "function" && typeof source !== "object")) {
    throw new TypeError("[Vynn] resolve() expects a reactive ref, store, or getter function.");
  }
  const getter = typeof source === "function"
    ? source as () => unknown
    : isRef(source)
      ? () => (source as ReactiveRef<unknown>).value
      : () => { Reflect.ownKeys(source); return source; };

  while (true) {
    try {
      return await untrack(getter);
    } catch (cause) {
      if (!(cause instanceof NotReadyError)) throw cause;
      let pending = cause.promise;
      while (true) {
        try {
          await pending;
          break;
        } catch (nested) {
          if (!(nested instanceof NotReadyError)) throw nested;
          pending = nested.promise;
        }
      }
    }
  }
}

const ITERATE = Symbol("vynn.store.iterate");
const ARRAY_ITERATE = Symbol("vynn.store.array-iterate");
const MAP_KEYS = Symbol("vynn.store.map-keys");
const arrayMutators = new Set<PropertyKey>([
  "copyWithin", "fill", "pop", "push", "reverse", "shift", "sort", "splice", "unshift"
]);

type StoreCollection =
  | Map<unknown, unknown>
  | Set<unknown>
  | WeakMap<object, unknown>
  | WeakSet<object>;

const rawValues = new WeakMap<object, object>();
const reactiveValues = new WeakMap<object, object>();
type PropertySourceCache = Source | Source[] | Map<unknown, Source>;
const propertySources = new WeakMap<object, PropertySourceCache>();
let suppressedStoreNotifications = 0;

function sameStoreKey(left: unknown, right: unknown): boolean {
  // Match Map's SameValueZero key semantics for NaN and signed zero.
  return left === right || (left !== left && right !== right);
}

function getCachedPropertySource(
  cache: PropertySourceCache | undefined,
  key: unknown
): Source | undefined {
  if (!cache) return undefined;
  if (cache instanceof Map) return cache.get(key);
  if (Array.isArray(cache)) {
    for (const source of cache) {
      if (sameStoreKey(source.storeKey, key)) return source;
    }
    return undefined;
  }
  return sameStoreKey(cache.storeKey, key) ? cache : undefined;
}

function forEachPropertySource(
  cache: PropertySourceCache | undefined,
  callback: (source: Source) => void
): void {
  if (!cache) return;
  if (cache instanceof Map) {
    for (const source of cache.values()) callback(source);
  } else if (Array.isArray(cache)) {
    for (const source of cache) callback(source);
  } else {
    callback(cache);
  }
}

function releaseStoreSource(source: Source): void {
  const target = source.storeTarget;
  if (target === undefined || getSourceObserverCount(source) > 0) return;

  // A source can be referenced only by speculative graphs, which keep their
  // observer edges outside Source.observers until commit. Keep it alive while
  // any active draft still depends on it.
  for (const update of activeAsyncUpdates) {
    for (const dependencies of update.dependencies.values()) {
      if (dependencies.has(source)) return;
    }
  }

  const cache = propertySources.get(target);
  if (!cache) return;

  if (cache === source) {
    propertySources.delete(target);
    return;
  }

  if (cache instanceof Map) {
    if (cache.get(source.storeKey) !== source) return;
    cache.delete(source.storeKey);
    if (cache.size === 0) {
      propertySources.delete(target);
    } else if (cache.size <= 2) {
      const remaining = [...cache.values()];
      propertySources.set(target, remaining.length === 1 ? remaining[0]! : remaining);
    }
    return;
  }

  if (!Array.isArray(cache)) return;
  const index = cache.indexOf(source);
  if (index === -1) return;
  if (cache.length === 2) {
    propertySources.set(target, cache[index === 0 ? 1 : 0]!);
  } else {
    cache.splice(index, 1);
  }
}

function isPlainObject(value: unknown): value is Record<PropertyKey, unknown> {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isArrayIndex(key: PropertyKey): boolean {
  if (typeof key !== "string" || key === "") return false;
  const index = Number(key);
  return Number.isInteger(index) && index >= 0 && String(index) === key;
}

function hasOwn(target: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(target, key);
}

function isProxyable(value: object): boolean {
  return Array.isArray(value) ||
    isPlainObject(value) ||
    value instanceof Map ||
    value instanceof Set ||
    value instanceof WeakMap ||
    value instanceof WeakSet;
}

function raw<T>(value: T): T {
  if (value === null || (typeof value !== "object" && typeof value !== "function")) {
    return value;
  }

  let current = value as object;
  let previous: object | undefined;
  while ((previous = rawValues.get(current))) current = previous;
  return current as T;
}

function propertySource(target: object, key: unknown): Source {
  const cache = propertySources.get(target);
  const existing = getCachedPropertySource(cache, key);
  if (existing) return existing;

  const source = node(target, key);
  if (!cache) {
    // Most store objects are only read through one or two properties. Keep
    // those sources directly in the WeakMap value rather than allocating a Map.
    propertySources.set(target, source);
  } else if (cache instanceof Map) {
    cache.set(key, source);
  } else if (Array.isArray(cache)) {
    if (cache.length < 2) {
      cache.push(source);
    } else {
      // Promote only when a third distinct property becomes reactive.
      const promoted = new Map<unknown, Source>();
      for (const previous of cache) promoted.set(previous.storeKey, previous);
      promoted.set(key, source);
      propertySources.set(target, promoted);
    }
  } else {
    propertySources.set(target, [cache, source]);
  }
  return source;
}

function trackKey(target: object, key: unknown): void {
  track(propertySource(target, key));
}

function triggerKey(target: object, key: unknown): void {
  if (suppressedStoreNotifications > 0) return;
  const source = getCachedPropertySource(propertySources.get(target), key);
  if (source) notify(source);
}

function triggerAll(target: object): void {
  if (suppressedStoreNotifications > 0) return;
  forEachPropertySource(propertySources.get(target), notify);
}

function toReactive<T>(value: T): T {
  if (
    value === null ||
    typeof value !== "object" ||
    isRef(value) ||
    !isProxyable(value)
  ) {
    return value;
  }

  return createReactiveObject(value) as T;
}

function triggerAdded(target: object, key: PropertyKey, oldLength?: number): void {
  if (suppressedStoreNotifications > 0) return;
  triggerKey(target, key);

  if (Array.isArray(target)) {
    triggerKey(target, ARRAY_ITERATE);
    if (isArrayIndex(key) && oldLength !== undefined && Number(key) >= oldLength) {
      triggerKey(target, "length");
    }
  } else {
    triggerKey(target, ITERATE);
  }
}

function triggerChanged(
  target: object,
  key: PropertyKey,
  next: unknown,
  previous: unknown,
  oldLength?: number
): void {
  if (suppressedStoreNotifications > 0 || Object.is(next, previous)) return;

  if (Array.isArray(target) && key === "length") {
    const length = Number(next);
    triggerKey(target, "length");

    if (oldLength !== undefined && length < oldLength) {
      triggerKey(target, ARRAY_ITERATE);
      forEachPropertySource(propertySources.get(target), (source) => {
        const dependencyKey = source.storeKey as PropertyKey;
        if (isArrayIndex(dependencyKey) && Number(dependencyKey) >= length) {
          notify(source);
        }
      });
    }
    return;
  }

  triggerKey(target, key);
}

function triggerDeleted(target: object, key: PropertyKey): void {
  if (suppressedStoreNotifications > 0) return;
  triggerKey(target, key);
  triggerKey(target, Array.isArray(target) ? ARRAY_ITERATE : ITERATE);
}

function ownHasProperty(this: object, key: PropertyKey): boolean {
  const target = raw(this);
  trackKey(target, key);
  return hasOwn(target, key);
}

function objectHandlers(beforeRead?: () => void): ProxyHandler<object> {
  return {
    get(target, key, receiver) {
      beforeRead?.();
      if (key === "hasOwnProperty") return ownHasProperty;

      const value = Reflect.get(target, key, receiver);
      if (typeof key === "symbol" && key === Symbol.toStringTag) return value;
      trackKey(target, key);

      if (Array.isArray(target) && isArrayIndex(key) && isRef(value)) return value;

      if (
        Array.isArray(target) &&
        (key === "includes" || key === "indexOf" || key === "lastIndexOf")
      ) {
        return (...args: unknown[]) => {
          const method = value as (...items: unknown[]) => unknown;
          const result = Reflect.apply(method, receiver, args);
          if (result === false || result === -1) {
            return Reflect.apply(method, target, args.map(argument => raw(argument)));
          }
          return result;
        };
      }

      if (Array.isArray(target) && typeof value === "function" && arrayMutators.has(key)) {
        return (...args: unknown[]) =>
          untrack(() => batch(() =>
            Reflect.apply(value, receiver, args.map(argument => raw(argument)))
          ));
      }

      if (isRef(value)) return toReactive(value.value);
      return toReactive(value);
    },

    set(target, key, value) {
      const previous = Reflect.get(target, key, target);
      if (!Array.isArray(target) && isWritableRef(previous) && !isRef(value)) {
        previous.value = value;
        return true;
      }
      if (
        !Array.isArray(target) &&
        isRef(previous) &&
        !isWritableRef(previous) &&
        !isRef(value)
      ) {
        return true;
      }

      const hadKey = hasOwn(target, key);
      const oldLength = Array.isArray(target) ? target.length : undefined;
      const next = raw(value);

      return batch(() => {
        const result = Reflect.set(target, key, next, target);
        if (result) {
          if (!hadKey) triggerAdded(target, key, oldLength);
          else triggerChanged(target, key, next, previous, oldLength);
        }
        return result;
      });
    },

    deleteProperty(target, key) {
      const hadKey = hasOwn(target, key);
      return batch(() => {
        const result = Reflect.deleteProperty(target, key);
        if (result && hadKey) triggerDeleted(target, key);
        return result;
      });
    },

    defineProperty(target, key, descriptor) {
      const hadKey = hasOwn(target, key);
      const previousDescriptor = Reflect.getOwnPropertyDescriptor(target, key);
      const previous = Reflect.get(target, key, target);
      const oldLength = Array.isArray(target) ? target.length : undefined;

      return batch(() => {
        const result = Reflect.defineProperty(target, key, descriptor);
        if (!result) return false;

        const next = Reflect.get(target, key, target);
        const nextDescriptor = Reflect.getOwnPropertyDescriptor(target, key);

        if (!hadKey) triggerAdded(target, key, oldLength);
        else if (
          !Object.is(previous, next) ||
          previousDescriptor?.get !== nextDescriptor?.get ||
          previousDescriptor?.set !== nextDescriptor?.set
        ) {
          triggerChanged(target, key, next, previous, oldLength);
        }

        if (hadKey && previousDescriptor?.enumerable !== nextDescriptor?.enumerable) {
          triggerKey(target, Array.isArray(target) ? ARRAY_ITERATE : ITERATE);
        }
        return true;
      });
    },

    has(target, key) {
      beforeRead?.();
      trackKey(target, key);
      return Reflect.has(target, key);
    },

    ownKeys(target) {
      beforeRead?.();
      trackKey(target, Array.isArray(target) ? ARRAY_ITERATE : ITERATE);
      return Reflect.ownKeys(target);
    }
  };
}

function collectionIterator(
  target: Map<unknown, unknown> | Set<unknown>,
  method: PropertyKey
): IterableIterator<unknown> {
  const isMap = target instanceof Map;
  trackKey(target, isMap && method === "keys" ? MAP_KEYS : ITERATE);

  const iterator = Reflect.apply(
    Reflect.get(target, method, target) as (...args: never[]) => Iterator<unknown>,
    target,
    []
  );

  return {
    next() {
      const result = iterator.next();
      if (result.done) return result;

      if (
        (isMap && (method === "entries" || method === Symbol.iterator)) ||
        (!isMap && method === "entries")
      ) {
        const [first, second] = result.value as [unknown, unknown];
        return { done: false, value: [toReactive(first), toReactive(second)] };
      }

      return { done: false, value: toReactive(result.value) };
    },
    [Symbol.iterator]() {
      return this;
    }
  };
}

function collectionHandlers(): ProxyHandler<object> {
  return {
    get(target, key) {
      const isMap = target instanceof Map;
      const isSet = target instanceof Set;
      const isWeakMap = target instanceof WeakMap;
      const isWeakSet = target instanceof WeakSet;
      const isMapLike = isMap || isWeakMap;
      const isSetLike = isSet || isWeakSet;
      const collection = target as StoreCollection;

      if (key === "__v_raw") return target;

      if (key === "size" && (isMap || isSet)) {
        trackKey(target, isMap ? MAP_KEYS : ITERATE);
        return (target as Map<unknown, unknown> | Set<unknown>).size;
      }

      if (key === "get" && isMapLike) {
        return (mapKey: unknown) => {
          const rawKey = raw(mapKey);
          trackKey(target, rawKey);
          return toReactive(
            (target as Map<unknown, unknown> | WeakMap<object, unknown>).get(rawKey as object)
          );
        };
      }

      if (key === "has") {
        return (item: unknown) => {
          const rawItem = raw(item);
          trackKey(target, rawItem);
          return collection.has(rawItem as object);
        };
      }

      if (key === "set" && isMapLike) {
        return (mapKey: unknown, value: unknown) => batch(() => {
          const map = target as Map<unknown, unknown> | WeakMap<object, unknown>;
          const rawKey = raw(mapKey);
          const rawValue = raw(value);
          const existed = map.has(rawKey as object);
          const previous = map.get(rawKey as object);
          map.set(rawKey as object, rawValue);

          if (!existed) {
            triggerKey(target, rawKey);
            if (isMap) {
              triggerKey(target, ITERATE);
              triggerKey(target, MAP_KEYS);
            }
          } else if (!Object.is(previous, rawValue)) {
            triggerKey(target, rawKey);
            if (isMap) triggerKey(target, ITERATE);
          }

          return reactiveValues.get(target) ?? target;
        });
      }

      if (key === "add" && isSetLike) {
        return (value: unknown) => batch(() => {
          const set = target as Set<unknown> | WeakSet<object>;
          const rawValue = raw(value);
          const existed = set.has(rawValue as object);
          set.add(rawValue as object);
          if (!existed) {
            triggerKey(target, rawValue);
            if (isSet) triggerKey(target, ITERATE);
          }
          return reactiveValues.get(target) ?? target;
        });
      }

      if (key === "delete") {
        return (item: unknown) => batch(() => {
          const rawItem = raw(item);
          const existed = collection.has(rawItem as object);
          const result = collection.delete(rawItem as object);
          if (existed && result) {
            triggerKey(target, rawItem);
            if (isMap || isSet) triggerKey(target, ITERATE);
            if (isMap) triggerKey(target, MAP_KEYS);
          }
          return result;
        });
      }

      if (key === "clear" && (isMap || isSet)) {
        return () => batch(() => {
          const strongCollection = target as Map<unknown, unknown> | Set<unknown>;
          if (strongCollection.size === 0) return;
          strongCollection.clear();
          triggerAll(target);
        });
      }

      if (key === "forEach" && (isMap || isSet)) {
        return (
          callback: (value: unknown, key: unknown, collection: unknown) => void,
          thisArg?: unknown
        ) => {
          trackKey(target, ITERATE);
          if (isMap) {
            (target as Map<unknown, unknown>).forEach((value, mapKey) => {
              callback.call(
                thisArg,
                toReactive(value),
                toReactive(mapKey),
                reactiveValues.get(target) ?? target
              );
            });
          } else {
            (target as Set<unknown>).forEach(value => {
              const reactiveValue = toReactive(value);
              callback.call(
                thisArg,
                reactiveValue,
                reactiveValue,
                reactiveValues.get(target) ?? target
              );
            });
          }
        };
      }

      if (
        (key === "keys" || key === "values" || key === "entries" || key === Symbol.iterator) &&
        (isMap || isSet)
      ) {
        return () => collectionIterator(target as Map<unknown, unknown> | Set<unknown>, key);
      }

      return Reflect.get(target, key, target);
    }
  };
}

const sharedObjectHandlers = objectHandlers();
const sharedCollectionHandlers = collectionHandlers();

function createReactiveObject<T extends object>(
  target: T,
  beforeRead?: () => void
): T {
  const value = raw(target);
  if (!isProxyable(value)) return value as T;

  const existing = reactiveValues.get(value);
  if (existing && !beforeRead) return existing as T;

  const collection =
    value instanceof Map ||
    value instanceof Set ||
    value instanceof WeakMap ||
    value instanceof WeakSet;
  const handlers = collection
    ? sharedCollectionHandlers
    : beforeRead
      ? objectHandlers(beforeRead)
      : sharedObjectHandlers;

  const proxy = new Proxy(value, handlers);
  rawValues.set(proxy, value);
  reactiveValues.set(value, proxy);
  return proxy as T;
}

function rootStoreProxy<T extends object>(state: State<T>): Store<T> {
  const target = Object.create(null) as T;
  const getRoot = (): any => toReactive(assertStoreObject(state.value));

  const proxy = new Proxy(target, {
    get(_target, key) {
      return getRoot()[key];
    },
    set(_target, key, value) {
      getRoot()[key] = value;
      return true;
    },
    deleteProperty(_target, key) {
      return delete getRoot()[key];
    },
    has(_target, key) {
      return key in getRoot();
    },
    ownKeys() {
      // Delegating to the reactive root records its object/array iteration source.
      return Reflect.ownKeys(getRoot());
    },
    getOwnPropertyDescriptor(_target, key) {
      const root = getRoot();
      const descriptor = Reflect.getOwnPropertyDescriptor(root, key);
      if (!descriptor) return undefined;
      return {
        ...descriptor,
        configurable: true,
        value: root[key]
      };
    }
  });

  // Keep the facade transparent to source-oriented runtime APIs while leaving
  // normal property access and serialization behavior unchanged.
  storeResourceRefs.set(proxy, state);
  return proxy as Store<T>;
}

type StoreInitializer<T extends object> = (
  signal: AbortSignal
) => T | PromiseLike<T> | Generator<unknown, T, unknown>;

type StoreGetter<T extends object> = () =>
  T | PromiseLike<T> | Generator<unknown, T, unknown>;

function assertStoreObject<T extends object>(value: T): T {
  if (value === null || typeof value !== "object") {
    throw new TypeError("[Vynn] $store() expects an object value.");
  }
  return value;
}

export function $store<T extends object>(initializer: StoreInitializer<T>): Store<T>;
export function $store<T extends object>(initializer: StoreGetter<T>): Store<T>;
export function $store<T extends object>(value: T): Store<T>;
export function $store<T extends object>(
  input: T | StoreInitializer<T> | StoreGetter<T>
): Store<T> {
  assertNotInComputedGetter("$store");

  if (typeof input === "function") {
    return rootStoreProxy($state(input as StoreInitializer<T>) as State<T>);
  }

  if (input === null || typeof input !== "object") {
    throw new TypeError("[Vynn] $store() expects an object or an initializer function.");
  }
  return toReactive(assertStoreObject(input)) as Store<T>;
}

export function getOwnerContextValue<T>(key: string | symbol): T | undefined {
  return getOwnerContext<T>(key);
}

export function getActiveOwner(): Owner | null { return resolveActiveOwner(); }
export function runWithOwnerExecution<T>(owner: Owner | null, callback: () => T, thisArg?: unknown): T {
  return runWithOwner(owner, () => thisArg === undefined ? callback() : callback.call(thisArg));
}
export function runWithComputedOwnerExecution<T>(callback: () => T, thisArg?: unknown): T {
  const owner = activeComputation ?? activeComputedOwnerResolver?.() ?? null;
  return runWithOwner(owner, () => thisArg === undefined ? callback() : callback.call(thisArg));
}
function disposeOwnerAfter<T>(owner: Owner, result: T): T {
  if (result !== null && (typeof result === "object" || typeof result === "function") &&
      typeof (result as { then?: unknown }).then === "function") {
    return Promise.resolve(result).finally(() => disposeOwner(owner)) as T;
  }
  disposeOwner(owner);
  return result;
}
export function runWithOwnerScope<T>(callback: () => T): T {
  const owner = createOwner(getOwnerContextScope() ?? resolveActiveOwner(), { identity: false });
  return runWithOwner(owner, () => {
    try { return disposeOwnerAfter(owner, callback()); }
    catch (error) { if (!owner.disposed) disposeOwner(owner); throw error; }
  });
}
export function runWithRootOwnerScope<T>(callback: () => T): T {
  const owner = createOwner(null, { identity: false });
  return runWithOwner(owner, () => {
    try { return disposeOwnerAfter(owner, callback()); }
    catch (error) { if (!owner.disposed) disposeOwner(owner); throw error; }
  });
}
export function getOwnerContextScope(): Owner | null | undefined {
  return getOwnerScopeValue(activeOwnerScope, "context");
}
export function getResourceReadOwnerScope(): Owner | null | undefined {
  return getOwnerScopeValue(activeOwnerScope, "resource");
}
export function runWithOwnerContextScope<T>(owner: Owner | null, callback: () => T): T {
  const current = activeOwnerScope;
  if (current && getOwnerContextScope() === owner) return callback();
  return runOwnerScope({
    [OWNER_SCOPE_KIND]: true,
    ownerContext: owner,
    resourceReadOwner: getResourceReadOwnerScope()
  }, callback);
}
export function runWithResourceReadOwnerScope<T>(owner: Owner | null, callback: () => T): T {
  const current = activeOwnerScope;
  if (current && getResourceReadOwnerScope() === owner) return callback();
  return runOwnerScope({
    [OWNER_SCOPE_KIND]: true,
    ownerContext: getOwnerContextScope(),
    resourceReadOwner: owner
  }, callback);
}
export function runWithComputedOwnerScopes<T>(owner: Owner | null, computation: object, callback: () => T): T {
  const current = activeOwnerScope;
  const candidate = computation as Partial<Computation> & { parent?: Owner | null; computedOwner?: Owner | null; running?: boolean };

  if (!current && owner === null && resolveActiveOwner() === null) return callback();
  if (current && isOwnerExecutionScope(current) &&
      owner === null && resolveActiveOwner() === null) return callback();
  if (!current && candidate.running === true) return callback();
  // An explicit context/resource scope is nested inside this computation and
  // must win. An execution scope installed by runWithOwner(null), however,
  // is only a temporary lifecycle mask and is replaced by this Computation's
  // transparent parent scope.
  if (current && isOwnerScopeOverlay(current)) return callback();
  if (current && !isOwnerExecutionScope(current) &&
      getOwnerContextScope() === owner && getResourceReadOwnerScope() === owner) {
    return callback();
  }

  if (getComputedScopeOwner(candidate as ComputedOwnerScope) === owner) {
    return runOwnerScope(candidate as ComputedOwnerScope, callback);
  }

  return runOwnerScope({
    [OWNER_SCOPE_KIND]: true,
    ownerContext: owner,
    resourceReadOwner: owner
  }, callback);
}
export function setActiveComputedOwnerResolver(resolver: (() => Owner | null | undefined) | undefined): void {
  activeComputedOwnerResolver = resolver;
}

/** Install an async-local Owner fallback for server-rendered deferred work. */
export function setAsyncOwnerResolver(resolver: (() => Owner | null | undefined) | undefined): void {
  asyncOwnerResolver = resolver;
}
