/**
 * Solid-inspired fine-grained source/observer graph.
 *
 * Dependencies use paired observer indexes rather than one heap-allocated
 * Link object per edge. Sources keep subscribers; computations keep their
 * Source or Set<Source> for dependency deduplication. Sources use inline
 * one- and two-observer storage, then arrays for high fan-out. Reverse indexes
 * are stored inline on a computation and promoted to a Map only when needed.
 *
 * This preserves the internal graph contract used by Vynn's state, computed,
 * store, effect, owner, and async-resource implementations.
 */

import { getRuntimeContext, runWithRuntimeContext } from "../runtime/context";

export type Source = {
  firstObserver: Computation | null;
  secondObserver: Computation | null;
  observers?: Computation[];
  storeTarget?: object;
  storeKey?: unknown;
};

export type SignalEquality<T> = false | ((previous: T, next: T) => boolean);

export type SignalNode<T = unknown> = Source & {
  value: T;
  equals: SignalEquality<T>;
};

export type ComputationPriority = 0 | 1 | 2;

export type Computation = {
  dependencies: Source | Set<Source> | undefined;
  callback: () => void;
  runtimeContext: ReturnType<typeof getRuntimeContext>;
  run: () => void;
  invalidate: () => void;
  dispose: () => void;
  disposed: boolean;
  running: boolean;
  runID: number;
  priority: ComputationPriority;

  // Most computations have at most one high-fan-out dependency. Keep that
  // reverse index inline and allocate a Map only for several such sources.
  observerIndexSource?: Source;
  observerIndex?: number;
  observerIndices?: Map<Source, number>;
};

export type ExecutionContext = {
  computation: Computation;
  runID: number;
};

type AsyncContextVariable<T> = {
  get(): T | undefined;
  run<R>(value: T | undefined, callback: () => R): R;
};

type AsyncContextRuntime = {
  Variable: new <T>() => AsyncContextVariable<T>;
};

const AsyncContextAPI = (globalThis as typeof globalThis & {
  AsyncContext?: AsyncContextRuntime;
}).AsyncContext;

const asyncExecutionContext = AsyncContextAPI
  ? new AsyncContextAPI.Variable<ExecutionContext | null>()
  : undefined;

let active: ExecutionContext | undefined;
let batchDepth = 0;
let executionDepth = 0;
let flushing = false;
let effectFlushQueued = false;

const derivedQueue = new Set<Computation>();
const renderQueue = new Set<Computation>();
const effectQueue = new Set<Computation>();
const unobservedStoreSources = new Set<Source>();

let sourceUnobservedHandler: ((source: Source) => void) | undefined;

export function setSourceUnobservedHandler(
  handler: (source: Source) => void,
): void {
  sourceUnobservedHandler = handler;
}

function flushUnobservedStoreSources(): void {
  if (unobservedStoreSources.size === 0) return;

  for (const source of unobservedStoreSources) {
    if (source.firstObserver === null && source.secondObserver === null && source.observers === undefined) {
      sourceUnobservedHandler?.(source);
    }
  }

  unobservedStoreSources.clear();
}

/** Creates a dependency source, optionally associated with a store property. */
export function node(storeTarget?: object, storeKey?: unknown): Source {
  return storeTarget === undefined
    ? {
        firstObserver: null,
        secondObserver: null,
      }
    : {
        firstObserver: null,
        secondObserver: null,
        storeTarget,
        storeKey,
      };
}

/** Creates a writable signal node for the new primitive implementations. */
export function createSignalNode<T>(
  value: T,
  equals: SignalEquality<T> = Object.is,
): SignalNode<T> {
  return { ...node(), value, equals };
}

/** Reads a signal and subscribes the active computation, when one exists. */
export function readSignal<T>(source: SignalNode<T>): T {
  track(source);
  return source.value;
}

/** Writes a signal and notifies subscribers when its value changes. */
export function writeSignal<T>(source: SignalNode<T>, next: T): T {
  const previous = source.value;
  if (source.equals !== false && source.equals(previous, next)) return previous;

  source.value = next;
  notify(source);
  return next;
}

function getActiveExecution(): ExecutionContext | undefined {
  const context = asyncExecutionContext?.get();
  return context === null ? undefined : context ?? active;
}

export function supportsAsyncTracking(): boolean {
  return asyncExecutionContext !== undefined;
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
      "[vynn]: " + primitive + "() cannot be created inside a $computed getter. Create it outside the getter and read its value instead.",
    );
  }
}

function setObserverIndex(
  computation: Computation,
  source: Source,
  index: number,
): void {
  const indices = computation.observerIndices;
  if (indices) {
    indices.set(source, index);
    return;
  }

  const indexedSource = computation.observerIndexSource;
  if (indexedSource === undefined || indexedSource === source) {
    computation.observerIndexSource = source;
    computation.observerIndex = index;
    return;
  }

  computation.observerIndices = new Map([
    [indexedSource, computation.observerIndex as number],
    [source, index],
  ]);
  computation.observerIndexSource = undefined;
  computation.observerIndex = undefined;
}

