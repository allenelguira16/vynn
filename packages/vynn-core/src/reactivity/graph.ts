import {
  disposeOwner,
  getOwner,
  runWithOwner,
  type Owner,
} from "../life-cycle/owner";
import { runWithComputedOwnerExecution } from "../life-cycle/owner-execution";

export type Source = {
  firstObserver?: Computation;
  secondObserver?: Computation;
  observers?: Computation[];
  /** Shared Owner when every multi-subscriber observer belongs to one tree; null when mixed. */
  observerParent?: Owner | null;
  storeTarget?: object;
  storeKey?: unknown;
};

export type Computation = Owner & {
  dependencies?: Source | Set<Source>;
  secondDependency?: Source;
  thirdDependency?: Source;
  dependencySet?: Set<Source>;
  callback: () => void;
  run: () => void;
  invalidate: () => void;
  dispose: () => void;
  /** Optional resource cancellation for async computations. */
  onDispose?: () => void;
  /** Lazily invalidated state for memo computations. */
  dirty?: boolean;
  /** One-based FIFO slot while queued; undefined when not scheduled. */
  queued?: number;
  running: boolean;
  runID: number;
  priority: 0 | 1 | 2;
};

export type ExecutionContext = {
  /** Omitted when the computation itself is reused as the execution context. */
  computation?: Computation;
  runID: number;
  /** Dependencies from the previous run, retained until reconciliation. */
  previousDependencies?: Source | Set<Source>;
  previousSecondDependency?: Source;
  previousThirdDependency?: Source;
  /** Reusable dependency Set reserved for this execution's current reads. */
  dependencySet?: Set<Source>;
  /** Ordered reuse fast path for a stable multi-source dependency Set. */
  stableDependencies?: Set<Source>;
  stableDependencyIterator?: Iterator<Source>;
  stableDependencyCount?: number;
  stableDependencyLast?: Source;
  stableDependencyActive?: boolean;
  /** Temporary callback used by the shared execution trampoline. */
  executionCallback?: (execution: ExecutionContext) => unknown;
};

const DISPOSED_COMPUTATION_CALLBACK = (): void => {};

let active: ExecutionContext | undefined;
let batchDepth = 0;
let executionDepth = 0;
let flushing = false;

type ComputationQueue = {
  /** FIFO slots; cleared entries are tombstones for O(1) cancellation. */
  items: Array<Computation | undefined>;
  head: number;
  pending: number;
};

function createComputationQueue(): ComputationQueue {
  return { items: [], head: 0, pending: 0 };
}

const derivedQueue = createComputationQueue();
const renderQueue = createComputationQueue();
const effectQueue = createComputationQueue();
const unobservedStoreSources = new Set<Source>();
let hasUnobservedStoreSources = false;

type OwnerDisposalBatch = {
  owners: Set<Owner>;
  processedSources: WeakSet<Source>;
  releasedSources: WeakSet<Source>;
};

let activeOwnerDisposalBatch: OwnerDisposalBatch | undefined;

/** Runs a group of Owner teardowns with batch-aware shared-Source unlinking. */
export function withOwnerDisposalBatch<T>(
  owners: readonly Owner[],
  callback: () => T,
): T {
  const previous = activeOwnerDisposalBatch;
  activeOwnerDisposalBatch = {
    owners: new Set(owners),
    processedSources: new WeakSet<Source>(),
    releasedSources: new WeakSet<Source>(),
  };

  try {
    return callback();
  } finally {
    activeOwnerDisposalBatch = previous;
  }
}

function isOwnerInDisposalBatch(
  owner: Owner | null,
  batch: OwnerDisposalBatch,
): boolean {
  let current = owner;
  while (current) {
    if (batch.owners.has(current)) return true;
    current = current.parent;
  }
  return false;
}
let sourceUnobservedHandler: ((source: Source) => void) | undefined;

export function setSourceUnobservedHandler(
  handler: ((source: Source) => void) | undefined,
): void {
  sourceUnobservedHandler = handler;
}

function flushUnobservedStoreSources(): void {
  if (!hasUnobservedStoreSources) return;

  for (const source of unobservedStoreSources) {
    if (
      source.firstObserver === undefined &&
      source.secondObserver === undefined &&
      source.observers === undefined
    ) {
      sourceUnobservedHandler?.(source);
    }
  }

  unobservedStoreSources.clear();
  hasUnobservedStoreSources = false;
}

export function node(storeTarget?: object, storeKey?: unknown): Source {
  return storeTarget === undefined
    ? {}
    : { storeTarget, storeKey };
}

function getActiveExecution(): ExecutionContext | undefined {
  return active;
}

function getExecutionComputation(execution: ExecutionContext): Computation {
  return execution.computation ?? execution as Computation;
}

/**
 * Resolve the lifecycle Owner of the currently executing computed without
 * installing a temporary Owner-context scope. The scope layer uses this
 * lazily for Provider and async-resource lookups made from a getter.
 */
export function getActiveComputedOwnerScope(): Owner | null | undefined {
  const execution = active;
  if (!execution) return undefined;

  const computation = getExecutionComputation(execution);
  if (
    computation.priority !== 0 ||
    computation.disposed ||
    computation.runID !== execution.runID
  ) {
    return undefined;
  }

  return computation.parent ??
    (computation as Computation & { computedOwner?: Owner | null }).computedOwner ??
    null;
}

