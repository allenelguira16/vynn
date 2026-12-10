export interface Source {
  observers: Link | null;
}

export interface Computation {
  readonly kind: "memo" | "render" | "effect";
  readonly fn: () => unknown;
  readonly output?: Source;
  readonly equals?: false | ((previous: unknown, next: unknown) => boolean);
  sources: Link | null;
  sourcesTail: Link | null;
  currentSource: Link | null;
  previousSource: Link | null;
  runID: number;
  status: 0 | 1 | 2;
  running: boolean;
  queued: boolean;
  hasValue: boolean;
  value: unknown;
  hasError: boolean;
  error: unknown;
  cleanup?: () => void;
}

interface Link {
  source: Source;
  observer: Computation;
  sourcePrevious: Link | null;
  sourceNext: Link | null;
  observerPrevious: Link | null;
  observerNext: Link | null;
  runID: number;
}

const CLEAN = 0;
const STALE = 1;
const DISPOSED = 2;

let activeComputation: Computation | null = null;
let batchDepth = 0;
let computationDepth = 0;
let flushing = false;
let effectFlushQueued = false;

let memoQueue: Computation[] = [];
let renderQueue: Computation[] = [];
let effectQueue: Computation[] = [];
let memoCursor = 0;
let renderCursor = 0;
let effectCursor = 0;

export function createSource(): Source {
  return { observers: null };
}

export function isTracking(): boolean {
  const observer = activeComputation;
  return observer !== null && observer.status !== DISPOSED;
}

function unlinkSource(link: Link): void {
  const source = link.source;
  const previous = link.sourcePrevious;
  const next = link.sourceNext;

  if (previous) previous.sourceNext = next;
  else source.observers = next;

  if (next) next.sourcePrevious = previous;

  link.sourcePrevious = null;
  link.sourceNext = null;
}

function linkToSource(link: Link): void {
  const first = link.source.observers;
  link.sourcePrevious = null;
  link.sourceNext = first;
  if (first) first.sourcePrevious = link;
  link.source.observers = link;
}

function unlinkObserver(link: Link): void {
  const observer = link.observer;
  const previous = link.observerPrevious;
  const next = link.observerNext;

  if (previous) previous.observerNext = next;
  else observer.sources = next;

  if (next) next.observerPrevious = previous;
  else observer.sourcesTail = previous;

  link.observerPrevious = null;
  link.observerNext = null;
}

function insertObserver(
  observer: Computation,
  link: Link,
  previous: Link | null,
  next: Link | null
): void {
  link.observerPrevious = previous;
  link.observerNext = next;

  if (previous) previous.observerNext = link;
  else observer.sources = link;

  if (next) next.observerPrevious = link;
  else observer.sourcesTail = link;
}

function findLink(source: Source, observer: Computation): Link | null {
  let link = source.observers;
  while (link) {
    if (link.observer === observer) return link;
    link = link.sourceNext;
  }
  return null;
}

export function track(source: Source): void {
  const observer = activeComputation;
  if (!observer || observer.status === DISPOSED) return;

  const current = observer.currentSource;
  if (current && current.source === source) {
    current.runID = observer.runID;
    observer.previousSource = current;
    observer.currentSource = current.observerNext;
    return;
  }

  const link = findLink(source, observer);
  if (link && link.runID === observer.runID) return;

  let tracked = link;

  if (tracked) {
    if (tracked !== current) {
      unlinkObserver(tracked);
      insertObserver(observer, tracked, observer.previousSource, current);
    }
  } else if (current) {
    tracked = current;
    unlinkSource(tracked);
    tracked.source = source;
    linkToSource(tracked);
  } else {
    tracked = {
      source,
      observer,
      sourcePrevious: null,
      sourceNext: null,
      observerPrevious: null,
      observerNext: null,
      runID: observer.runID
    };
    insertObserver(observer, tracked, observer.previousSource, null);
    linkToSource(tracked);
  }

  tracked.runID = observer.runID;
  observer.previousSource = tracked;
  observer.currentSource = tracked.observerNext;
}

function cleanUnusedSources(observer: Computation): void {
  let link = observer.currentSource;
  while (link) {
    const next = link.observerNext;
    unlinkSource(link);
    unlinkObserver(link);
    link = next;
  }
  observer.currentSource = null;
  observer.previousSource = null;
}

function enqueue(computation: Computation): void {
  if (computation.queued || computation.status === DISPOSED) return;
  computation.queued = true;

  if (computation.kind === "memo") memoQueue.push(computation);
  else if (computation.kind === "render") renderQueue.push(computation);
  else effectQueue.push(computation);
}

function markStale(computation: Computation): void {
  if (computation.status !== CLEAN) return;
  computation.status = STALE;
  enqueue(computation);
}

function runSynchronousQueues(errors: unknown[]): void {
  while (memoCursor < memoQueue.length || renderCursor < renderQueue.length) {
    while (memoCursor < memoQueue.length) {
      const computation = memoQueue[memoCursor++];

      computation.queued = false;
      if (computation.status !== STALE) continue;

      try {
        runComputation(computation);
      } catch (error) {
        errors.push(error);
      }
    }

    if (renderCursor < renderQueue.length) {
      const computation = renderQueue[renderCursor++];
      computation.queued = false;
      if (computation.status !== STALE) continue;

      try {
        runComputation(computation);
      } catch (error) {
        errors.push(error);
      }
    }
  }

  memoQueue = [];
  renderQueue = [];
  memoCursor = 0;
  renderCursor = 0;
}

function throwErrors(errors: unknown[]): void {
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    throw new AggregateError(errors, "[vynn/core] Multiple reactive computations failed.");
  }
}

