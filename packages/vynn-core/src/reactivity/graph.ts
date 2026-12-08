import { getRuntimeContext, runWithRuntimeContext } from "../runtime/context";

export type Source = {
  subscribers: Computation | null;
  secondSubscriber: Computation | null;
  observers?: Set<Computation>;
  storeTarget?: object;
  storeKey?: unknown;
  transactions?: Set<ReactiveTransaction>;
};

type DependencySet = Source | Set<Source> | undefined;

export type Computation = {
  /** All currently subscribed sources, retained across failed or pending runs. */
  dependencies: DependencySet;
  /** Sources visited by the active or most recently completed generation. */
  trackingDependencies: DependencySet;
  dependencyGeneration: number;
  callback: (() => void) | undefined;
  runtimeContext: ReturnType<typeof getRuntimeContext> | undefined;
  run: () => void;
  invalidate: () => void;
  dispose: () => void;
  disposed: boolean;
  graphDisposed: boolean;
  running: boolean;
  runID: number;
  priority: 0 | 1 | 2;
  height: number;
  queuedPriority: -1 | 0 | 1 | 2;
  queuedHeight: number;
  nextQueued: Computation | null;
  previousQueued: Computation | null;
  transactions?: Set<ReactiveTransaction>;
  pendingRunID?: number;
};

/** State stored directly on a computed graph node. */
export type ComputedNodeState = {
  currentValue: unknown;
  hasValue: boolean;
  pending: boolean;
  pendingPromise: Promise<unknown> | undefined;
  error: unknown;
  hasError: boolean;
  version: number;
  dirty: boolean;
};

/** A derived computation whose node also serves as its output source. */
export type ComputedNode = Source & Computation & ComputedNodeState;

export type ExecutionContext = {
  computation: Computation;
  runID: number;
  dependencyGeneration: number;
  deferredDependencyCommit: boolean;
  runtimeContext: ReturnType<typeof getRuntimeContext>;
};

/** A graph-owned hold opened by an action and kept alive by async derivations. */
export type ReactiveTransaction = {
  open: boolean;
  pending: number;
  closed: boolean;
  computations: Set<Computation>;
  sources: Set<Source>;
  pendingRuns: Map<Computation, number>;
  heldEffects: Set<Computation>;
};

let active: ExecutionContext | undefined;
let activeReactiveTransaction: ReactiveTransaction | undefined;
let batchDepth = 0;
let executionDepth = 0;
let flushing = false;

export function createReactiveTransaction(): ReactiveTransaction {
  return {
    open: true,
    pending: 0,
    closed: false,
    computations: new Set(),
    sources: new Set(),
    pendingRuns: new Map(),
    heldEffects: new Set(),
  };
}

export function withReactiveTransaction<T>(
  transaction: ReactiveTransaction,
  callback: () => T,
): T {
  // A parent action can fail while a yielded nested action is still running.
  // The child may finish its generator, but its already-closed root transaction
  // no longer participates in graph scheduling.
  if (transaction.closed) return callback();

  const previous = activeReactiveTransaction;
  activeReactiveTransaction = transaction;
  try {
    return callback();
  } finally {
    activeReactiveTransaction = previous;
  }
}

function releaseReactiveTransaction(transaction: ReactiveTransaction): void {
  if (
    transaction.closed ||
    transaction.open ||
    transaction.pending !== 0
  ) {
    return;
  }

  transaction.closed = true;
  for (const computation of transaction.computations) {
    computation.transactions?.delete(transaction);
  }
  for (const source of transaction.sources) {
    source.transactions?.delete(transaction);
  }

  const held = [...transaction.heldEffects];
  transaction.heldEffects.clear();
  transaction.pendingRuns.clear();

  for (const computation of held) {
    if (!computation.disposed) enqueueComputation(computation);
  }

  flush();
  scheduleEffectFlush();
}

/** Closes the action's body window. Async graph work may keep the hold alive. */
export function completeReactiveTransaction(transaction: ReactiveTransaction): void {
  if (transaction.closed) return;
  transaction.open = false;
  releaseReactiveTransaction(transaction);
}

function associateComputationWithTransaction(
  computation: Computation,
  transaction: ReactiveTransaction,
): void {
  if (transaction.closed || computation.disposed) return;

  const transactions = computation.transactions ??= new Set();
  if (transactions.has(transaction)) return;

  transactions.add(transaction);
  transaction.computations.add(computation);

  if (computation.pendingRunID !== undefined) {
    registerPendingTransactionRun(computation, transaction, computation.pendingRunID);
  }
}