export function isTracking(): boolean {
  const execution = getActiveExecution();
  if (!execution) return false;

  const computation = getExecutionComputation(execution);
  return !computation.disposed && computation.runID === execution.runID;
}

/**
 * Reactive getters are derivations. Creating another reactive primitive from
 * one would make resource lifetime and identity depend on evaluation order.
 */
export function assertNotInComputedGetter(primitive: string): void {
  const execution = active;
  if (execution) {
    const computation = getExecutionComputation(execution);
    if (
      computation.priority === 0 &&
      !computation.disposed &&
      computation.runID === execution.runID
    ) {
      throw new Error(
        `[vynn]: ${primitive}() cannot be created inside a $computed getter. Create it outside the getter and read its value instead.`,
      );
    }
  }
}

export function track(source: Source): void {
  const execution = active;
  if (!execution) return;

  // On a node's first execution, the computation is also its execution
  // context. Bypass the generic context-to-computation lookup for the first
  // dependency edge, which is the common path for newly-created derivations.
  if (execution.runID === 1) {
    const computation = execution as Computation;
    if (
      !computation.disposed &&
      computation.dependencies === undefined &&
      computation.secondDependency === undefined &&
      computation.thirdDependency === undefined
    ) {
      computation.dependencies = source;
      addObserver(source, computation);
      return;
    }
  }

  const computation = getExecutionComputation(execution);
  if (computation.disposed || computation.runID !== execution.runID) return;

  // A stable multi-source computation usually reads dependencies in the same
  // order every time. Reuse the previous Set in-place by advancing its ordered
  // iterator rather than rebuilding it and hashing every edge.
  const stableDependencies = execution.stableDependencies;
  if (stableDependencies && execution.stableDependencyActive !== false) {
    if (execution.stableDependencyLast === source) return;

    const next = execution.stableDependencyIterator!.next();
    if (!next.done && next.value === source) {
      execution.stableDependencyCount = (execution.stableDependencyCount ?? 0) + 1;
      execution.stableDependencyLast = source;
      return;
    }

    // The dependency order changed. Fall back to the general reconciliation
    // path, seeding the current Set with the prefix already validated this run.
    const current = execution.dependencySet ??
      computation.dependencySet ??
      new Set<Source>();
    current.clear();

    let copied = 0;
    const prefixCount = execution.stableDependencyCount ?? 0;
    for (const dependency of stableDependencies) {
      if (copied++ >= prefixCount) break;
      current.add(dependency);
    }

    // The old stable Set still represents live subscriptions until
    // reconciliation. A reordered dependency can therefore already be
    // subscribed even when it is not part of the validated prefix.
    const wasPreviouslyTracked = stableDependencies.has(source);
    current.add(source);

    execution.dependencySet = undefined;
    computation.dependencies = current;
    delete computation.secondDependency;
    delete computation.thirdDependency;
    execution.stableDependencyActive = false;
    if (!wasPreviouslyTracked) addObserver(source, computation);
    return;
  }

  const dependencies = computation.dependencies;

  if (
    dependencies === source ||
    computation.secondDependency === source ||
    computation.thirdDependency === source ||
    (dependencies instanceof Set && dependencies.has(source))
  ) {
    return;
  }

  // Scalar dependencies can be validated with direct identity comparisons.
  // Avoid re-inserting stable subscribers into a high-fan-out Source Set on
  // every effect run. The ordered Set fast path above handles stable fan-in.
  const previousDependencies = execution.previousDependencies;
  const wasPreviouslyTracked =
    previousDependencies === source ||
    execution.previousSecondDependency === source ||
    execution.previousThirdDependency === source ||
    (previousDependencies instanceof Set && previousDependencies.has(source));

  // Most renderer computations read one to three sources. Keep those edges
  // inline and allocate a Set only for computations with four or more
  // dependencies.
  if (dependencies === undefined) {
    computation.dependencies = source;
  } else if (dependencies instanceof Set) {
    dependencies.add(source);
  } else if (computation.secondDependency === undefined) {
    computation.secondDependency = source;
  } else if (computation.thirdDependency === undefined) {
    computation.thirdDependency = source;
  } else {
    const dependencySet = execution.dependencySet ??
      computation.dependencySet ??
      new Set<Source>();
    dependencySet.clear();
    dependencySet.add(dependencies);
    dependencySet.add(computation.secondDependency);
    dependencySet.add(computation.thirdDependency);
    dependencySet.add(source);

    if (execution.dependencySet) execution.dependencySet = undefined;
    else computation.dependencySet = undefined;

    computation.dependencies = dependencySet;
    delete computation.secondDependency;
    delete computation.thirdDependency;
  }

  if (!wasPreviouslyTracked) addObserver(source, computation);
}

function queueFor(computation: Computation): ComputationQueue {
  if (computation.priority === 0) return derivedQueue;
  return computation.priority === 1 ? renderQueue : effectQueue;
}

function enqueueComputation(computation: Computation): void {
  // The queue index doubles as an O(1) cancellation handle. A fan-out can
  // notify the same computation from many Sources, but it only gets one slot.
  if (computation.queued !== undefined) return;

  const queue = queueFor(computation);
  const index = queue.items.length;
  queue.items.push(computation);
  queue.pending++;
  computation.queued = index + 1;
}

