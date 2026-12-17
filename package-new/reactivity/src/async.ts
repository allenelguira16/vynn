import { track, untrack, type Source } from "./graph";
import { getOwner, getOwnerContextMap, type Owner } from "./owner";
import { isRef, type ReactiveRef } from "./ref";

const ASYNC_BOUNDARY_CONTEXT = Symbol("vynn.async-boundary");

export type AsyncBoundaryHandler = (promise: Promise<unknown>) => void;

/** Install a nearest-owner async boundary for descendants of the current Owner. */
export type AsyncBoundaryOptions = {
  /** Forward captured pending reads to the boundary that was active before this one. */
  bubble?: boolean;
};

/** Install a nearest-owner async boundary for descendants of the current Owner. */
export function enterAsyncBoundary(
  handler: AsyncBoundaryHandler,
  options: AsyncBoundaryOptions = {},
): () => void {
  const owner = getOwner();
  if (!owner) {
    throw new Error("[vynn/reactivity]: An async boundary requires an active Owner.");
  }
  if (owner.disposed || owner.disposing) {
    throw new Error("[vynn/reactivity]: Cannot install an async boundary on a disposing Owner.");
  }

  const context = getOwnerContextMap(owner);
  const previous = context.get(ASYNC_BOUNDARY_CONTEXT) as AsyncBoundaryHandler | undefined;
  const installed: AsyncBoundaryHandler = options.bubble && previous
    ? promise => {
        handler(promise);
        previous(promise);
      }
    : handler;
  context.set(ASYNC_BOUNDARY_CONTEXT, installed);

  return () => {
    if (owner.disposed || owner.disposing) return;
    if (context.get(ASYNC_BOUNDARY_CONTEXT) !== installed) return;
    if (previous === undefined) context.delete(ASYNC_BOUNDARY_CONTEXT);
    else context.set(ASYNC_BOUNDARY_CONTEXT, previous);
  };
}

/** Notify the nearest async boundary before a pending read suspends. */
export function reportPendingRead(promise: Promise<unknown>): boolean {
  let owner: Owner | null = getOwner();
  while (owner) {
    const handler = owner.context?.get(ASYNC_BOUNDARY_CONTEXT);
    if (typeof handler === "function") {
      (handler as AsyncBoundaryHandler)(promise);
      return true;
    }
    owner = owner.parent;
  }
  return false;
}

export class NotReadyError extends Error {
  constructor(public readonly promise: Promise<unknown>) {
    super("The reactive value is not ready yet.");
    this.name = "NotReadyError";
  }
}

export class PendingReadError extends NotReadyError {
  constructor(promise: Promise<unknown>, public readonly source: Source) {
    super(promise);
    this.name = "PendingReadError";
  }
}

type PendingAccessor = {
  source: Source;
  isPending: () => boolean;
  getPromise: () => Promise<unknown> | undefined;
};

const pendingAccessors = new WeakMap<object, PendingAccessor>();

export function registerPending(
  value: object,
  source: Source,
  isPending: () => boolean,
  getPromise: () => Promise<unknown> | undefined,
): void {
  pendingAccessors.set(value, { source, isPending, getPromise });
}

export function isPending(value: object): boolean {
  const accessor = pendingAccessors.get(value);
  if (!accessor) return false;
  track(accessor.source);
  return accessor.isPending();
}

export function getPendingPromise(value: object): Promise<unknown> | undefined {
  return pendingAccessors.get(value)?.getPromise();
}

export function isPromiseLike<T = unknown>(value: unknown): value is PromiseLike<T> {
  return value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function";
}

/** Resolve a ref/getter, retrying reads after pending resources settle. */
export function resolve<T>(source: () => T): Promise<Awaited<T>>;
export function resolve<T>(source: ReactiveRef<T>): Promise<Awaited<T>>;
export function resolve<T extends object>(source: T): Promise<T>;
export async function resolve(source: object | (() => unknown)): Promise<unknown> {
  if (source === null || (typeof source !== "function" && typeof source !== "object")) {
    throw new TypeError("[vynn/reactivity]: resolve() expects a ref, store, or getter function.");
  }

  while (true) {
    try {
      if (typeof source === "function") {
        return await untrack(source as () => unknown);
      }
      if (isRef(source)) {
        return await untrack(() => (source as ReactiveRef<unknown>).value);
      }
      return await untrack(() => {
        Reflect.ownKeys(source);
        return source;
      });
    } catch (cause) {
      if (!(cause instanceof NotReadyError)) throw cause;
      await cause.promise;
    }
  }
}


