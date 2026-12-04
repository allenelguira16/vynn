// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { ASYNC_DATA_SSR_KEY } from "../../src/const";
import { createOwner, disposeOwner, runWithOwner } from "../../src/life-cycle/owner";
import { $computed } from "../../src/reactivity/computed";
import { isPending, isPendingInternal } from "../../src/reactivity/async/pending";
import { PendingReadError } from "../../src/reactivity/async/pending-error";
import { $state } from "../../src/reactivity/state";
import {
  getAsyncResourceValues,
  initializeAsyncRuntime,
} from "../../src/runtime/async/runtime";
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

describe("computed coverage branches", () => {
  it("completes a hydration probe after a non-pending getter error", () => {
    setHydrationValues({
      "0.": serializeAsyncHydrationValue("unused server value"),
    });

    const owner = createOwner(null);
    const failure = new Error("hydration probe failed");

    try {
      const value = runWithOwner(owner, () => {
        initializeAsyncHydrationRuntime();
        return $computed(() => {
          throw failure;
        });
      });

      expect(() => value.value).toThrow(failure);
    } finally {
      disposeOwner(owner);
      clearHydrationValues();
    }
  });

  it("keeps a generator alive when an ownerless nested resource consumes the hydration slot", async () => {
    setHydrationValues({
      "0.": serializeAsyncHydrationValue(21),
    });

    const owner = createOwner(null);
    const gate = deferred<void>();
    // Create this state outside the computed. Its ownerless read claims the
    // first hydration slot when the generator executes under the render owner.
    const nested = $state<number>(() => new Promise(() => {}));

    try {
      const value = runWithOwner(owner, () => {
        initializeAsyncHydrationRuntime();
        return $computed(function* () {
          const initial = nested.value;
          yield gate.promise;
          return initial * 2;
        });
      });

      expect(() => value.value).toThrow(PendingReadError);
      expect(isPendingInternal(value)).toBe(true);

      gate.resolve();
      await flushPromises();

      expect(value.value).toBe(42);
      expect(isPendingInternal(value)).toBe(false);
    } finally {
      disposeOwner(owner);
      clearHydrationValues();
    }
  });

  it("refreshes pending computed state through isPending before and after settlement", async () => {
    const request = deferred<number>();
    const value = $computed(() => request.promise);

    expect(isPending(value)).toBe(true);

    request.resolve(17);
    await flushPromises();

    expect(isPending(value)).toBe(false);
    expect(value.value).toBe(17);
  });

  it("exposes the pending promise to an SSR boundary through isPending", async () => {
    const originalSSR = import.meta.env.SSR;
    const request = deferred<number>();

    vi.stubEnv("SSR", true);
    try {
      const value = $computed(() => request.promise);

      expect(() => isPending(value)).toThrow(PendingReadError);
      expect(isPendingInternal(value)).toBe(true);

      request.resolve(23);
      await flushPromises();

      expect(isPending(value)).toBe(false);
      expect(value.value).toBe(23);
    } finally {
      vi.stubEnv("SSR", originalSSR);
    }
  });

  it("serializes a resolved async computed value into its active SSR resource registry", async () => {
    const originalSSR = import.meta.env.SSR;
    const request = deferred<number>();
    const owner = createOwner(null);

    vi.stubEnv("SSR", true);
    try {
      const value = runWithOwner(owner, () => {
        initializeAsyncRuntime();
        return $computed(() => request.promise);
      });

      expect(isPendingInternal(value)).toBe(true);

      request.resolve(31);
      await flushPromises();

      expect(runWithOwner(owner, () => value.value)).toBe(31);
      expect(getAsyncResourceValues(owner)).toEqual({ "0.": 31 });
    } finally {
      disposeOwner(owner);
      vi.stubEnv("SSR", originalSSR);
    }
  });
});