function associateSourceWithTransaction(
  source: Source,
  transaction: ReactiveTransaction,
): void {
  if (transaction.closed) return;

  const transactions = source.transactions ??= new Set();
  if (transactions.has(transaction)) return;

  transactions.add(transaction);
  transaction.sources.add(source);
}

function registerPendingTransactionRun(
  computation: Computation,
  transaction: ReactiveTransaction,
  runID: number,
): void {
  if (transaction.closed) return;

  if (!transaction.pendingRuns.has(computation)) {
    transaction.pending++;
  }
  transaction.pendingRuns.set(computation, runID);
}

function schedulePendingTransactionRunRelease(
  computation: Computation,
  runID: number,
): void {
  const transactions = computation.transactions;
  if (!transactions?.size) return;

  for (const transaction of transactions) {
    if (transaction.pendingRuns.get(computation) !== runID) continue;

    queueMicrotask(() => {
      if (transaction.closed || transaction.pendingRuns.get(computation) !== runID) {
        return;
      }

      transaction.pendingRuns.delete(computation);
      transaction.pending = Math.max(0, transaction.pending - 1);
      releaseReactiveTransaction(transaction);
    });
  }
}

function registerPendingTransactions(computation: Computation, runID: number): void {
  computation.pendingRunID = runID;
  for (const transaction of computation.transactions ?? []) {
    registerPendingTransactionRun(computation, transaction, runID);
  }
}

function shouldHoldComputation(computation: Computation): boolean {
  if (computation.priority === 0) return false;

  for (const transaction of computation.transactions ?? []) {
    if (transaction.closed || (!transaction.open && transaction.pending === 0)) continue;
    transaction.heldEffects.add(computation);
    return true;
  }
  return false;
}

type QueuePriority = 0 | 1 | 2;
type QueueBucket = {
  head: Computation | null;
  tail: Computation | null;
};
type ComputationQueue = {
  buckets: Array<QueueBucket | undefined>;
  minimumHeight: number;
  maximumHeight: number;
  size: number;
};

function createComputationQueue(): ComputationQueue {
  return {
    buckets: [],
    minimumHeight: 0,
    maximumHeight: -1,
    size: 0,
  };
}

const derivedQueue = createComputationQueue();
const renderQueue = createComputationQueue();
const effectQueue = createComputationQueue();
const unobservedStoreSources = new Set<Source>();
let sourceUnobservedHandler: ((source: Source) => void) | undefined;

const noop = (): void => {};

export function setSourceUnobservedHandler(
  handler: (source: Source) => void,
): void {
  sourceUnobservedHandler = handler;
}

function flushUnobservedStoreSources(): void {
  if (unobservedStoreSources.size === 0) return;

  for (const source of unobservedStoreSources) {
    if (
      source.subscribers === null &&
      source.secondSubscriber === null &&
      source.observers === undefined
    ) {
      sourceUnobservedHandler?.(source);
    }
  }

  unobservedStoreSources.clear();
}

export function node(storeTarget?: object, storeKey?: unknown): Source {
  return storeTarget === undefined
    ? { subscribers: null, secondSubscriber: null }
    : { subscribers: null, secondSubscriber: null, storeTarget, storeKey };
}

function getActiveExecution(): ExecutionContext | undefined {
  return active;
}

export function isTracking(): boolean {
  const execution = getActiveExecution();
  return !!execution &&
    !execution.computation.disposed &&
    execution.computation.runID === execution.runID;
}

/**
 * Reactive getters are derivations. Creating another reactive primitive from
 * one would make resource lifetime and identity depend on evaluation order.
 */
export function assertNotInComputedGetter(primitive: string): void {
  const execution = getActiveExecution();
  if (
    execution &&
    !execution.computation.disposed &&
    execution.computation.runID === execution.runID &&
    execution.computation.priority === 0
  ) {
    throw new Error(
      `[vynn]: ${primitive}() cannot be created inside a $computed getter. Create it outside the getter and read its value instead.`,
    );
  }
}

function hasSource(dependencies: DependencySet, source: Source): boolean {
  return dependencies === source ||
    (dependencies instanceof Set && dependencies.has(source));
}

function addSource(dependencies: DependencySet, source: Source): DependencySet {
  if (dependencies === undefined) return source;
  if (dependencies === source) return dependencies;
  if (dependencies instanceof Set) {
    dependencies.add(source);
    return dependencies;
  }
  return new Set([dependencies, source]);
}

