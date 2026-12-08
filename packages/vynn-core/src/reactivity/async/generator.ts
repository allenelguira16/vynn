import { resumeExecution, untrack, type ExecutionContext } from "../graph";

export type ReactiveGenerator<T> = Generator<unknown, T, unknown>;

export type ReactiveGeneratorRun<T> = {
  result: T | Promise<T>;
  cancel: () => void;
};

export function isReactiveGenerator<T = unknown>(
  value: unknown,
): value is ReactiveGenerator<T> {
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

/** Drive a regular generator, restoring its original reactive execution per step. */
export function runReactiveGenerator<T>(
  iterator: ReactiveGenerator<T>,
  execution: ExecutionContext,
  runInContext: <Value>(callback: () => Value) => Value,
  isCurrent: () => boolean,
  initialStep?: IteratorResult<unknown, T>,
): ReactiveGeneratorRun<T> {
  let completed = false;
  let cancelled = false;
  let closing = false;

  const cancelledToken = Symbol("vynn.generator-cancelled");
  let resolveCancellation!: (value: typeof cancelledToken) => void;
  const cancellation = new Promise<typeof cancelledToken>(resolve => {
    resolveCancellation = resolve;
  });

  const invoke = <Value>(
    callback: () => Value,
    shouldTrack = true,
  ): Value => resumeExecution(execution, () =>
    runInContext(() => shouldTrack ? callback() : untrack(callback)),
  );

  // Drain yields in finally while the old run is being closed.
  const finishClose = (step: IteratorResult<unknown, T>): void => {
    if (step.done) {
      completed = true;
      closing = false;
      return;
    }

    void Promise.resolve(step.value).then(
      value => {
        if (!closing) return;
        try {
          finishClose(invoke(() => iterator.next(value), false));
        } catch {
          completed = true;
          closing = false;
        }
      },
      cause => {
        if (!closing) return;
        try {
          finishClose(invoke(() => iterator.throw(cause), false));
        } catch {
          completed = true;
          closing = false;
        }
      },
    );
  };

  const cancel = (): void => {
    if (completed || closing) return;
    cancelled = true;
    closing = true;
    resolveCancellation(cancelledToken);

    try {
      finishClose(invoke(() => iterator.return(undefined as T), false));
    } catch {
      completed = true;
      closing = false;
    }
  };

  const advance = (step: IteratorResult<unknown, T>): T | Promise<T> => {
    if (step.done) {
      completed = true;
      return step.value;
    }
    if (cancelled || !isCurrent()) {
      cancel();
      return undefined as T;
    }

    const waiting = Promise.resolve(step.value).then(
      value => ({ kind: "value" as const, value }),
      cause => ({ kind: "error" as const, cause }),
    );

    return Promise.race([
      waiting,
      cancellation.then(() => ({ kind: "cancelled" as const })),
    ]).then(result => {
      if (result.kind === "cancelled" || cancelled || !isCurrent()) {
        cancel();
        return undefined as T;
      }

      try {
        const next = result.kind === "error"
          ? invoke(() => iterator.throw(result.cause))
          : invoke(() => iterator.next(result.value));
        return advance(next);
      } catch (cause) {
        completed = true;
        throw cause;
      }
    });
  };

  let first = initialStep;
  if (first === undefined) {
    try {
      first = iterator.next();
    } catch (cause) {
      completed = true;
      throw cause;
    }
  }

  return { result: advance(first), cancel };
}
