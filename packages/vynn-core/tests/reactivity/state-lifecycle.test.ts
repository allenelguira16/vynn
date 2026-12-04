import { describe, expect, it } from "vitest";

import { isPendingInternal } from "../../src/reactivity/async/pending";
import { $effect } from "../../src/reactivity/effect";
import { $state, createStateValue } from "../../src/reactivity/state";
import { createOwner, disposeOwner, runWithOwner } from "../../src/life-cycle/owner";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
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

describe("reactivity/state lifecycle", () => {
  it("reacts to dependency changes across successive async initializer runs", async () => {
    const revision = $state(1);
    const requests: Array<{
      revision: number;
      signal: AbortSignal;
      resolve: (value: number) => void;
    }> = [];

    const value = $state((signal: AbortSignal) => {
      const currentRevision = revision.value;
      return new Promise<number>(resolve => {
        requests.push({ revision: currentRevision, signal, resolve });
      });
    });

    expect(requests.map(request => request.revision)).toEqual([1]);
    expect(isPendingInternal(value)).toBe(true);

    requests[0].resolve(10);
    await flushPromises();

    expect(value.value).toBe(10);
    expect(isPendingInternal(value)).toBe(false);

    revision.value = 2;

    expect(requests.map(request => request.revision)).toEqual([1, 2]);
    expect(isPendingInternal(value)).toBe(true);

    requests[1].resolve(20);
    await flushPromises();

    expect(value.value).toBe(20);
    expect(isPendingInternal(value)).toBe(false);
  });

  it("invalidates an in-flight initializer when a manual write replaces it", async () => {
    const request = deferred<number>();
    let signal!: AbortSignal;
    const value = $state((currentSignal: AbortSignal) => {
      signal = currentSignal;
      return request.promise;
    });

    expect(isPendingInternal(value)).toBe(true);
    expect(signal.aborted).toBe(false);

    value.value = 7;

    expect(signal.aborted).toBe(true);
    expect(value.value).toBe(7);
    expect(isPendingInternal(value)).toBe(false);

    request.resolve(99);
    await flushPromises();

    expect(value.value).toBe(7);
  });

  it("aborts an async initializer when its owner is disposed", async () => {
    const request = deferred<number>();
    const owner = createOwner(null);
    let signal!: AbortSignal;

    const value = runWithOwner(owner, () =>
      $state((currentSignal: AbortSignal) => {
        signal = currentSignal;
        return request.promise;
      }),
    );

    expect(isPendingInternal(value)).toBe(true);
    expect(signal.aborted).toBe(false);

    disposeOwner(owner);

    expect(signal.aborted).toBe(true);
    expect(isPendingInternal(value)).toBe(false);

    request.resolve(12);
    await flushPromises();

    expect(isPendingInternal(value)).toBe(false);
  });

  it("resumes a state initializer after a tracked dependency suspends", async () => {
    const request = deferred<number>();
    const source = $state(() => request.promise);
    const doubled = $state(() => source.value * 2);

    expect(isPendingInternal(source)).toBe(true);
    expect(isPendingInternal(doubled)).toBe(true);

    request.resolve(6);
    await flushPromises();

    expect(source.value).toBe(6);
    expect(doubled.value).toBe(12);
    expect(isPendingInternal(source)).toBe(false);
    expect(isPendingInternal(doubled)).toBe(false);
  });

  it("notifies consumers when an internal state value changes", async () => {
    const value = createStateValue("before");
    const seen: string[] = [];
    const stop = $effect(() => {
      seen.push(value.value);
    });

    await flushPromises();
    value.value = "after";
    await flushPromises();

    expect(seen).toEqual(["before", "after"]);
    stop();
  });
});