function getObserverIndex(
  computation: Computation,
  source: Source,
): number | undefined {
  if (computation.observerIndices) {
    return computation.observerIndices.get(source);
  }

  return computation.observerIndexSource === source
    ? computation.observerIndex
    : undefined;
}

function clearObserverIndex(computation: Computation, source: Source): void {
  const indices = computation.observerIndices;
  if (!indices) {
    if (computation.observerIndexSource === source) {
      computation.observerIndexSource = undefined;
      computation.observerIndex = undefined;
    }
    return;
  }

  indices.delete(source);

  if (indices.size === 0) {
    computation.observerIndices = undefined;
  } else if (indices.size === 1) {
    const remaining = indices.entries().next().value as [Source, number];
    computation.observerIndexSource = remaining[0];
    computation.observerIndex = remaining[1];
    computation.observerIndices = undefined;
  }
}

function addObserver(source: Source, computation: Computation): void {
  const observers = source.observers;

  if (observers) {
    const index = observers.length;
    observers.push(computation);
    setObserverIndex(computation, source, index);
  } else if (!source.firstObserver) {
    source.firstObserver = computation;
  } else if (!source.secondObserver) {
    source.secondObserver = computation;
  } else {
    const first = source.firstObserver;
    const second = source.secondObserver;

    source.observers = [first, second, computation];
    source.firstObserver = null;
    source.secondObserver = null;

    setObserverIndex(first, source, 0);
    setObserverIndex(second, source, 1);
    setObserverIndex(computation, source, 2);
  }
}

function removeObserver(source: Source, computation: Computation): void {
  const observers = source.observers;

  if (observers) {
    const index = getObserverIndex(computation, source);
    if (index === undefined) {
      throw new Error("[vynn]: Missing reverse observer index in reactive graph.");
    }

    const lastIndex = observers.length - 1;
    const moved = observers[lastIndex];

    if (index !== lastIndex) {
      observers[index] = moved;
      setObserverIndex(moved, source, index);
    }

    observers.pop();
    clearObserverIndex(computation, source);

    // Collapse high-fan-out storage as soon as the source has two subscribers.
    if (observers.length === 2) {
      const first = observers[0];
      const second = observers[1];
      source.firstObserver = first;
      source.secondObserver = second;
      source.observers = undefined;

      clearObserverIndex(first, source);
      clearObserverIndex(second, source);
    } else if (observers.length === 1) {
      const first = observers[0];
      source.firstObserver = first;
      source.secondObserver = null;
      source.observers = undefined;

      clearObserverIndex(first, source);
    } else if (observers.length === 0) {
      source.firstObserver = null;
      source.secondObserver = null;
      source.observers = undefined;
    }

    return;
  }

  if (source.firstObserver === computation) {
    source.firstObserver = source.secondObserver;
    source.secondObserver = null;
  } else if (source.secondObserver === computation) {
    source.secondObserver = null;
  } else {
    return;
  }
}

/** Adds a dependency from the active computation to a source. */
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
  const dependencies = computation.dependencies;

  if (
    dependencies === source ||
    (dependencies instanceof Set && dependencies.has(source))
  ) {
    return;
  }

  addObserver(source, computation);

  if (dependencies === undefined) {
    computation.dependencies = source;
  } else if (dependencies instanceof Set) {
    dependencies.add(source);
  } else {
    computation.dependencies = new Set([dependencies, source]);
  }
}

/** Queues every current subscriber of a source. */
export function notify(source: Source): void {
  const observers = source.observers;

  if (observers) {
    for (const observer of observers) queueComputation(observer);
  } else {
    if (source.firstObserver) queueComputation(source.firstObserver);
    if (source.secondObserver) queueComputation(source.secondObserver);
  }

  flush();
}

/** Returns whether an execution currently depends on a source. */
export function hasDependency(computation: Computation, source: Source): boolean {
  const dependencies = computation.dependencies;
  return dependencies === source ||
    (dependencies instanceof Set && dependencies.has(source));
}

function queueFor(computation: Computation): Set<Computation> {
  if (computation.priority === 0) return derivedQueue;
  if (computation.priority === 1) return renderQueue;
  return effectQueue;
}

function queueComputation(computation: Computation): void {
  if (computation.disposed) return;

  queueFor(computation).add(computation);
  if (computation.priority === 2) scheduleEffectFlush();
}

