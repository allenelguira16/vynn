import { describe, expect, it } from "vitest";

import { createOwner, disposeOwner, runWithOwner } from "../../../src/life-cycle/owner";
import { $state } from "../../../src/reactivity/state";
import { isPendingInternal } from "../../../src/reactivity/async/pending";
import { PendingReadError } from "../../../src/reactivity/async/pending-error";
import { node, untrack } from "../../../src/reactivity/graph";

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;

  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
}

async function flushPromises(): Promise<void> {
  for (let index = 0; index < 10; index++) {
    await Promise.resolve();
  }
}

async function attachAsyncRuntime(): Promise<void> {
  await import("../../../src/reactivity/state-async");
  await flushPromises();
}

describe("state async runtime", () => {
  it("reruns after attachment and ignores the stale request", async () => {
    const revision = $state(0);
    const requests: Array<{
      signal: AbortSignal;
      result: Deferred<number>;
    }> = [];

    const value = $state((signal: AbortSignal) => {
      const current = revision.value;
      const result = deferred<number>();
      requests.push({ signal, result });
      return result.promise.then(next => next + current);
    });

    await attachAsyncRuntime();
    revision.value = 1;

    expect(requests).toHaveLength(2);
    expect(requests[0].signal.aborted).toBe(true);
    expect(requests[1].signal.aborted).toBe(false);

    requests[0].result.resolve(10);
    await flushPromises();

    expect(isPendingInternal(value)).toBe(true);

    requests[1].result.resolve(20);
    await flushPromises();

    expect(value.value).toBe(21);
    expect(isPendingInternal(value)).toBe(false);
  });

  it("accepts a synchronous result on a later async rerun", async () => {
    const revision = $state(0);
    const initial = deferred<number>();

    const value = $state(() => {
      const current = revision.value;
      return current === 0 ? initial.promise : 42;
    });

    await attachAsyncRuntime();
    revision.value = 1;

    expect(value.value).toBe(42);
    expect(isPendingInternal(value)).toBe(false);
  });

  it("stores a normal initializer error after an attached rerun", async () => {
    const revision = $state(0);
    const initial = deferred<number>();
    const failure = new Error("rerun failed");

    const value = $state(() => {
      const current = revision.value;
      if (current === 0) return initial.promise;
      throw failure;
    });

    await attachAsyncRuntime();
    revision.value = 1;

    expect(isPendingInternal(value)).toBe(false);
    expect(() => value.value).toThrow(failure);
  });

  it("retries when an attached initializer reads a tracked pending state", async () => {
    const dependencyRequest = deferred<number>();
    const dependency = $state(() => dependencyRequest.promise);
    const revision = $state(0);
    const initial = deferred<number>();

    const value = $state(() => {
      const current = revision.value;
      return current === 0 ? initial.promise : dependency.value + 1;
    });

    await attachAsyncRuntime();
    revision.value = 1;

    expect(isPendingInternal(value)).toBe(true);

    dependencyRequest.resolve(5);
    await flushPromises();

    expect(value.value).toBe(6);
    expect(isPendingInternal(value)).toBe(false);
  });

  it("waits for an untracked pending read before rerunning", async () => {
    const dependencyRequest = deferred<number>();
    const dependency = $state(() => dependencyRequest.promise);
    const revision = $state(0);
    const initial = deferred<number>();

    const value = $state(() => {
      const current = revision.value;
      return current === 0
        ? initial.promise
        : untrack(() => dependency.value + 1);
    });

    await attachAsyncRuntime();
    revision.value = 1;

    expect(isPendingInternal(value)).toBe(true);

    dependencyRequest.resolve(8);
    await flushPromises();

    expect(value.value).toBe(9);
    expect(isPendingInternal(value)).toBe(false);
  });

  it("surfaces a rejected untracked pending read", async () => {
    const dependencyRequest = deferred<number>();
    const dependency = $state(() => dependencyRequest.promise);
    const revision = $state(0);
    const initial = deferred<number>();
    const failure = new Error("external dependency failed");

    const value = $state(() => {
      const current = revision.value;
      return current === 0
        ? initial.promise
        : untrack(() => dependency.value + 1);
    });

    await attachAsyncRuntime();
    revision.value = 1;

    dependencyRequest.reject(failure);
    await flushPromises();

    expect(isPendingInternal(value)).toBe(false);
    expect(() => value.value).toThrow(failure);
  });

  it("keeps a rejected Promise pending when its rejection is a tracked pending read", async () => {
    const dependencyRequest = deferred<number>();
    const dependency = $state(() => dependencyRequest.promise);
    const revision = $state(0);
    const initial = deferred<number>();

    const value = $state(() => {
      const current = revision.value;
      if (current === 0) return initial.promise;

      try {
        return dependency.value + 1;
      } catch (cause) {
        return Promise.reject(cause);
      }
    });

    await attachAsyncRuntime();
    revision.value = 1;

    expect(isPendingInternal(value)).toBe(true);

    dependencyRequest.resolve(12);
    await flushPromises();

    expect(value.value).toBe(13);
    expect(isPendingInternal(value)).toBe(false);
  });

  it("handles a throwing then getter on an attached rerun", async () => {
    const revision = $state(0);
    const initial = deferred<number>();
    const failure = new Error("then getter failed");
    const brokenThenable = Object.defineProperty({}, "then", {
      get() {
        throw failure;
      },
    }) as PromiseLike<number>;

    const value = $state(() => {
      const current = revision.value;
      return current === 0 ? initial.promise : brokenThenable;
    });

    await attachAsyncRuntime();
    revision.value = 1;

    expect(isPendingInternal(value)).toBe(false);
    expect(() => value.value).toThrow(failure);
  });

  it("handles rejected requests after attachment and can recover", async () => {
    const revision = $state(0);
    const requests: Deferred<number>[] = [];

    const value = $state(() => {
      revision.value;
      const request = deferred<number>();
      requests.push(request);
      return request.promise;
    });

    await attachAsyncRuntime();
    revision.value = 1;

    expect(requests).toHaveLength(2);
    const failure = new Error("request failed");
    requests[1].reject(failure);
    await flushPromises();

    expect(isPendingInternal(value)).toBe(false);
    expect(() => value.value).toThrow(failure);

    revision.value = 2;
    expect(requests).toHaveLength(3);

    requests[2].resolve(17);
    await flushPromises();

    expect(value.value).toBe(17);
    expect(isPendingInternal(value)).toBe(false);
  });

  it("does not restart after its owner is disposed", async () => {
    const revision = $state(0);
    const owner = createOwner(null);
    const requests: Array<{
      signal: AbortSignal;
      result: Deferred<number>;
    }> = [];

    const value = runWithOwner(owner, () =>
      $state((signal: AbortSignal) => {
        const current = revision.value;
        const result = deferred<number>();
        requests.push({ signal, result });
        return result.promise.then(next => next + current);
      }),
    );

    await attachAsyncRuntime();
    requests[0].result.resolve(1);
    await flushPromises();

    revision.value = 1;
    expect(requests).toHaveLength(2);

    disposeOwner(owner);

    expect(requests[1].signal.aborted).toBe(true);

    revision.value = 2;
    expect(requests).toHaveLength(2);

    requests[1].result.resolve(2);
    await flushPromises();

    expect(isPendingInternal(value)).toBe(false);
    expect(() => value.value).toThrow(PendingReadError);
  });

  it("stores an unrelated PendingReadError rejected by a Promise", async () => {
    const revision = $state(0);
    const initial = deferred<number>();
    const external = deferred<number>();
    const source = node();
    let suspendOnce = false;

    const value = $state(() => {
      const current = revision.value;
      if (current === 0) return initial.promise;

      if (!suspendOnce) {
        suspendOnce = true;
        return Promise.reject(new PendingReadError(external.promise, source));
      }

      return 2;
    });

    await attachAsyncRuntime();
    revision.value = 1;

    expect(isPendingInternal(value)).toBe(true);

    external.resolve(1);
    await flushPromises();

    expect(isPendingInternal(value)).toBe(false);
    expect(() => value.value).toThrow(PendingReadError);
  });
});
