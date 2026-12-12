import {
  createOwner,
  disposeOwner,
  getOwner,
  runWithOwner,
  type Owner,
} from "../life-cycle/owner";

export type Source = {
  firstObserver: Computation | null;
  secondObserver: Computation | null;
  observers?: Set<Computation>;
  storeTarget?: object;
  storeKey?: unknown;
};

export type Computation = {
  dependencies: Source | Set<Source> | undefined;
  secondDependency: Source | undefined;
  dependencySet?: Set<Source>;
  callback: () => void;
  owner: Owner;
  ownsOwner: boolean;
  run: () => void;
  invalidate: () => void;
  dispose: () => void;
  /** Optional resource cancellation for async computations. */
  onDispose?: () => void;
  disposed: boolean;
  running: boolean;
  runID: number;
  priority: 0 | 1 | 2;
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
    if (
      source.firstObserver === null &&
      source.secondObserver === null &&
      source.observers === undefined
    ) {
      sourceUnobservedHandler?.(source);
    }
  }

  unobservedStoreSources.clear();
}

export function node(storeTarget?: object, storeKey?: unknown): Source {
  return storeTarget === undefined
    ? { firstObserver: null, secondObserver: null }
    : { firstObserver: null, secondObserver: null, storeTarget, storeKey };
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
      `[vynn]: ${primitive}() cannot be created inside a $computed getter. Create it outside the getter and read its value instead.`,
    );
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
  const dependencies = computation.dependencies;

  if (
    dependencies === source ||
    computation.secondDependency === source
  ) {
    return;
  }

  // Most renderer computations read one or two sources. Keep both edges
  // inline and allocate a Set only for computations with three or more
  // dependencies.
  if (dependencies === undefined) {
    computation.dependencies = source;
  } else if (dependencies instanceof Set) {
    dependencies.add(source);
  } else if (computation.secondDependency === undefined) {
    computation.secondDependency = source;
  } else {
    const dependencySet = computation.dependencySet ?? new Set<Source>();
    dependencySet.clear();
    dependencySet.add(dependencies);
    dependencySet.add(computation.secondDependency);
    dependencySet.add(source);
    computation.dependencySet = undefined;
    computation.dependencies = dependencySet;
    computation.secondDependency = undefined;
  }

  addObserver(source, computation);
}

function queueFor(computation: Computation): Set<Computation> {
  if (computation.priority === 0) return derivedQueue;
  return computation.priority === 1 ? renderQueue : effectQueue;
}

let effectFlushQueued = false;

function scheduleEffectFlush(): void {
  if (effectFlushQueued || effectQueue.size === 0) return;
  effectFlushQueued = true;
  queueMicrotask(flushEffects);
}

function takeNextSynchronous(): Computation | undefined {
  const queue = derivedQueue.size ? derivedQueue : renderQueue;
  const next = queue.values().next().value as Computation | undefined;
  if (next) queue.delete(next);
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
    observers.add(computation);
    return;
  }

  if (source.firstObserver === computation || source.secondObserver === computation) {
    return;
  }

  if (!source.firstObserver) {
    source.firstObserver = computation;
    return;
  }

  if (!source.secondObserver) {
    source.secondObserver = computation;
    return;
  }

  source.observers = new Set([
    source.firstObserver,
    source.secondObserver,
    computation,
  ]);
  source.firstObserver = null;
  source.secondObserver = null;
}

function removeObserver(source: Source, computation: Computation): void {
  const observers = source.observers;
  if (observers) {
    observers.delete(computation);

    // Collapse the uncommon multi-subscriber Set back to the inline form
    // as soon as at most two computations remain.
    if (observers.size <= 2) {
      const remaining = [...observers];
      source.observers = undefined;
      source.firstObserver = remaining[0] ?? null;
      source.secondObserver = remaining[1] ?? null;
    }
    return;
  }

  if (source.firstObserver === computation) {
    source.firstObserver = source.secondObserver;
    source.secondObserver = null;
  } else if (source.secondObserver === computation) {
    source.secondObserver = null;
  }
}