function takeNextSynchronous(): Computation | undefined {
  const queue = derivedQueue.size > 0 ? derivedQueue : renderQueue;
  const next = queue.values().next().value as Computation | undefined;

  if (next) {
    queue.delete(next);
  }

  return next;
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

        try {
          synchronous.invalidate();
        } catch (cause) {
          if (!failed) {
            failure = cause;
            failed = true;
          }
        }
      }

      const effect = effectQueue.values().next().value as Computation | undefined;
      if (!effect) break;

      effectQueue.delete(effect);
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

  try {
    flushSynchronous();
  } catch (cause) {
    if (!failed) {
      failure = cause;
      failed = true;
    }
  }

  scheduleEffectFlush();
  if (failed) throw failure;
}

function scheduleEffectFlush(): void {
  if (effectFlushQueued || effectQueue.size === 0) return;

  effectFlushQueued = true;
  queueMicrotask(flushEffects);
}

function flush(): void {
  flushSynchronous();
}

export function batch<T>(callback: () => T): T {
  batchDepth++;

  let result!: T;
  let failed = false;
  let failure: unknown;

  try {
    result = callback();
  } catch (cause) {
    failed = true;
    failure = cause;
  }

  batchDepth--;

  if (batchDepth === 0) {
    try {
      flushSynchronous();
    } catch (cause) {
      if (!failed) {
        failed = true;
        failure = cause;
      }
    } finally {
      scheduleEffectFlush();
    }
  }

  if (failed) throw failure;
  return result;
}

export function transaction<T>(callback: () => T): T {
  return batch(callback);
}

export function untrack<T>(callback: () => T): T {
  const previous = active;
  active = undefined;

  try {
    return asyncExecutionContext
      ? asyncExecutionContext.run(null, callback)
      : callback();
  } finally {
    active = previous;
  }
}

/** Removes every dependency currently owned by a computation. */
export function cleanup(computation: Computation, deferStoreSources = false): void {
  const dependencies = computation.dependencies;
  if (!dependencies) return;

  const releaseIfUnobserved = (source: Source): void => {
    removeObserver(source, computation);

    if (
      source.storeTarget !== undefined &&
      source.firstObserver === null &&
      source.secondObserver === null &&
      source.observers === undefined
    ) {
      if (deferStoreSources) unobservedStoreSources.add(source);
      else sourceUnobservedHandler?.(source);
    }
  };

  if (dependencies instanceof Set) {
    for (const source of dependencies) releaseIfUnobserved(source);
    dependencies.clear();
  } else {
    releaseIfUnobserved(dependencies);
  }

  computation.dependencies = undefined;
}

function runInExecutionContext<T>(
  execution: ExecutionContext,
  callback: () => T,
): T {
  const { computation } = execution;
  if (computation.disposed) {
    throw new Error("Cannot execute a disposed reactive computation.");
  }
  if (computation.running) {
    throw new Error("Reactive cycle detected while executing a computation.");
  }

  const previous = active;
  const previousRunning = computation.running;
  active = execution;
  computation.running = true;
  executionDepth++;

  try {
    return runWithRuntimeContext(computation.runtimeContext, () =>
      asyncExecutionContext
        ? asyncExecutionContext.run(execution, callback)
        : callback(),
    );
  } finally {
    active = previous;
    computation.running = previousRunning;
    executionDepth--;
    if (executionDepth === 0) flushUnobservedStoreSources();
  }
}

/** Executes a callback with dependency tracking for one computation run. */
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

  cleanup(computation, true);

  const execution: ExecutionContext = {
    computation,
    runID: ++computation.runID,
  };

  return runInExecutionContext(execution, () => callback(execution));
}

/** Resumes a generator step without clearing dependencies or changing runID. */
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

  // A direct refresh supersedes work that is already queued for this node.
  queueFor(computation).delete(computation);

  let failed = false;
  let failure: unknown;

  try {
    computation.run();
  } catch (cause) {
    failed = true;
    failure = cause;
  }

  try {
    flush();
  } catch (cause) {
    if (!failed) {
      failed = true;
      failure = cause;
    }
  }

  if (failed) throw failure;
}

function runComputationInContext(this: Computation): void {
  runWithRuntimeContext(this.runtimeContext, this.callback);
}

function disposeComputation(this: Computation): void {
  if (this.disposed) return;

  this.disposed = true;
  this.runID++;
  derivedQueue.delete(this);
  renderQueue.delete(this);
  effectQueue.delete(this);
  cleanup(this);
}

export function createComputation(
  callback: () => void,
  priority: ComputationPriority = 2,
): Computation {
  return {
    dependencies: undefined,
    callback,
    runtimeContext: getRuntimeContext(),
    run: runComputationInContext,
    invalidate: runComputationInContext,
    dispose: disposeComputation,
    disposed: false,
    running: false,
    runID: 0,
    priority,
  };
}

export function isPromiseLike<T>(value: unknown): value is PromiseLike<T> {
  return !!value &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function";
}
