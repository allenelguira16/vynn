import {
  attachOwnerNode,
  cleanupOwnerRun,
  disposeOwner,
  getOwner,
  reportOwnerError,
  runWithOwner,
  type Owner,
} from "./owner";

export type Source = { observers?: Set<Computation> };

export type Computation = Owner & Source & {
  callback: () => unknown;
  dependencies: Set<Source>;
  priority: 0 | 1 | 2;
  ownerless: boolean;
  running: boolean;
  runID: number;
  value?: unknown;
  hasValue: boolean;
  error?: unknown;
  hasError: boolean;
  cleanup?: () => void;
  equals: false | ((previous: unknown, next: unknown) => boolean);
  queued: boolean;
};

const derivedQueue = new Set<Computation>();
const renderQueue = new Set<Computation>();
const effectQueue = new Set<Computation>();
let activeComputation: Computation | null = null;
let tracking = true;
let batchDepth = 0;
let flushing = false;
let effectFlushScheduled = false;

function detachDependencies(computation: Computation): void {
  for (const source of computation.dependencies) {
    source.observers?.delete(computation);
    if (source.observers?.size === 0) delete source.observers;
  }
  computation.dependencies.clear();
}

export function track(source: Source): void {
  if (!tracking || !activeComputation || activeComputation.disposed) return;
  if (activeComputation.dependencies.has(source)) return;
  activeComputation.dependencies.add(source);
  (source.observers ??= new Set()).add(activeComputation);
}

function scheduleEffectFlush(): void {
  if (effectFlushScheduled || effectQueue.size === 0) return;
  effectFlushScheduled = true;
  queueMicrotask(() => {
    effectFlushScheduled = false;
    flushEffects();
  });
}

function enqueue(computation: Computation): void {
  if (computation.disposed || computation.queued) return;
  computation.queued = true;
  if (computation.priority === 0) derivedQueue.add(computation);
  else if (computation.priority === 1) renderQueue.add(computation);
  else effectQueue.add(computation);
  if (batchDepth === 0 && !flushing) flush();
}

export function notify(source: Source): void {
  const observers = source.observers;
  if (!observers) return;

  batchDepth++;
  try {
    for (const observer of observers) enqueue(observer);
  } finally {
    batchDepth--;
    if (batchDepth === 0) flush();
  }
}

function runCleanup(computation: Computation): void {
  const cleanup = computation.cleanup;
  computation.cleanup = undefined;
  if (cleanup) runWithOwner(computation, () => untrack(cleanup));
}

function execute(computation: Computation): void {
  if (computation.disposed || computation.disposing || computation.running) return;
  computation.queued = false;
  computation.running = true;
  computation.runID++;
  detachDependencies(computation);

  const errors: unknown[] = [];
  if (computation.priority !== 0) {
    try {
      cleanupOwnerRun(computation);
    } catch (cause) {
      errors.push(cause);
    }
    try {
      runCleanup(computation);
    } catch (cause) {
      errors.push(cause);
    }
  }

  const previousComputation = activeComputation;
  const previousTracking = tracking;
  activeComputation = computation;
  tracking = true;
  let result: unknown;
  let failed = false;
  let failure: unknown;

  try {
    const invoke = () => computation.callback();
    result = computation.ownerless ? runWithOwner(null, invoke) : runWithOwner(computation, invoke);
  } catch (cause) {
    failed = true;
    failure = cause;
  } finally {
    activeComputation = previousComputation;
    tracking = previousTracking;
    computation.running = false;
  }

  if (computation.priority === 0) {
    if (failed) {
      const changed = !computation.hasError || !Object.is(computation.error, failure);
      computation.error = failure;
      computation.hasError = true;
      if (changed) notify(computation);
      return;
    }
    const changed = computation.hasError || !computation.hasValue || computation.equals === false ||
      !computation.equals(computation.value, result);
    computation.error = undefined;
    computation.hasError = false;
    computation.value = result;
    computation.hasValue = true;
    if (changed) notify(computation);
    return;
  }

  if (failed) errors.push(failure);
  else if (typeof result === "function") computation.cleanup = result as () => void;

  if (errors.length === 1) {
    reportOwnerError(computation, errors[0]);
  } else if (errors.length > 1) {
    reportOwnerError(
      computation,
      new AggregateError(errors, "[vynn/reactivity]: Errors occurred during effect execution."),
    );
  }
}

