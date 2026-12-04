// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { ASYNC_DATA_SSR_KEY } from "../../src/const";
import { createOwner, disposeOwner, runWithOwner } from "../../src/life-cycle/owner";
import { $computed } from "../../src/reactivity/computed";
import { isPendingInternal } from "../../src/reactivity/async/pending";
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

describe("computed async hydration branches", () => {
  it("keeps a synchronous getter result instead of consuming an async hydration slot", () => {
    setHydrationValues({
      "0.": serializeAsyncHydrationValue("stale server value"),
    });

    const owner = createOwner(null);
    let calls = 0;

    try {
      const value = runWithOwner(owner, () => {
        initializeAsyncHydrationRuntime();
        return $computed(() => {
          calls++;
          return 42;
        });
      });

      expect(value.value).toBe(42);
      expect(calls).toBe(1);
    } finally {
      disposeOwner(owner);
      clearHydrationValues();
    }
  });

  it("surfaces rejection from a live hydrated generator after rendering its server snapshot", async () => {
    setHydrationValues({
      "0.": serializeAsyncHydrationValue("server snapshot"),
    });

    const owner = createOwner(null);
    const gate = deferred<void>();
    const failure = new Error("hydrated generator failed");
    let calls = 0;

    try {
      const value = runWithOwner(owner, () => {
        initializeAsyncHydrationRuntime();
        return $computed(function* () {
          calls++;
          yield gate.promise;
          return "client result";
        });
      });

      expect(value.value).toBe("server snapshot");
      expect(calls).toBe(1);
      expect(isPendingInternal(value)).toBe(false);

      gate.reject(failure);
      await flushPromises();

      expect(() => value.value).toThrow(failure);
      expect(isPendingInternal(value)).toBe(false);
    } finally {
      disposeOwner(owner);
      clearHydrationValues();
    }
  });

  it("keeps a computed pending when its async result rejects with a tracked dependency suspension", async () => {
    const request = deferred<number>();
    const source = $state(() => request.promise);
    const doubled = $computed(() => {
      try {
        return Promise.resolve(source.value * 2);
      } catch (cause) {
        if (cause instanceof PendingReadError) return Promise.reject(cause);
        throw cause;
      }
    });

    await flushPromises();

    expect(isPendingInternal(source)).toBe(true);
    expect(isPendingInternal(doubled)).toBe(true);

    request.resolve(21);
    await flushPromises();

    expect(source.value).toBe(21);
    expect(doubled.value).toBe(42);
    expect(isPendingInternal(source)).toBe(false);
    expect(isPendingInternal(doubled)).toBe(false);
  });
});