function removeQueuedComputation(computation: Computation): void {
  const queuedIndex = computation.queued;
  if (queuedIndex === undefined) return;

  const queue = queueFor(computation);
  const index = queuedIndex - 1;
  if (
    index >= queue.head &&
    queue.items[index] === computation
  ) {
    queue.items[index] = undefined;
    queue.pending--;
  }

  computation.queued = undefined;

  // Release tombstones and backing-array references immediately when the last
  // live item is cancelled before a flush.
  if (queue.pending === 0) {
    queue.items.length = 0;
    queue.head = 0;
  }
}

function takeQueuedComputation(
  queue: ComputationQueue,
): Computation | undefined {
  while (queue.head < queue.items.length) {
    const index = queue.head++;
    const computation = queue.items[index];
    queue.items[index] = undefined;

    if (!computation) continue;

    queue.pending--;
    computation.queued = undefined;

    if (queue.pending === 0) {
      queue.items.length = 0;
      queue.head = 0;
    }

    return computation;
  }

  // Defensive normalization if the queue contained only tombstones.
  queue.items.length = 0;
  queue.head = 0;
  queue.pending = 0;
  return undefined;
}

let effectFlushQueued = false;

function scheduleEffectFlush(): void {
  if (effectFlushQueued || effectQueue.pending === 0) return;
  effectFlushQueued = true;
  queueMicrotask(flushEffects);
}

function takeNextSynchronous(): Computation | undefined {
  // Always drain derived values before renderer work, even when a derived node
  // is queued while the render queue is already being consumed.
  return takeQueuedComputation(derivedQueue) ??
    takeQueuedComputation(renderQueue);
}

function flushSynchronous(): void {
  if (flushing || batchDepth > 0 || executionDepth > 0) return;

  // Most writes have no synchronous observers. Avoid entering the scheduler's
  // flushing state for an empty derived/render queue, while still scheduling
  // deferred effects that may be waiting in their separate queue.
  if (derivedQueue.pending === 0 && renderQueue.pending === 0) {
    if (effectQueue.pending !== 0) scheduleEffectFlush();
    return;
  }

  flushing = true;
  let failure: unknown;
  let failed = false;

  try {
    let computation: Computation | undefined;
    while ((computation = takeNextSynchronous())) {
      if (computation.disposed) continue;

      try {
        computation.invalidate();
      } catch (cause) {
        if (!failed) {
          failure = cause;
          failed = true;
        }
      }
    }
  } finally {
    flushing = false;
  }

  if (effectQueue.pending !== 0) scheduleEffectFlush();
  if (failed) throw failure;
}

function flushEffects(): void {
  effectFlushQueued = false;
  if (flushing || batchDepth > 0 || executionDepth > 0) {
    scheduleEffectFlush();
    return;
  }

  flushing = true;
  let failure: unknown;
  let failed = false;

  try {
    while (true) {
      let synchronous: Computation | undefined;
      while ((synchronous = takeNextSynchronous())) {
        if (synchronous.disposed) continue;
        try {
          synchronous.invalidate();
        } catch (cause) {
          if (!failed) {
            failure = cause;
            failed = true;
          }
        }
      }

      const effect = takeQueuedComputation(effectQueue);
      if (!effect) break;
      if (effect.disposed) continue;

      try {
        effect.invalidate();
      } catch (cause) {
        if (!failed) {
          failure = cause;
          failed = true;
        }
      }
    }
  } finally {
    flushing = false;
  }

  flushSynchronous();
  scheduleEffectFlush();
  if (failed) throw failure;
}

function flush(): void {
  flushSynchronous();
}

function addObserver(source: Source, computation: Computation): void {
  const observers = source.observers;
  if (observers) {
    if (source.observerParent !== computation.parent) {
      source.observerParent = null;
    }
    observers.push(computation);
    return;
  }

  const firstObserver = source.firstObserver;
  // Empty Sources are the common first-subscription case. Link them before
  // checking for duplicate subscribers in the populated inline slots.
  if (firstObserver === undefined) {
    source.firstObserver = computation;
    return;
  }
  if (firstObserver === computation) return;

  const secondObserver = source.secondObserver;
  if (secondObserver === computation) return;
  if (secondObserver === undefined) {
    source.secondObserver = computation;
    return;
  }

  source.observers = [firstObserver, secondObserver, computation];

  const parent = firstObserver.parent;
  source.observerParent =
    parent !== null &&
    parent === secondObserver.parent &&
    parent === computation.parent
      ? parent
      : null;

  delete source.firstObserver;
  delete source.secondObserver;
}