function mergeSources(previous: DependencySet, next: DependencySet): DependencySet {
  if (next === undefined || previous === next) return previous;
  if (previous === undefined) return next;

  if (previous instanceof Set) {
    if (next instanceof Set) {
      for (const source of next) previous.add(source);
    } else {
      previous.add(next);
    }
    return previous;
  }

  if (next instanceof Set) {
    next.add(previous);
    return next;
  }

  return new Set([previous, next]);
}

function forEachSource(
  dependencies: DependencySet,
  callback: (source: Source) => void,
): void {
  if (dependencies instanceof Set) {
    for (const source of dependencies) callback(source);
  } else if (dependencies) {
    callback(dependencies);
  }
}

function forEachObserver(
  source: Source,
  callback: (computation: Computation) => void,
): void {
  const observers = source.observers;
  if (observers) {
    for (const observer of observers) callback(observer);
    return;
  }

  const first = source.subscribers;
  const second = source.secondSubscriber;
  if (first) callback(first);
  if (second) callback(second);
}

function addObserver(source: Source, computation: Computation): void {
  const observers = source.observers;
  if (observers) {
    observers.add(computation);
    return;
  }

  if (source.subscribers === computation || source.secondSubscriber === computation) {
    return;
  }

  if (!source.subscribers) {
    source.subscribers = computation;
    return;
  }

  if (!source.secondSubscriber) {
    source.secondSubscriber = computation;
    return;
  }

  source.observers = new Set([
    source.subscribers,
    source.secondSubscriber,
    computation,
  ]);
  source.subscribers = null;
  source.secondSubscriber = null;
}

function removeObserver(source: Source, computation: Computation): void {
  const observers = source.observers;
  if (observers) {
    observers.delete(computation);

    if (observers.size <= 2) {
      const remaining = observers.values();
      source.subscribers = remaining.next().value ?? null;
      source.secondSubscriber = remaining.next().value ?? null;
      source.observers = undefined;
    }
    return;
  }

  if (source.subscribers === computation) {
    source.subscribers = source.secondSubscriber;
    source.secondSubscriber = null;
  } else if (source.secondSubscriber === computation) {
    source.secondSubscriber = null;
  }
}

export function track(source: Source): void {
  const execution = getActiveExecution();
  if (
    !execution ||
    execution.computation.disposed ||
    execution.computation.runID !== execution.runID
  ) {
    return;
  }

  const computation = execution.computation;
  for (const transaction of source.transactions ?? []) {
    associateComputationWithTransaction(computation, transaction);
  }

  const tracked = computation.trackingDependencies;
  if (hasSource(tracked, source)) return;

  computation.trackingDependencies = addSource(tracked, source);

  // Keep prior dependencies subscribed until this generation commits. Failed
  // and pending computations retain their retry dependencies without a link
  // object for every tracked source.
  if (!hasSource(computation.dependencies, source)) {
    addObserver(source, computation);
  }
}

function getQueue(priority: QueuePriority): ComputationQueue {
  return priority === 0
    ? derivedQueue
    : priority === 1
      ? renderQueue
      : effectQueue;
}

/** Unlinks an already-queued computation in O(1). */
function removeQueuedComputation(computation: Computation): void {
  const priority = computation.queuedPriority;
  if (priority === -1) return;

  const queue = getQueue(priority);
  const height = computation.queuedHeight;
  const bucket = queue.buckets[height];
  if (!bucket) {
    throw new Error("[vynn]: Reactive scheduler queue bookkeeping is inconsistent.");
  }

  const previous = computation.previousQueued;
  const next = computation.nextQueued;

  if (previous) previous.nextQueued = next;
  else bucket.head = next;

  if (next) next.previousQueued = previous;
  else bucket.tail = previous;

  computation.previousQueued = null;
  computation.nextQueued = null;
  computation.queuedPriority = -1;
  computation.queuedHeight = -1;
  queue.size--;

  if (!bucket.head) {
    queue.buckets[height] = undefined;

    if (height === queue.maximumHeight) {
      while (
        queue.maximumHeight >= 0 &&
        queue.buckets[queue.maximumHeight] === undefined
      ) {
        queue.maximumHeight--;
      }
    }
  }

  if (queue.size === 0) {
    queue.buckets.length = 0;
    queue.minimumHeight = 0;
    queue.maximumHeight = -1;
  }
}

