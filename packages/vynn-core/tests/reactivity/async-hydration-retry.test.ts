// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { ASYNC_DATA_SSR_KEY } from "../../src/const";
import { createOwner, disposeOwner, runWithOwner } from "../../src/life-cycle/owner";
import { $computed } from "../../src/reactivity/computed";
import { isPendingInternal } from "../../src/reactivity/async/pending";
import { $state } from "../../src/reactivity/state";
import { initializeAsyncHydrationRuntime } from "../../src/runtime/async/hydration";
import {
  peekAsyncResourceID,
} from "../../src/runtime/async/runtime";
import { serializeAsyncHydrationValue } from "../../src/runtime/async/serialization";

function setHydrationValues(values: Record<string, unknown>): void {
  (window as unknown as Record<string, unknown>)[ASYNC_DATA_SSR_KEY] = values;
}

function clearHydrationValues(): void {
  delete (window as unknown as Record<string, unknown>)[ASYNC_DATA_SSR_KEY];
}

async function flushPromises(): Promise<void> {
  for (let index = 0; index < 8; index++) {
    await Promise.resolve();
  }
}

describe("async state and computed hydration retries", () => {
  it("hydrates an ownerless async state on its first read and aborts its client request", () => {
    setHydrationValues({
      "0.": serializeAsyncHydrationValue("server snapshot"),
    });

    let signal!: AbortSignal;
    const state = $state((currentSignal: AbortSignal) => {
      signal = currentSignal;
      return new Promise<string>(() => {});
    });
    const owner = createOwner(null);

    try {
      runWithOwner(owner, () => {
        initializeAsyncHydrationRuntime();
        expect(state.value).toBe("server snapshot");
      });

      expect(signal.aborted).toBe(true);
      expect(isPendingInternal(state)).toBe(false);
    } finally {
      disposeOwner(owner);
      clearHydrationValues();
    }
  });

  it("uses a hydrated state snapshot while a nested async dependency is pending", async () => {
    const hydrationValues: Record<string, unknown> = {};
    setHydrationValues(hydrationValues);

    const owner = createOwner(null);
    let resolveSource!: (value: number) => void;

    try {
      const { source, doubled } = runWithOwner(owner, () => {
        initializeAsyncHydrationRuntime();

        const source = $state<number>(() => new Promise(resolve => {
          resolveSource = resolve;
        }));
        const resourceID = peekAsyncResourceID(owner);
        expect(resourceID).toBeDefined();
        hydrationValues[resourceID!] = serializeAsyncHydrationValue(42);

        const doubled = $state(() => source.value * 2);
        return { source, doubled };
      });

      expect(isPendingInternal(source)).toBe(true);
      expect(doubled.value).toBe(42);

      resolveSource(21);
      await flushPromises();

      expect(source.value).toBe(21);
      expect(doubled.value).toBe(42);
      expect(isPendingInternal(source)).toBe(false);
      expect(isPendingInternal(doubled)).toBe(false);
    } finally {
      disposeOwner(owner);
      clearHydrationValues();
    }
  });

  it("retries a computed hydration probe after its async dependency resolves", async () => {
    const hydrationValues: Record<string, unknown> = {};
    setHydrationValues(hydrationValues);

    const owner = createOwner(null);
    let resolveSource!: (value: number) => void;

    try {
      const { source, doubled } = runWithOwner(owner, () => {
        initializeAsyncHydrationRuntime();

        const source = $state<number>(() => new Promise(resolve => {
          resolveSource = resolve;
        }));
        const resourceID = peekAsyncResourceID(owner);
        expect(resourceID).toBeDefined();
        hydrationValues[resourceID!] = serializeAsyncHydrationValue(42);

        const doubled = $computed(() => source.value * 2);
        return { source, doubled };
      });

      expect(isPendingInternal(source)).toBe(true);
      expect(() => doubled.value).toThrow();

      resolveSource(21);
      await flushPromises();

      expect(source.value).toBe(21);
      expect(doubled.value).toBe(42);
      expect(isPendingInternal(doubled)).toBe(false);
    } finally {
      disposeOwner(owner);
      clearHydrationValues();
    }
  });
});