function removeObserver(source: Source, computation: Computation): void {
  const batch = activeOwnerDisposalBatch;
  if (
    batch?.processedSources.has(source) &&
    isOwnerInDisposalBatch(computation.parent, batch)
  ) {
    return;
  }

  const observers = source.observers;
  if (observers) {
    const parent = computation.parent;

    if (parent?.disposing && source.observerParent === parent) {
      // Every subscriber belongs to the disposing Owner. Detach the whole
      // group in O(1) instead of rescanning the same Set for each sibling.
      source.observers = undefined;
      delete source.firstObserver;
      delete source.secondObserver;
      delete source.observerParent;
      batch?.processedSources.add(source);
      return;
    }

    // During a sibling-Owner disposal batch, unlink all observers inside the
    // batch in one stable linear pass. Row computations often share store
    // Sources while belonging to distinct row Owners, making repeated
    // indexOf/splice work quadratic during a list removal or root unmount.
    if (batch && isOwnerInDisposalBatch(parent, batch)) {
      let writeIndex = 0;
      let sharedParent: Owner | null | undefined;

      for (let readIndex = 0; readIndex < observers.length; readIndex++) {
        const observer = observers[readIndex]!;
        if (isOwnerInDisposalBatch(observer.parent, batch)) continue;

        observers[writeIndex++] = observer;
        if (writeIndex === 1) sharedParent = observer.parent;
        else if (sharedParent !== observer.parent) sharedParent = null;
      }

      observers.length = writeIndex;
      batch.processedSources.add(source);

      if (writeIndex === 0) {
        source.observers = undefined;
        delete source.firstObserver;
        delete source.secondObserver;
        delete source.observerParent;
      } else if (writeIndex <= 2) {
        const first = observers[0];
        const second = observers[1];
        source.observers = undefined;
        delete source.observerParent;
        if (first) source.firstObserver = first;
        else delete source.firstObserver;
        if (second) source.secondObserver = second;
        else delete source.secondObserver;
      } else {
        source.observerParent = sharedParent ?? null;
      }
      return;
    }

    // A null marker means this array contains subscribers from multiple Owner
    // trees (or ownerless computations). Remove only this computation.
    const observerIndex = observers.indexOf(computation);
    if (observerIndex !== -1) observers.splice(observerIndex, 1);

    // Collapse the uncommon multi-subscriber array back to the inline form
    // as soon as at most two computations remain.
    if (observers.length <= 2) {
      const first = observers[0];
      const second = observers[1];
      source.observers = undefined;
      delete source.observerParent;

      if (first) source.firstObserver = first;
      else delete source.firstObserver;

      if (second) source.secondObserver = second;
      else delete source.secondObserver;
    }
    return;
  }

  const firstObserver = source.firstObserver;
  // A parent-disposal pass can detach a whole observer group on its first
  // removal. Later siblings then hit this empty-source fast path.
  if (firstObserver === undefined) return;

  if (firstObserver === computation) {
    const second = source.secondObserver;
    if (second) source.firstObserver = second;
    else delete source.firstObserver;
    delete source.secondObserver;
  } else if (source.secondObserver === computation) {
    delete source.secondObserver;
  }
}

export function notify(source: Source): void {
  if (source.observers) {
    for (const observer of source.observers) {
      enqueueComputation(observer);
    }
  } else {
    const first = source.firstObserver;
    const second = source.secondObserver;
    if (first) enqueueComputation(first);
    if (second) enqueueComputation(second);
  }

  flush();
}

export function batch<T>(callback: () => T): T {
  batchDepth++;
  let failed = false;

  try {
    return callback();
  } catch (cause) {
    failed = true;
    throw cause;
  } finally {
    batchDepth--;
    if (!failed) flush();
    else {
      try {
        flush();
      } catch {
        // Preserve the callback error.
      }
    }
  }
}

export function transaction<T>(callback: () => T): T {
  return batch(callback);
}

export function untrack<T>(callback: () => T): T;
export function untrack<T, TArgument>(callback: (argument: TArgument) => T, argument: TArgument): T;
export function untrack<T, TArgument>(
  callback: (() => T) | ((argument: TArgument) => T),
  argument?: TArgument,
): T {
  const previous = active;
  active = undefined;

  try {
    return arguments.length > 1
      ? (callback as (argument: TArgument) => T)(argument as TArgument)
      : (callback as () => T)();
  } finally {
    active = previous;
  }
}

function releaseIfUnobservedStoreSource(
  source: Source,
  deferStoreSources: boolean,
): void {
  const batch = activeOwnerDisposalBatch;
  if (batch?.processedSources.has(source)) {
    if (batch.releasedSources.has(source)) return;
    batch.releasedSources.add(source);
  }

  if (
    source.firstObserver !== undefined ||
    source.secondObserver !== undefined ||
    source.observers !== undefined
  ) {
    return;
  }

  if (deferStoreSources) {
    unobservedStoreSources.add(source);
    hasUnobservedStoreSources = true;
  } else {
    sourceUnobservedHandler?.(source);
  }
}

export function cleanup(computation: Computation, deferStoreSources = false): void {
  const dependencies = computation.dependencies;
  const secondDependency = computation.secondDependency;
  const thirdDependency = computation.thirdDependency;
  if (!dependencies) return;

  if (dependencies instanceof Set) {
    for (const source of dependencies) {
      removeObserver(source, computation);
      if (source.storeTarget !== undefined) {
        releaseIfUnobservedStoreSource(source, deferStoreSources);
      }
    }
    dependencies.clear();
    computation.dependencySet = dependencies;
  } else {
    removeObserver(dependencies, computation);
    if (dependencies.storeTarget !== undefined) {
      releaseIfUnobservedStoreSource(dependencies, deferStoreSources);
    }

    if (secondDependency) {
      removeObserver(secondDependency, computation);
      if (secondDependency.storeTarget !== undefined) {
        releaseIfUnobservedStoreSource(secondDependency, deferStoreSources);
      }
    }

    if (thirdDependency) {
      removeObserver(thirdDependency, computation);
      if (thirdDependency.storeTarget !== undefined) {
        releaseIfUnobservedStoreSource(thirdDependency, deferStoreSources);
      }
    }
  }

  computation.dependencies = undefined;
  if (secondDependency !== undefined) delete computation.secondDependency;
  if (thirdDependency !== undefined) delete computation.thirdDependency;
}