/** Inserts work into the FIFO bucket for its graph height in O(1). */
function enqueueComputation(computation: Computation): void {
  if (computation.disposed) return;

  const priority = computation.priority;
  if (
    computation.queuedPriority === priority &&
    computation.queuedHeight === computation.height
  ) {
    return;
  }

  if (computation.queuedPriority !== -1) {
    removeQueuedComputation(computation);
  }

  const queue = getQueue(priority);
  const height = computation.height;
  let bucket = queue.buckets[height];

  if (!bucket) {
    bucket = { head: null, tail: null };
    queue.buckets[height] = bucket;
  }

  const tail = bucket.tail;
  computation.previousQueued = tail;
  computation.nextQueued = null;
  computation.queuedPriority = priority;
  computation.queuedHeight = height;

  if (tail) tail.nextQueued = computation;
  else bucket.head = computation;
  bucket.tail = computation;

  if (queue.size === 0) {
    queue.minimumHeight = height;
    queue.maximumHeight = height;
  } else {
    if (height < queue.minimumHeight) queue.minimumHeight = height;
    if (height > queue.maximumHeight) queue.maximumHeight = height;
  }

  queue.size++;
}

/** Removes and returns the lowest-height computation in a priority queue. */
function takeNext(queue: ComputationQueue): Computation | undefined {
  if (queue.size === 0) return undefined;

  while (
    queue.minimumHeight <= queue.maximumHeight &&
    queue.buckets[queue.minimumHeight] === undefined
  ) {
    queue.minimumHeight++;
  }

  const bucket = queue.buckets[queue.minimumHeight];
  if (!bucket?.head) {
    throw new Error("[vynn]: Reactive scheduler could not find queued work.");
  }

  const computation = bucket.head;
  removeQueuedComputation(computation);
  return computation;
}

function repositionQueuedComputation(computation: Computation): void {
  if (computation.queuedPriority === -1) return;
  removeQueuedComputation(computation);
  enqueueComputation(computation);
}

let effectFlushQueued = false;

function scheduleEffectFlush(): void {
  if (effectFlushQueued || effectQueue.size === 0) return;
  effectFlushQueued = true;
  queueMicrotask(flushEffects);
}

function takeNextSynchronous(): Computation | undefined {
  return takeNext(derivedQueue) ?? takeNext(renderQueue);
}