export function notify(source: Source): void {
  if (source.observers) {
    for (const observer of source.observers) {
      queueFor(observer).add(observer);
    }
  } else {
    const first = source.firstObserver;
    const second = source.secondObserver;
    if (first) queueFor(first).add(first);
    if (second) queueFor(second).add(second);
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
    return asyncExecutionContext
      ? asyncExecutionContext.run(null, callback)
      : callback();
  } finally {
    active = previous;
  }
}

export function cleanup(computation: Computation, deferStoreSources = false): void {
  const dependencies = computation.dependencies;
  const secondDependency = computation.secondDependency;
  if (!dependencies) return;

  const releaseIfUnobserved = (source: Source): void => {
    if (
      source.storeTarget === undefined ||
      source.firstObserver !== null ||
      source.secondObserver !== null ||
      source.observers !== undefined
    ) {
      return;
    }

    if (deferStoreSources) unobservedStoreSources.add(source);
    else sourceUnobservedHandler?.(source);
  };

  if (dependencies instanceof Set) {
    for (const source of dependencies) {
      removeObserver(source, computation);
      releaseIfUnobserved(source);
    }
    dependencies.clear();
    computation.dependencySet = dependencies;
  } else {
    removeObserver(dependencies, computation);
    releaseIfUnobserved(dependencies);

    if (secondDependency) {
      removeObserver(secondDependency, computation);
      releaseIfUnobserved(secondDependency);
    }
  }

  computation.dependencies = undefined;
  computation.secondDependency = undefined;
}

function runWithOwnerIfNeeded<T>(owner: Owner, callback: () => T): T {
  if (getOwner() === owner && (!owner.disposed || owner.disposing)) {
    return callback();
  }
  return runWithOwner(owner, callback);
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
    return runWithOwnerIfNeeded(computation.owner, () =>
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
  runWithOwnerIfNeeded(this.owner, this.callback);
}

function disposeComputation(this: Computation): void {
  if (this.disposed) return;
  this.disposed = true;
  this.runID++;
  derivedQueue.delete(this);
  renderQueue.delete(this);
  effectQueue.delete(this);

  const onDispose = this.onDispose;
  this.onDispose = undefined;

  try {
    onDispose?.();
  } finally {
    cleanup(this);
    // A disposed computation must not retain its reusable dependency buffer.
    this.dependencySet = undefined;
    if (this.ownsOwner) disposeOwner(this.owner);
  }
}

export function createComputation(
  callback: () => void,
  priority: 0 | 1 | 2,
  owner: Owner | undefined,
  asSource: true,
): Computation & Source;
export function createComputation(
  callback: () => void,
  priority?: 0 | 1 | 2,
  owner?: Owner,
  asSource?: false,
): Computation;
export function createComputation(
  callback: () => void,
  priority: 0 | 1 | 2 = 2,
  owner?: Owner,
  asSource = false,
): Computation | (Computation & Source) {
  const currentOwner = getOwner();
  const ownsOwner = owner === undefined && currentOwner === null;
  const activeOwner = owner ?? currentOwner ?? createOwner(null, { identity: false });

  const computation: Computation = {
    dependencies: undefined,
    secondDependency: undefined,
    callback,
    owner: activeOwner,
    ownsOwner,
    run: runComputationInContext,
    invalidate: runComputationInContext,
    disposed: false,
    running: false,
    runID: 0,
    priority,
    dispose: disposeComputation,
  };

  // Most graph computations never act as Sources. Computed values can opt in
  // so their own identity also represents the value notification edge.
  if (asSource) {
    const source = computation as Computation & Source;
    source.firstObserver = null;
    source.secondObserver = null;
    return source;
  }

  return computation;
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
    (dependencies instanceof Set && dependencies.has(source));
}