function runWithOwnerIfNeeded<T>(owner: Owner, callback: () => T): T {
  if (getOwner() === owner && (!owner.disposed || owner.disposing)) {
    return callback();
  }
  return runWithOwner(owner, callback);
}

function runExecutionCallback<T>(): T {
  // The active execution slot is set synchronously before user code runs.
  const execution = active;
  const callback = execution?.executionCallback;
  if (!execution || !callback) {
    throw new Error("Reactive execution callback is unavailable.");
  }
  return callback(execution) as T;
}

function runWithActiveExecution<T>(): T {
  // Each execution owns the active slot for the duration of this callback.
  const execution = active;
  if (!execution) {
    throw new Error("Cannot enter a reactive execution without an active context.");
  }

  return runExecutionCallback<T>();
}

function runInExecutionContext<T>(
  execution: ExecutionContext,
  callback: (execution: ExecutionContext) => T,
  ownerScopeEstablished = false,
): T {
  const computation = getExecutionComputation(execution);
  const previous = active;
  const previousRunning = computation.running;
  active = execution;
  computation.running = true;
  executionDepth++;

  try {
    // The computed getter already runs inside its null-Owner scope. Invoke it
    // directly; only generator resumes need the callback trampoline below.
    if (ownerScopeEstablished) return callback(execution);

    execution.executionCallback = callback;
    const ownerless = computation.run === runInNullOwnerContext;
    const executionOwner = ownerless
      ? null
      : computation.run === runInParentOwnerContext
      ? computation.parent ?? computation
      : computation;
    if (
      getOwner() === executionOwner &&
      (!executionOwner || !executionOwner.disposed || executionOwner.disposing)
    ) {
      return runWithActiveExecution<T>();
    }

    return runWithOwner(executionOwner, runWithActiveExecution<T>);
  } finally {
    if (!ownerScopeEstablished) execution.executionCallback = undefined;
    active = previous;
    computation.running = previousRunning;
    executionDepth--;
    if (executionDepth === 0 && hasUnobservedStoreSources) {
      flushUnobservedStoreSources();
    }
  }
}

function reconcileDependencies(execution: ExecutionContext): void {
  const computation = getExecutionComputation(execution);
  const stableDependencies = execution.stableDependencies;

  if (stableDependencies && execution.stableDependencyActive !== false) {
    // The current run read the validated prefix in order. Everything left in
    // the Set iterator is stale; unlink only that tail and keep the Set itself.
    const iterator = execution.stableDependencyIterator!;
    let next = iterator.next();
    while (!next.done) {
      const source = next.value;
      stableDependencies.delete(source);
      removeObserver(source, computation);
      if (source.storeTarget !== undefined) {
        releaseIfUnobservedStoreSource(source, true);
      }
      next = iterator.next();
    }

    computation.dependencies = stableDependencies;
    if (execution.dependencySet) {
      computation.dependencySet = execution.dependencySet;
    }

    execution.previousDependencies = undefined;
    execution.previousSecondDependency = undefined;
    execution.previousThirdDependency = undefined;
    execution.stableDependencies = undefined;
    execution.stableDependencyIterator = undefined;
    execution.dependencySet = undefined;
    return;
  }

  const previous = execution.previousDependencies;
  const previousSecond = execution.previousSecondDependency;
  const previousThird = execution.previousThirdDependency;

  const removeIfStale = (source: Source): void => {
    if (hasDependency(computation, source)) return;
    removeObserver(source, computation);
    if (source.storeTarget !== undefined) {
      releaseIfUnobservedStoreSource(source, true);
    }
  };

  if (previous instanceof Set) {
    for (const source of previous) removeIfStale(source);
    previous.clear();
  } else if (previous) {
    removeIfStale(previous);
    if (previousSecond) removeIfStale(previousSecond);
    if (previousThird) removeIfStale(previousThird);
  } else if (previousSecond) {
    removeIfStale(previousSecond);
    if (previousThird) removeIfStale(previousThird);
  } else if (previousThird) {
    removeIfStale(previousThird);
  }

  // Keep the previous large Set as the spare buffer. If the current run used
  // the spare buffer as its active dependency Set, the old Set becomes reusable.
  if (previous instanceof Set) {
    computation.dependencySet = previous;
  } else if (execution.dependencySet) {
    computation.dependencySet = execution.dependencySet;
  }

  execution.previousDependencies = undefined;
  execution.previousSecondDependency = undefined;
  execution.previousThirdDependency = undefined;
  execution.dependencySet = undefined;
}

/**
 * Executes a fresh computation before it has acquired dependency history.
 *
 * The caller must pass a newly created, idle computation with no previous
 * dependencies. The computation itself is reused as the execution context.
 */
export function executeInitialComputation<T>(
  computation: Computation,
  callback: (execution: ExecutionContext) => T,
): T {
  const execution = computation as Computation & ExecutionContext;
  const previous = active;
  const previousRunning = computation.running;

  // The Computation already supplies the tracking fields. Invoke the callback
  // directly instead of materializing the generic execution trampoline fields
  // on every freshly-created computed node.
  execution.runID = ++computation.runID;
  active = execution;
  computation.running = true;
  executionDepth++;

  try {
    return callback(execution);
  } finally {
    active = previous;
    computation.running = previousRunning;
    executionDepth--;
    if (executionDepth === 0 && hasUnobservedStoreSources) {
      flushUnobservedStoreSources();
    }
  }
}