export type ReactiveGenerator<T> = Generator<unknown, T, unknown>;

export type ReactiveGeneratorRun<T> = {
  promise: Promise<T>;
  value?: T;
  pending: boolean;
  cancel: () => void;
};

export function isReactiveGenerator<T = unknown>(value: unknown): value is ReactiveGenerator<T> {
  if (value === null || typeof value !== "object") return false;
  const candidate = value as Partial<ReactiveGenerator<unknown>> & {
    [Symbol.asyncIterator]?: unknown;
  };
  return typeof candidate.next === "function" &&
    typeof candidate.throw === "function" &&
    typeof candidate.return === "function" &&
    typeof candidate[Symbol.iterator] === "function" &&
    typeof candidate[Symbol.asyncIterator] !== "function";
}

/**
 * Drives a regular generator one yield at a time. Every step is re-entered
 * through runStep so reactive tracking and Owner context are restored without
 * ambient async-context propagation.
 */
export function runReactiveGenerator<T>(
  iterator: ReactiveGenerator<T>,
  runStep: <Value>(callback: () => Value, shouldTrack: boolean) => Value,
  isCurrent: () => boolean,
): ReactiveGeneratorRun<T> {
  let cancelled = false;
  let completed = false;
  let resolveResult!: (value: T) => void;
  let rejectResult!: (cause: unknown) => void;
  let resolvePromise: Promise<T> | undefined;

  const getPromise = (): Promise<T> => resolvePromise ??= new Promise<T>((resolveValue, rejectValue) => {
    resolveResult = resolveValue;
    rejectResult = rejectValue;
  });

  const drainClose = (step: IteratorResult<unknown, T>): void => {
    if (step.done) return;
    void Promise.resolve(step.value).then(
      value => {
        try {
          drainClose(runStep(() => iterator.next(value), false));
        } catch {
          // Cancellation is best-effort; cleanup errors cannot revive a stale run.
        }
      },
      cause => {
        try {
          drainClose(runStep(() => iterator.throw(cause), false));
        } catch {
          // Cancellation is best-effort; cleanup errors cannot revive a stale run.
        }
      },
    );
  };

  const cancel = (): void => {
    if (cancelled || completed) return;
    cancelled = true;
    if (resolvePromise) resolveResult(undefined as T);
    try {
      drainClose(runStep(() => iterator.return(undefined as T), false));
    } catch {
      // The original run is stale; suppress errors raised while closing it.
    }
  };

  const advance = (step: IteratorResult<unknown, T>): void => {
    if (cancelled || completed) return;
    if (!isCurrent()) {
      cancel();
      return;
    }
    if (step.done) {
      completed = true;
      resolveResult(step.value);
      return;
    }
    void Promise.resolve(step.value).then(
      value => {
        if (cancelled || completed || !isCurrent()) {
          cancel();
          return;
        }
        try {
          advance(runStep(() => iterator.next(value), true));
        } catch (cause) {
          completed = true;
          rejectResult(cause);
        }
      },
      cause => {
        if (cancelled || completed || !isCurrent()) {
          cancel();
          return;
        }
        try {
          advance(runStep(() => iterator.throw(cause), true));
        } catch (error) {
          completed = true;
          rejectResult(error);
        }
      },
    );
  };

  // The first generator step runs synchronously in the caller's existing
  // computation/Owner scope. A generator that never yields is synchronous.
  const first = runStep(() => iterator.next(), true);
  if (first.done) {
    completed = true;
    return { promise: Promise.resolve(first.value), value: first.value, pending: false, cancel };
  }

  const promise = getPromise();
  advance(first);
  return { promise, pending: true, cancel };
}
