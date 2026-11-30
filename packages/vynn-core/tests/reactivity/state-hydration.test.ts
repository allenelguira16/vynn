// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { ASYNC_DATA_SSR_KEY } from "../../src/const";
import { createOwner, disposeOwner, runWithOwner } from "../../src/life-cycle/owner";
import { PendingReadError } from "../../src/reactivity/async/pending-error";
import { isPendingInternal } from "../../src/reactivity/async/pending";
import { $state } from "../../src/reactivity/state";
import { initializeAsyncHydrationRuntime } from "../../src/runtime/async/hydration";
import { serializeAsyncHydrationValue } from "../../src/runtime/async/serialization";

function setHydrationValues(values: Record<string, unknown>): void {
  (window as unknown as Record<string, unknown>)[ASYNC_DATA_SSR_KEY] = values;
}

function clearHydrationValues(): void {
  delete (window as unknown as Record<string, unknown>)[ASYNC_DATA_SSR_KEY];
}

async function attachAsyncStateRuntime(): Promise<void> {
  await import("../../src/reactivity/state-async");
  await Promise.resolve();
  await Promise.resolve();
}

describe("reactivity/state.ts hydration", () => {
  it("uses the serialized value when an ownerless async state is first read", async () => {
    clearHydrationValues();

    let signal!: AbortSignal;
    const state = $state((currentSignal: AbortSignal) => {
      signal = currentSignal;
      return new Promise<number>(() => {});
    });

    await attachAsyncStateRuntime();

    setHydrationValues({
      "0.": serializeAsyncHydrationValue(0),
    });

    const owner = createOwner(null);

    runWithOwner(owner, () => {
      initializeAsyncHydrationRuntime();

      expect(state.value).toBe(0);
    });

    expect(signal.aborted).toBe(true);
    expect(isPendingInternal(state)).toBe(false);

    disposeOwner(owner);
    clearHydrationValues();
  });

  it("remains pending when the active owner has no serialized value", async () => {
    clearHydrationValues();

    const state = $state(() => new Promise<number>(() => {}));
    await attachAsyncStateRuntime();

    const owner = createOwner(null);

    runWithOwner(owner, () => {
      initializeAsyncHydrationRuntime();

      expect(() => state.value).toThrow(PendingReadError);
    });

    expect(isPendingInternal(state)).toBe(true);

    disposeOwner(owner);
    clearHydrationValues();
  });
});