export function execute<T>(
  computation: Computation,
  callback: (execution: ExecutionContext) => T,
  ownerScopeEstablished = false,
): T {
  if (computation.disposed) {
    throw new Error("Cannot execute a disposed reactive computation.");
  }
  if (computation.running) {
    throw new Error("Reactive cycle detected while executing a computation.");
  }

  const previousDependencies = computation.dependencies;
  const previousSecondDependency = computation.secondDependency;
  const previousThirdDependency = computation.thirdDependency;
  const reusableDependencySet = computation.dependencySet;
  const hasStableSet = previousDependencies instanceof Set;

  // Keep the previous Set attached while trying the ordered fast path. If the
  // first mismatch occurs, track() swaps in a separate current-run Set.
  if (!hasStableSet) {
    computation.dependencies = undefined;
    delete computation.secondDependency;
    delete computation.thirdDependency;
  }
  computation.dependencySet = undefined;

  // First execution has no stale edges to reconcile. Keep that common
  // construction path lean and simply return an unused Set buffer afterward.
  if (
    previousDependencies === undefined &&
    previousSecondDependency === undefined &&
    previousThirdDependency === undefined
  ) {
    // The computation already owns the fields needed for a first-run context.
    // Reuse it rather than allocating a short-lived ExecutionContext per node.
    const execution = computation as Computation & ExecutionContext;
    execution.computation = computation;
    execution.runID = ++computation.runID;
    execution.dependencySet = reusableDependencySet;

    // dependencySet is already the Computation's own buffer, so no transfer is
    // needed when the initial execution completes.
    return runInExecutionContext(execution, callback, ownerScopeEstablished);
  }

  const execution: ExecutionContext = {
    computation,
    runID: ++computation.runID,
    previousDependencies,
    previousSecondDependency,
    previousThirdDependency,
    dependencySet: reusableDependencySet,
    ...(hasStableSet
      ? {
          stableDependencies: previousDependencies as Set<Source>,
          stableDependencyIterator: (previousDependencies as Set<Source>).values(),
          stableDependencyCount: 0,
        }
      : {}),
  };

  return runInExecutionContext(execution, currentExecution => {
    try {
      return callback(currentExecution);
    } finally {
      reconcileDependencies(currentExecution);
    }
  }, ownerScopeEstablished);
}

/** Resume one generator step without clearing dependencies or changing runID. */
export function resumeExecution<T>(
  execution: ExecutionContext,
  callback: () => T,
): T {
  try {
    return runInExecutionContext(execution, callback);
  } finally {
    flush();
  }
}

export function runComputation(computation: Computation): void {
  if (computation.disposed) return;

  let failed = false;
  try {
    computation.run();
  } catch (cause) {
    failed = true;
    throw cause;
  } finally {
    // Most initial computed evaluations enqueue no downstream work. Skip the
    // scheduler entry entirely when all three queues are empty.
    if (
      derivedQueue.pending !== 0 ||
      renderQueue.pending !== 0 ||
      effectQueue.pending !== 0
    ) {
      if (!failed) flush();
      else {
        try {
          flush();
        } catch {
          // Preserve the computation error.
        }
      }
    }
  }
}

function runComputationInContext(this: Computation): void {
  runWithOwnerIfNeeded(this, this.callback);
}

/** Shared invalidator for computed nodes; avoids a per-computed closure. */
export function invalidateComputed(this: Computation): void {
  if (this.dirty || this.disposed) return;
  this.dirty = true;
  this.run();
}

function runInParentOwnerContext(this: Computation): void {
  runWithOwnerIfNeeded(this.parent ?? this, this.callback);
}

function runInNullOwnerContext(this: Computation): void {
  runWithComputedOwnerExecution(this.callback, this);
}

function disposeComputationGraph(owner: Owner): void {
  const computation = owner as Computation;
  // Owner.disposed is set before this graph hook by disposeOwnerInternal.
  const onDispose = computation.onDispose;

  // Synchronous computations never materialize this optional callback. Avoid
  // creating an own `onDispose: undefined` slot when there is nothing to cancel.
  if (onDispose) {
    computation.onDispose = undefined;
    // The disposed flag already invalidates synchronous executions. Async
    // nodes additionally advance runID before their cancellation continuation.
    computation.runID++;
  }

  if (computation.queued !== undefined) {
    removeQueuedComputation(computation);
  }

  const dependencies = computation.dependencies;
  const secondDependency = computation.secondDependency;
  const thirdDependency = computation.thirdDependency;

  // Synchronous computations with up to three inline dependencies have no
  // store-unobserved hook or async cancellation to run. Remove their edges
  // directly instead of routing this common teardown shape through cleanup().
  if (!onDispose && !(dependencies instanceof Set)) {
    if (dependencies) {
      removeObserver(dependencies, computation);
      if (dependencies.storeTarget !== undefined) {
        releaseIfUnobservedStoreSource(dependencies, false);
      }
    }
    if (secondDependency) {
      removeObserver(secondDependency, computation);
      if (secondDependency.storeTarget !== undefined) {
        releaseIfUnobservedStoreSource(secondDependency, false);
      }
    }
    if (thirdDependency) {
      removeObserver(thirdDependency, computation);
      if (thirdDependency.storeTarget !== undefined) {
        releaseIfUnobservedStoreSource(thirdDependency, false);
      }
    }
    computation.dependencies = undefined;
    if (secondDependency !== undefined) delete computation.secondDependency;
    if (thirdDependency !== undefined) delete computation.thirdDependency;
    computation.dependencySet = undefined;
    computation.callback = DISPOSED_COMPUTATION_CALLBACK;
    return;
  }

  try {
    onDispose?.();
  } finally {
    try {
      cleanup(computation);
    } finally {
      // Released computations can outlive their Owner through a retained stop
      // handle. Drop the user callback so it cannot retain the rendered tree.
      computation.callback = DISPOSED_COMPUTATION_CALLBACK;
      computation.dependencySet = undefined;
    }
  }
}

