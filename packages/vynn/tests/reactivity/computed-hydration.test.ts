// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { ASYNC_DATA_SSR_KEY } from "@vynn/render/internal/const";
import { createOwner, disposeOwner, runWithOwner } from "@vynn/reactivity/internal/life-cycle/owner";
import { $computed } from "@vynn/reactivity/internal/reactivity/computed";
import { initializeAsyncHydrationRuntime } from "@vynn/reactivity/internal/resource/hydration";
import { deserializeAsyncHydrationValue, serializeAsyncHydrationValue } from "@vynn/server-function/serialization";

function setHydrationValues(values: Record<string, unknown>): void {
  (window as unknown as Record<string, unknown>)[ASYNC_DATA_SSR_KEY] = values;
}

function clearHydrationValues(): void {
  delete (window as unknown as Record<string, unknown>)[ASYNC_DATA_SSR_KEY];
}

describe("reactivity/computed.ts hydration", () => {
  it("does not evaluate an owned getter twice when there is no server value", () => {
    clearHydrationValues();
    const owner = createOwner(null);
    let calls = 0;

    const value = runWithOwner(owner, () => {
      initializeAsyncHydrationRuntime(deserializeAsyncHydrationValue);
      return $computed(() => {
        calls++;
        return 42;
      });
    });

    expect(value.value).toBe(42);
    expect(calls).toBe(1);

    disposeOwner(owner);
    clearHydrationValues();
  });

  it("uses the serialized value from the server after probing an async getter", () => {
    setHydrationValues({
      "0.": serializeAsyncHydrationValue("server value"),
    });
    const owner = createOwner(null);
    let calls = 0;
    let probeSignal!: AbortSignal;

    const value = runWithOwner(owner, () => {
      initializeAsyncHydrationRuntime(deserializeAsyncHydrationValue);
      return $computed((signal: AbortSignal) => {
        calls++;
        probeSignal = signal;
        return Promise.resolve("client value");
      });
    });

    expect(value.value).toBe("server value");
    expect(calls).toBe(1);
    expect(probeSignal.aborted).toBe(true);

    disposeOwner(owner);
    clearHydrationValues();
  });

  it("consumes a server value for an async computed created without an owner", () => {
    setHydrationValues({
      "0.": serializeAsyncHydrationValue("server singleton"),
    });
    let signal!: AbortSignal;
    const value = $computed((currentSignal: AbortSignal) => {
      signal = currentSignal;
      return new Promise<string>(() => {});
    });
    const owner = createOwner(null);

    runWithOwner(owner, () => {
      initializeAsyncHydrationRuntime(deserializeAsyncHydrationValue);
      expect(value.value).toBe("server singleton");
    });

    expect(signal.aborted).toBe(true);

    disposeOwner(owner);
    clearHydrationValues();
  });

  it("throws a clear error when reading a computed disposed before it initialized", () => {
    const owner = createOwner(null);
    const failure = new Error("getter failed");
    const value = runWithOwner(owner, () => $computed(() => {
      throw failure;
    }));

    expect(() => value.value).toThrow(failure);

    disposeOwner(owner);

    expect(() => value.value).toThrow(
      "Cannot read a computed value after its owner was disposed before initialization.",
    );
  });
});
