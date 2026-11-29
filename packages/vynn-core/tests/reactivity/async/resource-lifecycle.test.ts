import { describe, expect, it } from "vitest";

import { createOwner, disposeOwner, runWithOwner } from "../../../src/life-cycle/owner";
import { $computed } from "../../../src/reactivity/computed";
import { PendingReadError } from "../../../src/reactivity/async/pending-error";
import { isPendingInternal } from "../../../src/reactivity/async/pending";
import { $state } from "../../../src/reactivity/state";

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;

  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
}

async function flushPromises(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("async resource lifecycle", () => {
  it("aborts an outdated state request and ignores its late result", async () => {
    const revision = $state(0);
    const requests: Array<{
      signal: AbortSignal;
      result: Deferred<number>;
    }> = [];

    const resource = $state((signal: AbortSignal) => {
      const currentRevision = revision.value;
      const result = deferred<number>();
      requests.push({ signal, result });

      return result.promise.then((value) => value + currentRevision);
    });

    expect(requests).toHaveLength(1);
    expect(isPendingInternal(resource)).toBe(true);

    revision.value = 1;

    expect(requests).toHaveLength(2);
    expect(requests[0].signal.aborted).toBe(true);
    expect(requests[1].signal.aborted).toBe(false);

    // Simulate a request implementation that ignores AbortSignal.
    requests[0].result.resolve(10);
    await flushPromises();

    expect(isPendingInternal(resource)).toBe(true);

    requests[1].result.resolve(20);
    await flushPromises();

    expect(resource.value).toBe(21);
    expect(isPendingInternal(resource)).toBe(false);
  });

  it("ignores a stale computed rejection after a newer run has started", async () => {
    const revision = $state(0);
    const requests: Array<{
      signal: AbortSignal;
      result: Deferred<number>;
    }> = [];

    const resource = $computed((signal: AbortSignal) => {
      const currentRevision = revision.value;
      const result = deferred<number>();
      requests.push({ signal, result });

      return result.promise.then((value) => value + currentRevision);
    });

    expect(requests).toHaveLength(1);
    expect(isPendingInternal(resource)).toBe(true);

    revision.value = 1;

    expect(requests).toHaveLength(2);
    expect(requests[0].signal.aborted).toBe(true);
    expect(requests[1].signal.aborted).toBe(false);

    requests[0].result.reject(new Error("outdated request failed"));
    await flushPromises();

    expect(isPendingInternal(resource)).toBe(true);

    requests[1].result.resolve(5);
    await flushPromises();

    expect(resource.value).toBe(6);
    expect(isPendingInternal(resource)).toBe(false);
  });

  it("can recover after more than one failed state request", async () => {
    const revision = $state(0);
    const requests: Deferred<number>[] = [];

    const resource = $state(() => {
      const currentRevision = revision.value;
      const result = deferred<number>();
      requests.push(result);
      return result.promise.then((value) => value + currentRevision);
    });

    const firstError = new Error("first request failed");
    requests[0].reject(firstError);
    await flushPromises();

    expect(isPendingInternal(resource)).toBe(false);
    expect(() => resource.value).toThrow(firstError);

    revision.value = 1;
    expect(requests).toHaveLength(2);
    expect(isPendingInternal(resource)).toBe(true);

    const secondError = new Error("second request failed");
    requests[1].reject(secondError);
    await flushPromises();

    expect(isPendingInternal(resource)).toBe(false);
    expect(() => resource.value).toThrow(secondError);

    revision.value = 2;
    expect(requests).toHaveLength(3);
    expect(isPendingInternal(resource)).toBe(true);

    requests[2].resolve(40);
    await flushPromises();

    expect(resource.value).toBe(42);
    expect(isPendingInternal(resource)).toBe(false);
  });

  it("shares one async state request across multiple computed consumers", async () => {
    const gate = deferred<number>();
    let requestCount = 0;

    const resource = $state(async () => {
      requestCount++;
      return gate.promise;
    });

    const first = $computed(() => resource.value + 1);
    const second = $computed(() => resource.value * 2);

    expect(requestCount).toBe(1);
    expect(isPendingInternal(first)).toBe(true);
    expect(isPendingInternal(second)).toBe(true);

    gate.resolve(21);
    await flushPromises();

    expect(first.value).toBe(22);
    expect(second.value).toBe(42);
    expect(requestCount).toBe(1);
    expect(isPendingInternal(first)).toBe(false);
    expect(isPendingInternal(second)).toBe(false);
  });

  it("disposes resources with their nested owner without affecting the parent", async () => {
    const revision = $state(0);
    const parentOwner = createOwner(null);
    const childOwner = runWithOwner(parentOwner, () => createOwner());
    const parentRequest = deferred<number>();
    const childRequest = deferred<number>();
    let parentSignal!: AbortSignal;
    let childSignal!: AbortSignal;

    const parentResource = runWithOwner(parentOwner, () =>
      $state((signal: AbortSignal) => {
        parentSignal = signal;
        const currentRevision = revision.value;
        return parentRequest.promise.then((value) => value + currentRevision);
      }),
    );

    const childResource = runWithOwner(childOwner, () =>
      $state((signal: AbortSignal) => {
        childSignal = signal;
        const currentRevision = revision.value;
        return childRequest.promise.then((value) => value + currentRevision);
      }),
    );

    disposeOwner(childOwner);

    expect(childSignal.aborted).toBe(true);
    expect(parentSignal.aborted).toBe(false);

    // A request that ignores cancellation must not settle the disposed state.
    childRequest.resolve(10);
    await flushPromises();

    expect(() => childResource.value).toThrow(PendingReadError);

    parentRequest.resolve(20);
    await flushPromises();

    expect(parentResource.value).toBe(20);

    disposeOwner(parentOwner);
    expect(parentSignal.aborted).toBe(false);
  });

  it("aborts an async computed when its owner is disposed and never restarts it", async () => {
    const revision = $state(0);
    const owner = createOwner(null);
    const request = deferred<number>();
    let signal!: AbortSignal;
    let requestCount = 0;

    const resource = runWithOwner(owner, () =>
      $computed((currentSignal: AbortSignal) => {
        signal = currentSignal;
        const currentRevision = revision.value;
        requestCount++;
        return request.promise.then((value) => value + currentRevision);
      }),
    );

    expect(requestCount).toBe(1);
    expect(isPendingInternal(resource)).toBe(true);

    disposeOwner(owner);

    expect(signal.aborted).toBe(true);
    expect(isPendingInternal(resource)).toBe(false);

    revision.value = 1;
    expect(requestCount).toBe(1);

    // Even a promise that ignores the abort signal cannot revive the computed.
    request.resolve(5);
    await flushPromises();

    expect(() => resource.value).toThrow(
      "Cannot read a computed value after its owner was disposed before initialization.",
    );
    expect(requestCount).toBe(1);
  });

  it("keeps a state initializer reactive after a manual value write", async () => {
    const revision = $state(0);
    const owner = createOwner(null);
    const requests: Array<{
      signal: AbortSignal;
      result: Deferred<number>;
    }> = [];

    const resource = runWithOwner(owner, () =>
      $state((signal: AbortSignal) => {
        const currentRevision = revision.value;
        const result = deferred<number>();
        requests.push({ signal, result });
        return result.promise.then((value) => value + currentRevision);
      }),
    );

    expect(requests).toHaveLength(1);

    resource.value = 100;

    expect(resource.value).toBe(100);
    expect(requests[0].signal.aborted).toBe(true);

    // The invalidated request may still resolve, but it no longer owns the cell.
    requests[0].result.resolve(10);
    await flushPromises();

    expect(resource.value).toBe(100);

    revision.value = 1;

    expect(requests).toHaveLength(2);
    expect(requests[1].signal.aborted).toBe(false);
    expect(isPendingInternal(resource)).toBe(true);

    requests[1].result.resolve(20);
    await flushPromises();

    expect(resource.value).toBe(21);
    expect(isPendingInternal(resource)).toBe(false);

    disposeOwner(owner);
  });

  it("disposes nested resources created inside a state initializer with their parent owner", async () => {
    const owner = createOwner(null);
    const nestedStateRequest = deferred<number>();
    const nestedComputedRequest = deferred<number>();
    const parentRequest = deferred<number>();
    const cleanupOrder: string[] = [];
    let nestedStateSignal!: AbortSignal;
    let nestedComputedSignal!: AbortSignal;
    let parentSignal!: AbortSignal;
    let nestedState!: ReturnType<typeof $state<number>>;
    let nestedComputed!: ReturnType<typeof $computed<number>>;

    const parentResource = runWithOwner(owner, () =>
      $state((signal: AbortSignal) => {
        parentSignal = signal;
        parentSignal.addEventListener("abort", () => cleanupOrder.push("parent"));

        nestedState = $state((nestedSignal: AbortSignal) => {
          nestedStateSignal = nestedSignal;
          nestedStateSignal.addEventListener("abort", () => cleanupOrder.push("nested state"));
          return nestedStateRequest.promise;
        });

        nestedComputed = $computed((nestedSignal: AbortSignal) => {
          nestedComputedSignal = nestedSignal;
          nestedComputedSignal.addEventListener("abort", () => cleanupOrder.push("nested computed"));
          return nestedComputedRequest.promise;
        });

        return parentRequest.promise;
      }),
    );

    expect(nestedStateSignal.aborted).toBe(false);
    expect(nestedComputedSignal.aborted).toBe(false);
    expect(parentSignal.aborted).toBe(false);

    disposeOwner(owner);

    expect(cleanupOrder).toEqual(["nested state", "nested computed", "parent"]);
    expect(nestedStateSignal.aborted).toBe(true);
    expect(nestedComputedSignal.aborted).toBe(true);
    expect(parentSignal.aborted).toBe(true);

    // Requests that ignore cancellation must not update any disposed resource.
    nestedStateRequest.resolve(1);
    nestedComputedRequest.resolve(2);
    parentRequest.resolve(3);
    await flushPromises();

    expect(() => nestedState.value).toThrow(PendingReadError);
    expect(() => nestedComputed.value).toThrow(
      "Cannot read a computed value after its owner was disposed before initialization.",
    );
    expect(() => parentResource.value).toThrow(PendingReadError);
  });

  it("disposes async resources depth-first across a nested owner tree", () => {
    const rootOwner = createOwner(null);
    const childOwner = runWithOwner(rootOwner, () => createOwner());
    const leafOwner = runWithOwner(childOwner, () => createOwner());
    const cleanupOrder: string[] = [];
    let rootSignal!: AbortSignal;
    let childSignal!: AbortSignal;
    let leafSignal!: AbortSignal;

    runWithOwner(rootOwner, () =>
      $state((signal: AbortSignal) => {
        rootSignal = signal;
        rootSignal.addEventListener("abort", () => cleanupOrder.push("root"));
        return new Promise<number>(() => {});
      }),
    );

    runWithOwner(childOwner, () =>
      $computed((signal: AbortSignal) => {
        childSignal = signal;
        childSignal.addEventListener("abort", () => cleanupOrder.push("child"));
        return new Promise<number>(() => {});
      }),
    );

    runWithOwner(leafOwner, () =>
      $state((signal: AbortSignal) => {
        leafSignal = signal;
        leafSignal.addEventListener("abort", () => cleanupOrder.push("leaf"));
        return new Promise<number>(() => {});
      }),
    );

    disposeOwner(rootOwner);

    expect(cleanupOrder).toEqual(["leaf", "child", "root"]);
    expect(leafSignal.aborted).toBe(true);
    expect(childSignal.aborted).toBe(true);
    expect(rootSignal.aborted).toBe(true);
  });

});