function disposeComputation(this: Computation): void {
  // The computation is a real child in the lifecycle tree. Normal Owner
  // disposal detaches it from its parent's child list.
  disposeOwner(this);
}

export function createComputation(
  callback: () => void,
  priority: 0 | 1 | 2,
  owner: Owner | undefined,
  asSource: true,
  attachToOwner?: boolean,
  runInParentOwner?: boolean,
  runInNullOwner?: boolean,
): Computation & Source;
export function createComputation(
  callback: () => void,
  priority?: 0 | 1 | 2,
  owner?: Owner,
  asSource?: false,
  attachToOwner?: boolean,
  runInParentOwner?: boolean,
  runInNullOwner?: boolean,
): Computation;
export function createComputation(
  callback: () => void,
  priority: 0 | 1 | 2 = 2,
  owner?: Owner,
  asSource = false,
  attachToOwner = true,
  runInParentOwner = false,
  runInNullOwner = false,
): Computation | (Computation & Source) {
  const parent = owner ?? getOwner();
  if (parent?.disposed) {
    throw new Error("[Vynn] Cannot create a computation under a disposed Owner.");
  }

  // Parent-owned effects are the common non-Source computation shape.
  // Reuse their lifecycle methods from one prototype instead of storing four
  // identical function references on every effect node.
  if (!asSource && attachToOwner && runInParentOwner && !runInNullOwner) {
    const computation = new ParentOwnedComputationNode(
      callback,
      priority,
      parent ?? null,
    );

    if (parent) {
      const children = parent.children ?? (parent.children = []);
      if (!parent.hasLifecycleWork) parent.hasLifecycleWork = true;
      children.push(computation);
    }

    return computation;
  }

  const computation: Computation = {
    parent,
    disposeGraph: disposeComputationGraph,
    callback,
    run: runInNullOwner
      ? runInNullOwnerContext
      : runInParentOwner
      ? runInParentOwnerContext
      : runComputationInContext,
    invalidate: asSource
      ? invalidateComputed
      : runInNullOwner
      ? runInNullOwnerContext
      : runInParentOwner
      ? runInParentOwnerContext
      : runComputationInContext,
    running: false,
    runID: 0,
    priority,
    dispose: disposeComputation,
  };

  // One object represents both the reactive computation and its lifecycle
  // position. No wrapper Owner or secondary cleanup entry is needed.
  if (parent && attachToOwner) {
    const children = parent.children ?? (parent.children = []);
    if (!parent.hasLifecycleWork) parent.hasLifecycleWork = true;
    children.push(computation);
  }

  // Most graph computations never act as Sources. Computed values can opt in
  // so their own identity also represents the value notification edge.
  if (asSource) {
    // Observer slots are installed only when the first consumer subscribes.
    return computation as Computation & Source;
  }

  return computation;
}

/**
 * Parent-owned effects and lifecycle computations share their graph methods.
 * They are not Sources, so their instance only needs compact execution state
 * and the callback; lifecycle functions remain on the prototype.
 */
class ParentOwnedComputationNode implements Computation {
  declare disposeGraph: (owner: Owner) => void;
  declare run: () => void;
  declare invalidate: () => void;
  declare dispose: () => void;
  parent: Owner | null;
  callback: () => void;
  running: boolean;
  runID: number;
  priority: 0 | 1 | 2;

  constructor(
    callback: () => void,
    priority: 0 | 1 | 2,
    parent: Owner | null,
  ) {
    this.parent = parent;
    this.callback = callback;
    this.running = false;
    this.runID = 0;
    this.priority = priority;
  }
}

Object.defineProperties(ParentOwnedComputationNode.prototype, {
  disposeGraph: {
    value: disposeComputationGraph,
    writable: true,
    configurable: true,
  },
  run: {
    value: runInParentOwnerContext,
    writable: true,
    configurable: true,
  },
  invalidate: {
    value: runInParentOwnerContext,
    writable: true,
    configurable: true,
  },
  dispose: {
    value: disposeComputation,
    writable: true,
    configurable: true,
  },
});

/**
 * Construct the fixed graph shape used by computed values without routing
 * through the configurable computation factory. A computed is always a
 * priority-0 Source, executes in a null Owner context, and is attached to the
 * Owner captured by $computed().
 */
class ComputedComputationNode implements Computation, Source {
  declare parent: Owner | null;
  declare firstObserver?: Computation;
  declare secondObserver?: Computation;
  declare observers?: Computation[];
  declare storeTarget?: object;
  declare storeKey?: unknown;
  declare disposeGraph: (owner: Owner) => void;
  declare run: () => void;
  declare invalidate: () => void;
  declare dispose: () => void;
  callback: () => void;
  running: boolean;
  runID: number;
  declare priority: 0;

  constructor(callback: () => void, owner: Owner | null) {
    this.parent = owner;
    this.callback = callback;
    this.running = false;
    this.runID = 0;
  }
}

