// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { ASYNC_DATA_SSR_KEY } from "../../src/const";
import { createOwner, disposeOwner, runWithOwner } from "../../src/life-cycle/owner";
import { node } from "../../src/reactivity/graph";
import { isPending, isPendingInternal } from "../../src/reactivity/async/pending";
import { PendingReadError } from "../../src/reactivity/async/pending-error";
import { $state } from "../../src/reactivity/state";
import { initializeAsyncHydrationRuntime } from "../../src/runtime/async/hydration";
import { serializeAsyncHydrationValue } from "../../src/runtime/async/serialization";

function setHydrationValues(values: Record<string, unknown>): void {
  (window as unknown as Record<string, unknown>)[ASYNC_DATA_SSR_KEY] = values;
}

function clearHydrationValues(): void {
  delete (window as unknown as Record<string, unknown>)[ASYNC_DATA_SSR_KEY];
}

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

describe("state coverage branches", () => {
  it("refreshes pending state and exposes its promise to an SSR boundary", async () => {
    const originalSSR = import.meta.env.SSR;
    const request = deferred<number>();
    const value = $state(() => request.promise);

    expect(isPending(value)).toBe(true);

    vi.stubEnv("SSR", true);
    try {
      expect(() => isPending(value)).toThrow(PendingReadError);
    } finally {
      vi.stubEnv("SSR", originalSSR);
    }

    request.resolve(13);
    await flushPromises();

    expect(isPending(value)).toBe(false);
    expect(value.value).toBe(13);
  });

  it("keeps a state pending when an external wait rejects with a tracked dependency suspension", async () => {
    const sourceRequest = deferred<number>();
    const source = $state(() => sourceRequest.promise);
    const externalRequest = deferred<void>();
    const externalSource = node();
    let trackedPending!: PendingReadError;

    const value = $state(() => {
      try {
        return source.value * 2;
      } catch (cause) {
        if (!(cause instanceof PendingReadError)) throw cause;
        trackedPending = cause;
        throw new PendingReadError(externalRequest.promise, externalSource);
      }
    });

    expect(isPendingInternal(value)).toBe(true);

    externalRequest.reject(trackedPending);
    await flushPromises();

    expect(isPendingInternal(value)).toBe(true);

    sourceRequest.resolve(9);
    await flushPromises();

    expect(value.value).toBe(18);
    expect(isPendingInternal(value)).toBe(false);
  });

  it("recovers when an async initializer promise rejects with a tracked dependency suspension", async () => {
    const sourceRequest = deferred<number>();
    const source = $state(() => sourceRequest.promise);

    const value = $state(() => {
      try {
        return Promise.resolve(source.value * 2);
      } catch (cause) {
        if (cause instanceof PendingReadError) return Promise.reject(cause);
        throw cause;
      }
    });

    await flushPromises();

    expect(isPendingInternal(source)).toBe(true);
    expect(isPendingInternal(value)).toBe(true);

    sourceRequest.resolve(11);
    await flushPromises();

    expect(source.value).toBe(11);
    expect(value.value).toBe(22);
    expect(isPendingInternal(source)).toBe(false);
    expect(isPendingInternal(value)).toBe(false);
  });

  it("surfaces a rejection from the live hydrated state generator", async () => {
    setHydrationValues({
      "0.": serializeAsyncHydrationValue("server snapshot"),
    });

    const originalSSR = import.meta.env.SSR;
    vi.stubEnv("SSR", false);
    const owner = createOwner(null);
    const gate = deferred<void>();
    const failure = new Error("hydrated state generator failed");

    try {
      const value = runWithOwner(owner, () => {
        initializeAsyncHydrationRuntime();
        return $state(function* () {
          yield gate.promise;
          return "client result";
        });
      });

      expect(value.value).toBe("server snapshot");

      gate.reject(failure);
      await flushPromises();

      expect(() => value.value).toThrow(failure);
      expect(isPendingInternal(value)).toBe(false);
    } finally {
      disposeOwner(owner);
      vi.stubEnv("SSR", originalSSR);
      clearHydrationValues();
    }
  });

  it("aborts the hydration probe for a generator that completes synchronously", () => {
    setHydrationValues({
      "0.": serializeAsyncHydrationValue("server snapshot"),
    });

    const owner = createOwner(null);

    try {
      const value = runWithOwner(owner, () => {
        initializeAsyncHydrationRuntime();
        return $state(function* () {
          yield* [];
          return "client result";
        });
      });

      expect(value.value).toBe("server snapshot");
    } finally {
      disposeOwner(owner);
      clearHydrationValues();
    }
  });
});
