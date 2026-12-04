import { describe, expect, it, vi } from "vitest";

import {
  isReactiveGenerator,
  runReactiveGenerator,
  type ReactiveGenerator,
  type ReactiveGeneratorRun,
} from "../../src/reactivity/async/generator";
import { createComputation, execute } from "../../src/reactivity/graph";

function createGate<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
}

async function flushPromises(): Promise<void> {
  for (let index = 0; index < 8; index++) {
    await Promise.resolve();
  }
}

function startGenerator<T>(
  iterator: ReactiveGenerator<T>,
  isCurrent: () => boolean = () => true,
): ReactiveGeneratorRun<T> {
  let generatorRun!: ReactiveGeneratorRun<T>;
  const computation = createComputation(() => {});
  const runInContext = <Value>(callback: () => Value): Value => callback();

  execute(computation, execution => {
    generatorRun = runReactiveGenerator(iterator, execution, runInContext, isCurrent);
  });

  return generatorRun;
}

function validIteratorShape() {
  return {
    next: () => ({ done: true as const, value: undefined }),
    throw: () => ({ done: true as const, value: undefined }),
    return: () => ({ done: true as const, value: undefined }),
    [Symbol.iterator]() {
      return this;
    },
  };
}

describe("reactive generator runner", () => {
  it("recognizes only complete synchronous iterator objects", () => {
    expect(isReactiveGenerator(null)).toBe(false);
    expect(isReactiveGenerator(undefined)).toBe(false);
    expect(isReactiveGenerator("generator")).toBe(false);
    expect(isReactiveGenerator(1)).toBe(false);
    expect(isReactiveGenerator(() => {})).toBe(false);

    const valid = validIteratorShape();
    expect(isReactiveGenerator(valid)).toBe(true);

    expect(isReactiveGenerator({ ...valid, next: undefined })).toBe(false);
    expect(isReactiveGenerator({ ...valid, throw: undefined })).toBe(false);
    expect(isReactiveGenerator({ ...valid, return: undefined })).toBe(false);
    expect(isReactiveGenerator({ ...valid, [Symbol.iterator]: undefined })).toBe(false);
    expect(
      isReactiveGenerator({
        ...valid,
        [Symbol.asyncIterator]() {
          return this;
        },
      }),
    ).toBe(false);
    expect(isReactiveGenerator((async function* () {})())).toBe(false);
  });

  it("marks a generator complete when its first next call throws", () => {
    const failure = new Error("initial generator failure");
    const iterator = {
      ...validIteratorShape(),
      next: () => {
        throw failure;
      },
    } as unknown as ReactiveGenerator<string>;

    expect(() => startGenerator(iterator)).toThrow(failure);
  });

  it("closes a stale generator before waiting for its yielded promise", () => {
    const gate = createGate<void>();
    let closed = false;

    const run = startGenerator(
      (function* () {
        try {
          yield gate.promise;
          return "stale";
        } finally {
          closed = true;
        }
      })(),
      () => false,
    );

    expect(run.result).toBeUndefined();
    expect(closed).toBe(true);
    run.cancel();
    gate.resolve(undefined);
  });

  it("cancels a pending generator and ignores its eventual yielded value", async () => {
    const gate = createGate<number>();
    let closed = false;

    const run = startGenerator(
      (function* () {
        try {
          yield gate.promise;
          return "late";
        } finally {
          closed = true;
        }
      })(),
    );

    expect(run.result).toBeInstanceOf(Promise);
    run.cancel();
    run.cancel();

    await expect(run.result).resolves.toBeUndefined();
    expect(closed).toBe(true);

    gate.resolve(42);
    await flushPromises();
    expect(closed).toBe(true);
  });

  it("resumes asynchronous work yielded from a generator finally block", async () => {
    const first = createGate<void>();
    const closing = createGate<number>();
    let closingValue: number | undefined;
    let closed = false;

    const run = startGenerator(
      (function* () {
        try {
          yield first.promise;
        } finally {
          closingValue = (yield closing.promise) as number;
          closed = true;
        }
      })(),
    );

    run.cancel();
    await expect(run.result).resolves.toBeUndefined();
    expect(closed).toBe(false);

    closing.resolve(42);
    await flushPromises();

    expect(closingValue).toBe(42);
    expect(closed).toBe(true);

    // A completed iterator must not be returned a second time.
    run.cancel();
    expect(closed).toBe(true);
  });

  it("throws rejected cleanup yields back into the generator finally block", async () => {
    const first = createGate<void>();
    const closing = createGate<number>();
    const failure = new Error("cleanup failed");
    let caught: unknown;
    let closed = false;

    const run = startGenerator(
      (function* () {
        try {
          yield first.promise;
        } finally {
          try {
            yield closing.promise;
          } catch (cause) {
            caught = cause;
          }
          closed = true;
        }
      })(),
    );

    run.cancel();
    await expect(run.result).resolves.toBeUndefined();

    closing.reject(failure);
    await flushPromises();

    expect(caught).toBe(failure);
    expect(closed).toBe(true);
  });

  it("contains synchronous errors thrown while closing a generator", async () => {
    const first = createGate<void>();
    const failure = new Error("finally failed");

    const run = startGenerator(
      (function* () {
        try {
          yield first.promise;
        } finally {
          throw failure;
        }
      })(),
    );

    expect(() => run.cancel()).not.toThrow();
    await expect(run.result).resolves.toBeUndefined();

    // The failed close is terminal, so a repeated cancellation is harmless.
    expect(() => run.cancel()).not.toThrow();
  });

  it("contains errors thrown while resuming an asynchronous finally block", async () => {
    const first = createGate<void>();
    const closing = createGate<void>();
    const failure = new Error("resumed finally failed");

    const run = startGenerator(
      (function* () {
        try {
          yield first.promise;
        } finally {
          yield closing.promise;
          throw failure;
        }
      })(),
    );

    run.cancel();
    await expect(run.result).resolves.toBeUndefined();

    closing.resolve(undefined);
    await flushPromises();

    // finishClose owns this error because cancellation has already settled.
    expect(() => run.cancel()).not.toThrow();
  });

  it("does not cancel an iterator again after it has completed normally", () => {
    const returnIterator = vi.fn(() => ({
      done: true as const,
      value: undefined,
    }));
    const iterator = {
      ...validIteratorShape(),
      next: () => ({ done: true as const, value: "finished" }),
      return: returnIterator,
    } as unknown as ReactiveGenerator<string>;

    const run = startGenerator(iterator);

    expect(run.result).toBe("finished");
    run.cancel();
    expect(returnIterator).not.toHaveBeenCalled();
  });

  it("cancels when a yielded promise settles after the execution becomes stale", async () => {
    const gate = createGate<void>();
    let current = true;
    let closed = false;

    const run = startGenerator(
      (function* () {
        try {
          yield gate.promise;
          return "stale";
        } finally {
          closed = true;
        }
      })(),
      () => current,
    );

    current = false;
    gate.resolve(undefined);

    await expect(run.result).resolves.toBeUndefined();
    expect(closed).toBe(true);
  });

  it("rejects when an uncaught yielded promise error is thrown back into the generator", async () => {
    const failure = new Error("yield rejected");
    const run = startGenerator(
      (function* () {
        yield Promise.reject(failure);
        return "unreachable";
      })(),
    );

    await expect(run.result).rejects.toBe(failure);
  });

  it("rejects when the generator throws after a yielded promise resolves", async () => {
    const failure = new Error("next failed");
    const run = startGenerator(
      (function* () {
        yield Promise.resolve();
        throw failure;
      })(),
    );

    await expect(run.result).rejects.toBe(failure);
  });

  it("contains a rejected promise yielded by a generator finally block", async () => {
    const first = createGate<void>();
    const closing = createGate<void>();
    const failure = new Error("cleanup promise rejected");

    const run = startGenerator(
      (function* () {
        try {
          yield first.promise;
        } finally {
          yield closing.promise;
        }
      })(),
    );

    run.cancel();
    await expect(run.result).resolves.toBeUndefined();

    closing.reject(failure);
    await flushPromises();
    expect(() => run.cancel()).not.toThrow();
  });
});