// Computed nodes share their graph/lifecycle methods through one prototype.
// Keeping these four function references off every instance reduces node size.
Object.defineProperties(ComputedComputationNode.prototype, {
  disposeGraph: { value: disposeComputationGraph, writable: true, configurable: true },
  run: { value: runInNullOwnerContext, writable: true, configurable: true },
  invalidate: { value: invalidateComputed, writable: true, configurable: true },
  dispose: { value: disposeComputation, writable: true, configurable: true },
  // All computed nodes always use the derived queue. Keep this constant off
  // every instance instead of storing an identical own property.
  priority: { value: 0, writable: true, configurable: true },

  // Common synchronous-computed defaults live on the shared prototype. The
  // instance only receives own slots when a run changes these values.
  lazyGetter: { value: false, writable: true, configurable: true },
  computedValue: { value: undefined, writable: true, configurable: true },
  hasValue: { value: false, writable: true, configurable: true },
  pending: { value: false, writable: true, configurable: true },
  hasError: { value: false, writable: true, configurable: true },
  version: { value: 0, writable: true, configurable: true },
  hydrationProbeComplete: { value: true, writable: true, configurable: true },
  dirty: { value: true, writable: true, configurable: true },
});

export function createComputedComputation(
  callback: () => void,
  owner: Owner | null,
  ownerValidated = false,
): Computation & Source {
  if (!ownerValidated && owner?.disposed) {
    throw new Error("[Vynn] Cannot create a computation under a disposed Owner.");
  }

  const computation = new ComputedComputationNode(callback, owner);
  if (owner) {
    const children = owner.children;
    if (children) {
      // An existing child list always implies lifecycle work was marked when
      // it was first created. Appending siblings needs only the array push.
      children.push(computation);
    } else {
      owner.children = [computation];
      owner.hasLifecycleWork = true;
    }
  }

  return computation;
}

/**
 * Dispose a homogeneous run of synchronous computed siblings without routing
 * every node through the general Owner teardown function.
 *
 * The helper stops at the first node that needs full lifecycle handling. The
 * Owner loop can then resume from the beginning and safely skip the prefix
 * already released here. This keeps the common homogeneous path to one pass
 * without partially consuming an exceptional node.
 */
function clearDisposedObserverParentMarkers(sources: Source[] | undefined): void {
  if (!sources) return;
  for (const source of sources) delete source.observerParent;
}

export function disposeComputedComputationChildren(
  children: readonly Owner[],
  parent: Owner,
  onError: (error: unknown) => void,
): boolean {
  if (parent.disposing !== true) return false;

  let detachedObserverSources: Source[] | undefined;
  let detachedStoreSources: Set<Source> | undefined;

  const finish = (): void => {
    clearDisposedObserverParentMarkers(detachedObserverSources);

    if (detachedStoreSources) {
      for (const source of detachedStoreSources) {
        releaseIfUnobservedStoreSource(source, false);
      }
    }
  };

  for (let index = 0; index < children.length; index++) {
    const child = children[index]!;
    if (child.disposed) continue;

    // Rows commonly contain lightweight parent-owned render effects rather
    // than computed values. They share the same graph teardown shape and can
    // use this batch path when they have no cleanup, queue, or nested lifecycle
    // work of their own.
    if (
      (!(child instanceof ComputedComputationNode) &&
        !(child instanceof ParentOwnedComputationNode)) ||
      child.parent !== parent ||
      (child as Owner).hasLifecycleWork === true
    ) {
      finish();
      return false;
    }

    const computation = child as Computation;
    const dependencies = computation.dependencies;
    if (
      computation.onDispose !== undefined ||
      computation.queued !== undefined ||
      computation.secondDependency !== undefined ||
      computation.thirdDependency !== undefined ||
      dependencies instanceof Set
    ) {
      finish();
      return false;
    }

    (child as Owner).disposed = true;
    if (dependencies) {
      if (dependencies.observerParent === parent) {
        // Every observer in this source array belongs to the disposing Owner.
        // Detach the entire group once, then release a store source only once
        // after the sibling pass has detached all of its subscriptions.
        if (dependencies.observers !== undefined) {
          (detachedObserverSources ??= []).push(dependencies);
          if (dependencies.storeTarget !== undefined) {
            (detachedStoreSources ??= new Set()).add(dependencies);
          }
          dependencies.observers = undefined;
          delete dependencies.firstObserver;
          delete dependencies.secondObserver;
        }
      } else {
        try {
          removeObserver(dependencies, computation);
        } catch (error) {
          // Preserve Owner disposal's error aggregation for mixed-owner groups.
          onError(error);
        }

        if (dependencies.storeTarget !== undefined) {
          releaseIfUnobservedStoreSource(dependencies, false);
        }
      }
    }

    computation.dependencies = undefined;
    computation.dependencySet = undefined;
    computation.callback = DISPOSED_COMPUTATION_CALLBACK;
    child.parent = null;
  }

  finish();
  return true;
}

export function isPromiseLike<T>(value: unknown): value is PromiseLike<T> {
  return !!value &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function";
}


/** Returns whether a computation currently tracks a source. */
export function hasDependency(computation: Computation, source: Source): boolean {
  const dependencies = computation.dependencies;
  return dependencies === source ||
    computation.secondDependency === source ||
    computation.thirdDependency === source ||
    (dependencies instanceof Set && dependencies.has(source));
}