function scheduleEffectFlush(): void {
  if (effectFlushQueued || effectCursor >= effectQueue.length) return;
  effectFlushQueued = true;
  queueMicrotask(flushEffects);
}

function flush(): void {
  if (flushing || batchDepth > 0 || computationDepth > 0) return;

  flushing = true;
  const errors: unknown[] = [];

  try {
    runSynchronousQueues(errors);
  } finally {
    flushing = false;
    scheduleEffectFlush();
  }

  throwErrors(errors);
}

function flushEffects(): void {
  effectFlushQueued = false;

  if (flushing || batchDepth > 0 || computationDepth > 0) {
    scheduleEffectFlush();
    return;
  }

  flushing = true;
  const errors: unknown[] = [];

  try {
    while (true) {
      runSynchronousQueues(errors);

      if (effectCursor >= effectQueue.length) break;

      const computation = effectQueue[effectCursor++];
      computation.queued = false;
      if (computation.status !== STALE) continue;

      try {
        runComputation(computation);
      } catch (error) {
        errors.push(error);
      }
    }
  } finally {
    effectQueue = [];
    effectCursor = 0;
    flushing = false;
    scheduleEffectFlush();
  }

  throwErrors(errors);
}

export function notify(source: Source): void {
  let link = source.observers;
  while (link) {
    markStale(link.observer);
    link = link.sourceNext;
  }

  flush();
}

export function createMemoComputation<T>(
  fn: () => T,
  equals: false | ((previous: T, next: T) => boolean) = Object.is
): Computation {
  return {
    kind: "memo",
    fn,
    output: createSource(),
    equals: equals as unknown as Computation["equals"],
    sources: null,
    sourcesTail: null,
    currentSource: null,
    previousSource: null,
    runID: 0,
    status: STALE,
    running: false,
    queued: false,
    hasValue: false,
    value: undefined,
    hasError: false,
    error: undefined
  };
}

function createComputation(kind: "render" | "effect", fn: () => unknown): Computation {
  return {
    kind,
    fn,
    sources: null,
    sourcesTail: null,
    currentSource: null,
    previousSource: null,
    runID: 0,
    status: STALE,
    running: false,
    queued: false,
    hasValue: false,
    value: undefined,
    hasError: false,
    error: undefined
  };
}

export function createRenderComputation(fn: () => unknown): Computation {
  return createComputation("render", fn);
}

export function createEffectComputation(fn: () => unknown): Computation {
  return createComputation("effect", fn);
}

export function runComputation(computation: Computation): void {
  if (computation.running) throw new Error("[vynn/core] Circular reactive computation detected.");
  if (computation.status === DISPOSED || computation.status === CLEAN) return;

  computation.running = true;
  computationDepth++;
  computation.status = CLEAN;
  computation.queued = false;
  computation.runID++;
  computation.previousSource = null;
  computation.currentSource = computation.sources;

  const previous = activeComputation;
  activeComputation = computation;

  let result: unknown;
  let failed = false;
  let failure: unknown;

  try {
    if (computation.kind !== "memo" && computation.cleanup) {
      const cleanup = computation.cleanup;
      computation.cleanup = undefined;
      untrack(cleanup);
    }

    result = computation.fn();
  } catch (error) {
    failed = true;
    failure = error;
  } finally {
    activeComputation = previous;
    computation.running = false;
    cleanUnusedSources(computation);
    computationDepth--;
  }

  if (failed && computation.kind === "memo") {
    const changed = !computation.hasError || !Object.is(computation.error, failure);
    computation.hasError = true;
    computation.error = failure;
    if (changed && computation.output) notify(computation.output);
    flush();
    return;
  }

  if (failed) {
    flush();
    throw failure;
  }

  const recoveredFromError = computation.hasError;
  computation.hasError = false;
  computation.error = undefined;

  if (computation.kind !== "memo") {
    if (typeof result === "function") computation.cleanup = result as () => void;
    flush();
    return;
  }

  const next = result;
  const equal = computation.equals;
  const changed = recoveredFromError ||
    !computation.hasValue ||
    equal === false ||
    !(equal ?? Object.is)(computation.value, next);

  computation.value = next;
  computation.hasValue = true;

  if (changed && computation.output) notify(computation.output);
  flush();
}

export function readMemo<T>(computation: Computation): T {
  const output = computation.output;
  if (!output) throw new Error("[vynn/core] Missing memo output source.");

  track(output);
  if (computation.status === STALE) runComputation(computation);
  if (computation.hasError) throw computation.error;
  if (!computation.hasValue) {
    throw new Error("[vynn/core] A computed value was read before its first successful evaluation.");
  }

  return computation.value as T;
}

export function disposeComputation(computation: Computation): void {
  if (computation.status === DISPOSED) return;

  computation.status = DISPOSED;
  computation.queued = false;

  let error: unknown;
  if (computation.cleanup) {
    const cleanup = computation.cleanup;
    computation.cleanup = undefined;
    try {
      cleanup();
    } catch (cause) {
      error = cause;
    }
  }

  let link = computation.sources;
  while (link) {
    const next = link.observerNext;
    unlinkSource(link);
    unlinkObserver(link);
    link = next;
  }

  computation.currentSource = null;
  computation.previousSource = null;

  if (error !== undefined) throw error;
}

export function batch<T>(callback: () => T): T {
  batchDepth++;

  try {
    return callback();
  } finally {
    batchDepth--;
    if (batchDepth === 0) flush();
  }
}

export function untrack<T>(callback: () => T): T {
  const previous = activeComputation;
  activeComputation = null;

  try {
    return callback();
  } finally {
    activeComputation = previous;
  }
}