function flushSynchronous(): void {
  if (flushing || batchDepth > 0 || executionDepth > 0) return;

  flushing = true;
  let failure: unknown;
  let failed = false;

  try {
    let computation: Computation | undefined;
    while ((computation = takeNextSynchronous())) {
      if (computation.disposed) continue;
      if (shouldHoldComputation(computation)) continue;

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

  scheduleEffectFlush();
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
        if (shouldHoldComputation(synchronous)) continue;
        try {
          synchronous.invalidate();
        } catch (cause) {
          if (!failed) {
            failure = cause;
            failed = true;
          }
        }
      }

      const effect = takeNext(effectQueue);
      if (!effect) break;
      if (effect.disposed) continue;
      if (shouldHoldComputation(effect)) continue;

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

function releaseUnobservedSource(
  source: Source,
  deferStoreSources: boolean,
): void {
  if (
    source.storeTarget === undefined ||
    source.subscribers !== null ||
    source.secondSubscriber !== null ||
    source.observers !== undefined
  ) {
    return;
  }

  if (deferStoreSources) unobservedStoreSources.add(source);
  else sourceUnobservedHandler?.(source);
}

function unlinkDependency(
  source: Source,
  computation: Computation,
  deferStoreSources: boolean,
): void {
  removeObserver(source, computation);
  releaseUnobservedSource(source, deferStoreSources);
}

function calculateComputationHeight(computation: Computation): number {
  let height = 0;

  const updateFrom = (dependencies: DependencySet): void => {
    forEachSource(dependencies, source => {
      const sourceHeight = (source as Source & { height?: number }).height;
      if (sourceHeight !== undefined && sourceHeight + 1 > height) {
        height = sourceHeight + 1;
      }
    });
  };

  updateFrom(computation.dependencies);
  updateFrom(computation.trackingDependencies);

  return height;
}

/**
 * Recalculates height after dependency commits and propagates changes through
 * computed subscribers. The worklist is only allocated when a height changes.
 */
function updateComputationHeights(start: Computation): void {
  // Most recomputations keep the same height. Avoid allocating a worklist and
  // deduplication Set unless this node actually changes the graph topology.
  if (calculateComputationHeight(start) === start.height) return;

  const pending: Computation[] = [start];
  const queued = new Set<Computation>([start]);
  let index = 0;

  while (index < pending.length) {
    const computation = pending[index++];
    queued.delete(computation);

    const nextHeight = calculateComputationHeight(computation);
    if (nextHeight === computation.height) continue;

    computation.height = nextHeight;
    repositionQueuedComputation(computation);

    forEachObserver(computation as ComputedNode, dependent => {
      if (!queued.has(dependent)) {
        queued.add(dependent);
        pending.push(dependent);
      }
    });
  }
}

/** Refresh scheduling heights while an externally-managed execution is still open. */
export function refreshComputationHeight(computation: Computation): void {
  if (!computation.disposed) updateComputationHeights(computation);
}

function finishDependencyExecution(
  computation: Computation,
  generation: number,
  successful: boolean,
): void {
  if (
    computation.disposed ||
    computation.dependencyGeneration !== generation
  ) {
    return;
  }

  const previous = computation.dependencies;
  const current = computation.trackingDependencies;

  if (successful) {
    forEachSource(previous, source => {
      if (!hasSource(current, source)) {
        unlinkDependency(source, computation, true);
      }
    });
    computation.dependencies = current;
    updateComputationHeights(computation);
    if (executionDepth === 0) flushUnobservedStoreSources();
  } else {
    // Keep the union subscribed for retry safety, but use only the current
    // generation's set for hasDependency() checks.
    computation.dependencies = mergeSources(previous, current);
  }
}

/** Keeps the prior dependency tail until an externally-managed async pass settles. */
export function deferDependencyCommit(execution: ExecutionContext): void {
  const { computation, dependencyGeneration } = execution;
  if (computation.disposed || computation.dependencyGeneration !== dependencyGeneration) {
    return;
  }

  execution.deferredDependencyCommit = true;
}

/** Completes a dependency pass managed by a caller rather than its return value. */
export function settleDependencyCommit(
  execution: ExecutionContext,
  successful: boolean,
): void {
  finishDependencyExecution(
    execution.computation,
    execution.dependencyGeneration,
    successful,
  );
}

export function notify(source: Source): void {
  if (activeReactiveTransaction) {
    associateSourceWithTransaction(source, activeReactiveTransaction);
  }

  const transactions = source.transactions;
  if (transactions?.size) {
    for (const transaction of transactions) {
      forEachObserver(source, computation => {
        associateComputationWithTransaction(computation, transaction);
        enqueueComputation(computation);
      });
    }
  } else {
    forEachObserver(source, enqueueComputation);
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

export function untrack<T>(callback: () => T): T {
  const previous = active;
  active = undefined;

  try {
    return callback();
  } finally {
    active = previous;
  }
}

export function cleanup(computation: Computation, deferStoreSources = false): void {
  const dependencies = mergeSources(
    computation.dependencies,
    computation.trackingDependencies,
  );

  forEachSource(dependencies, source => {
    unlinkDependency(source, computation, deferStoreSources);
  });

  computation.dependencies = undefined;
  computation.trackingDependencies = undefined;
}

function runInExecutionContext<T>(
  execution: ExecutionContext,
  callback: () => T,
): T {
  const { computation } = execution;
  const previous = active;
  const previousRunning = computation.running;
  active = execution;
  computation.running = true;
  executionDepth++;

  try {
    return runWithRuntimeContext(execution.runtimeContext, callback);
  } finally {
    active = previous;
    computation.running = previousRunning;
    executionDepth--;
    if (executionDepth === 0) flushUnobservedStoreSources();
  }
}

export function execute<T>(
  computation: Computation,
  callback: (execution: ExecutionContext) => T,
): T {
  if (computation.disposed) {
    throw new Error("Cannot execute a disposed reactive computation.");
  }
  if (computation.running) {
    throw new Error("Reactive cycle detected while executing a computation.");
  }

  const runtimeContext = computation.runtimeContext;
  if (!runtimeContext) {
    throw new Error("Cannot execute a disposed reactive computation.");
  }

  const previousRunID = computation.pendingRunID;
  const dependencyGeneration = ++computation.dependencyGeneration;
  const runID = ++computation.runID;
  if (previousRunID !== undefined) {
    schedulePendingTransactionRunRelease(computation, previousRunID);
  }
  const execution: ExecutionContext = {
    computation,
    runID,
    dependencyGeneration,
    deferredDependencyCommit: false,
    runtimeContext,
  };

  // A failed or pending prior pass may still own subscriptions. Fold its
  // sources into the retained set before starting a new generation.
  computation.dependencies = mergeSources(
    computation.dependencies,
    computation.trackingDependencies,
  );
  computation.trackingDependencies = undefined;

  let result: T;

  try {
    result = runInExecutionContext(execution, () => callback(execution));
  } catch (cause) {
    finishDependencyExecution(computation, dependencyGeneration, false);
    throw cause;
  }

  if (!execution.deferredDependencyCommit) {
    let asyncResult: boolean;

    try {
      asyncResult = isPromiseLike(result);
    } catch (cause) {
      finishDependencyExecution(computation, dependencyGeneration, false);
      throw cause;
    }

    if (asyncResult) {
      // Keep the old suffix linked while an asynchronous pass is in flight.
      // A newer generation owns the graph if this result is superseded.
      registerPendingTransactions(computation, runID);
      void Promise.resolve(result as PromiseLike<unknown>)
        .then(
          () => {
            finishDependencyExecution(computation, dependencyGeneration, true);
            schedulePendingTransactionRunRelease(computation, runID);
          },
          () => {
            finishDependencyExecution(computation, dependencyGeneration, false);
            schedulePendingTransactionRunRelease(computation, runID);
          },
        )
        .catch(cause => {
          queueMicrotask(() => {
            throw cause;
          });
        });
    } else {
      computation.pendingRunID = undefined;
      finishDependencyExecution(computation, dependencyGeneration, true);
    }
  }

  return result;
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

function runComputationInContext(this: Computation): void {
  const callback = this.callback;
  const runtimeContext = this.runtimeContext;
  if (!callback || !runtimeContext) return;
  runWithRuntimeContext(runtimeContext, callback);
}

function disposeComputation(this: Computation): void {
  if (this.graphDisposed) return;
  this.graphDisposed = true;
  this.disposed = true;
  this.runID++;
  if (this.pendingRunID !== undefined) {
    schedulePendingTransactionRunRelease(this, this.pendingRunID);
    this.pendingRunID = undefined;
  }
  removeQueuedComputation(this);
  cleanup(this);

  // A downstream observer may keep a computed node alive after its owner is
  // disposed. Release closures and execution state that are no longer needed.
  this.callback = undefined;
  this.runtimeContext = undefined;
  this.run = noop;
  this.invalidate = noop;
  this.dispose = noop;
}

export function createComputation(
  callback: () => void,
  priority: 0 | 1 | 2 = 2,
): Computation {
  return {
    dependencies: undefined,
    trackingDependencies: undefined,
    dependencyGeneration: 0,
    callback,
    runtimeContext: getRuntimeContext(),
    run: runComputationInContext,
    invalidate: runComputationInContext,
    disposed: false,
    graphDisposed: false,
    running: false,
    runID: 0,
    priority,
    height: 0,
    queuedPriority: -1,
    queuedHeight: -1,
    nextQueued: null,
    previousQueued: null,
    transactions: undefined,
    pendingRunID: undefined,
    dispose: disposeComputation,
  };
}

/** Creates a derived computation and its output source as a single object. */
export function createComputedNode(
  callback: () => void,
  priority: 0 | 1 | 2 = 0,
): ComputedNode {
  return {
    subscribers: null,
    secondSubscriber: null,
    dependencies: undefined,
    trackingDependencies: undefined,
    dependencyGeneration: 0,
    callback,
    runtimeContext: getRuntimeContext(),
    run: runComputationInContext,
    invalidate: runComputationInContext,
    disposed: false,
    graphDisposed: false,
    running: false,
    runID: 0,
    priority,
    height: 0,
    queuedPriority: -1,
    queuedHeight: -1,
    nextQueued: null,
    previousQueued: null,
    transactions: undefined,
    pendingRunID: undefined,
    currentValue: undefined,
    hasValue: false,
    pending: false,
    pendingPromise: undefined,
    error: undefined,
    hasError: false,
    version: 0,
    dirty: true,
    dispose: disposeComputation,
  };
}

export function isPromiseLike<T>(value: unknown): value is PromiseLike<T> {
  return !!value &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function";
}


/** Returns whether a computation currently tracks a source. */
export function hasDependency(computation: Computation, source: Source): boolean {
  return hasSource(computation.trackingDependencies, source);
}