export type ComputationOptions = {
  parent?: Owner | null;
  ownerless?: boolean;
  equals?: false | ((previous: unknown, next: unknown) => boolean);
};

export function createComputation(
  callback: () => unknown,
  priority: 0 | 1 | 2,
  options: ComputationOptions = {},
): Computation {
  const computation: Computation = {
    parent: null,
    callback,
    dependencies: new Set<Source>(),
    priority,
    ownerless: options.ownerless ?? false,
    running: false,
    runID: 0,
    hasValue: false,
    hasError: false,
    equals: options.equals ?? Object.is,
    queued: false,
  };

  attachOwnerNode(computation, options.parent === undefined ? getOwner() : options.parent);
  computation.onDispose = () => {
    derivedQueue.delete(computation);
    renderQueue.delete(computation);
    effectQueue.delete(computation);
    computation.queued = false;
    detachDependencies(computation);
    runCleanup(computation);
  };
  if (priority === 0 || priority === 1) execute(computation);
  else enqueue(computation);
  return computation;
}

export function batch<T>(callback: () => T): T {
  batchDepth++;
  try { return callback(); }
  finally {
    batchDepth--;
    if (batchDepth === 0) flush();
  }
}

export const transaction = batch;

export function untrack<T>(callback: () => T): T {
  const previous = tracking;
  tracking = false;
  try { return callback(); }
  finally { tracking = previous; }
}

export function flush(): void {
  if (flushing || batchDepth > 0) return;
  flushing = true;
  try {
    while (derivedQueue.size || renderQueue.size) {
      const next = derivedQueue.values().next().value as Computation | undefined
        ?? renderQueue.values().next().value as Computation | undefined;
      if (!next) break;
      derivedQueue.delete(next);
      renderQueue.delete(next);
      execute(next);
    }
  } finally { flushing = false; }
  scheduleEffectFlush();
}

export function flushEffects(): void {
  if (flushing || batchDepth > 0) {
    scheduleEffectFlush();
    return;
  }
  flushing = true;
  try {
    while (effectQueue.size) {
      const next = effectQueue.values().next().value as Computation | undefined;
      if (!next) break;
      effectQueue.delete(next);
      execute(next);
      while (derivedQueue.size || renderQueue.size) {
        const syncNext = derivedQueue.values().next().value as Computation | undefined
          ?? renderQueue.values().next().value as Computation | undefined;
        if (!syncNext) break;
        derivedQueue.delete(syncNext);
        renderQueue.delete(syncNext);
        execute(syncNext);
      }
    }
  } finally { flushing = false; }
  scheduleEffectFlush();
}

export function disposeComputation(computation: Computation): void {
  disposeOwner(computation);
}

export function isTracking(): boolean {
  return tracking && activeComputation !== null;
}

export function isInComputedGetter(): boolean {
  return activeComputation?.priority === 0;
}

/** Owner used for context lookups while a computed getter runs ownerless. */
export function getActiveContextOwner(): Owner | null {
  return activeComputation?.priority === 0
    ? activeComputation.parent
    : null;
}

export function assertNotInComputedGetter(api: string): void {
  if (isInComputedGetter()) {
    throw new Error(`[vynn/reactivity]: ${api}() cannot be created inside a $computed getter.`);
  }
}


/** Resume one computation step after an async yield, restoring its tracking scope. */
export function runWithComputation<T>(
  computation: Computation,
  callback: () => T,
  shouldTrack = true,
): T {
  const previousComputation = activeComputation;
  const previousTracking = tracking;
  activeComputation = computation;
  tracking = shouldTrack;
  try {
    return runWithOwner(computation.ownerless ? null : computation, callback);
  } finally {
    activeComputation = previousComputation;
    tracking = previousTracking;
  }
}
