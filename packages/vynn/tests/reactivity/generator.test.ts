// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

import { $computed } from "@vynn/reactivity";
import { bindOwner, enterAsyncBoundary } from "@vynn/reactivity";
import { $effect } from "@vynn/reactivity";
import { $state } from "@vynn/reactivity";
import { $store } from "@vynn/reactivity";
import { ASYNC_DATA_SSR_KEY } from "@vynn/render";
import { createOwner, disposeOwner, runWithOwner } from "@vynn/reactivity";
import {
  hasAsyncResourceValue,
  initializeAsyncRuntime,
  peekAsyncResourceID,
  setAsyncHydrationProbe,
  setAsyncValueDeserializer,
} from "@vynn/reactivity";
import { withFakeAsyncApis } from "@vynn/reactivity";

function createGate() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => {
    resolve = done;
  });

  return { promise, resolve };
}

async function flushPromises(): Promise<void> {
  for (let index = 0; index < 8; index++) {
    await Promise.resolve();
  }
}

describe("reactivity generators", () => {
  it("tracks computed dependencies after multiple yields", async () => {
    const baseCount = $state(1);
    const gate = createGate();

    const count = $computed(function* () {
      yield gate.promise;
      yield Promise.resolve();
      return baseCount.value;
    });

    expect(() => count.value).toThrow();
    gate.resolve();
    await flushPromises();

    expect(count.value).toBe(1);
    baseCount.value = 2;
    await flushPromises();
    expect(count.value).toBe(2);
  });

  it("tracks post-yield dependencies while hydrating a server-rendered generator value", async () => {
    const originalSSR = import.meta.env.SSR;
    vi.stubEnv("SSR", false);

    const baseCount = $state(1);
    const owner = createOwner(null);
    const resourceID = peekAsyncResourceID(owner);
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");

    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        [ASYNC_DATA_SSR_KEY]: {
          [resourceID as string]: 99,
        },
      },
    });

    try {
      runWithOwner(owner, () => {
        initializeAsyncRuntime();
        setAsyncValueDeserializer(value => value);
        setAsyncHydrationProbe(withFakeAsyncApis);
      });

      expect(hasAsyncResourceValue(resourceID, owner)).toBe(true);

      const count = runWithOwner(owner, () =>
        $computed(function* () {
          yield new Promise<void>(resolve => setTimeout(resolve, 1));
          return baseCount.value;
        }),
      );

      // Hydration can render the server value before the live generator settles.
      expect(count.value).toBe(99);

      // Changes during the wait are picked up by the read after yield.
      baseCount.value = 2;
      await new Promise(resolve => setTimeout(resolve, 15));
      expect(count.value).toBe(2);

      // Once read, the value is a real dependency and starts a fresh generator.
      baseCount.value = 3;
      await new Promise(resolve => setTimeout(resolve, 15));
      expect(count.value).toBe(3);
    } finally {
      disposeOwner(owner);
      vi.stubEnv("SSR", originalSSR);
      setAsyncHydrationProbe(callback => callback());
      setAsyncValueDeserializer(value => value);

      if (originalWindow) {
        Object.defineProperty(globalThis, "window", originalWindow);
      } else {
        Reflect.deleteProperty(globalThis, "window");
      }
    }
  });

  it("tracks async state initializer dependencies after a yield", async () => {
    const baseCount = $state(1);
    const gate = createGate();

    const count = $state(function* () {
      yield gate.promise;
      return baseCount.value;
    });

    expect(() => count.value).toThrow();
    gate.resolve();
    await flushPromises();

    expect(count.value).toBe(1);
    baseCount.value = 2;
    await flushPromises();
    expect(count.value).toBe(2);
  });

  it("supports generator-based async store initializers", async () => {
    const baseCount = $state(1);
    const gate = createGate();

    const store = $store(function* () {
      yield gate.promise;
      return { count: baseCount.value };
    });

    expect(() => store.count).toThrow();
    gate.resolve();
    await flushPromises();

    expect(store.count).toBe(1);
    baseCount.value = 2;
    await flushPromises();
    expect(store.count).toBe(2);
  });

  it("tracks async state initializer dependencies after yield during hydration", async () => {
    const originalSSR = import.meta.env.SSR;
    vi.stubEnv("SSR", false);

    const baseCount = $state(1);
    const owner = createOwner(null);
    const resourceID = peekAsyncResourceID(owner);
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");

    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        [ASYNC_DATA_SSR_KEY]: {
          [resourceID as string]: 99,
        },
      },
    });

    try {
      runWithOwner(owner, () => {
        initializeAsyncRuntime();
        setAsyncValueDeserializer(value => value);
        setAsyncHydrationProbe(withFakeAsyncApis);
      });

      expect(hasAsyncResourceValue(resourceID, owner)).toBe(true);

      const count = runWithOwner(owner, () =>
        $state(function* () {
          yield new Promise<void>(resolve => setTimeout(resolve, 10));
          return baseCount.value;
        }),
      );

      expect(count.value).toBe(99);

      baseCount.value = 2;
      await new Promise(resolve => setTimeout(resolve, 15));
      expect(count.value).toBe(2);

      baseCount.value = 3;
      await new Promise(resolve => setTimeout(resolve, 15));
      expect(count.value).toBe(3);
    } finally {
      disposeOwner(owner);
      vi.stubEnv("SSR", originalSSR);
      setAsyncHydrationProbe(callback => callback());
      setAsyncValueDeserializer(value => value);

      if (originalWindow) {
        Object.defineProperty(globalThis, "window", originalWindow);
      } else {
        Reflect.deleteProperty(globalThis, "window");
      }
    }
  });

  it("tracks effect dependencies after a yield", async () => {
    const baseCount = $state(1);
    const gate = createGate();
    const values: number[] = [];

    const stop = $effect(function* () {
      yield gate.promise;
      values.push(baseCount.value);
    });

    await flushPromises();
    expect(values).toEqual([]);
    gate.resolve();
    await flushPromises();

    expect(values).toEqual([1]);
    baseCount.value = 2;
    await flushPromises();
    expect(values).toEqual([1, 2]);
    stop();
  });

  it("closes stale generators and ignores their eventual results", async () => {
    const baseCount = $state(0);
    const gates = [createGate(), createGate()];
    const closed: number[] = [];

    const count = $computed(function* () {
      const current = baseCount.value;
      try {
        yield gates[current].promise;
        return current;
      } finally {
        closed.push(current);
      }
    });

    baseCount.value = 1;
    expect(closed).toEqual([0]);
    expect(() => count.value).toThrow();

    gates[0].resolve();
    await flushPromises();
    expect(() => count.value).toThrow();

    gates[1].resolve();
    await flushPromises();
    expect(count.value).toBe(1);
    expect(closed).toEqual([0, 1]);
  });

  it("aborts the previous signal before closing a stale generator", () => {
    const baseCount = $state(0);
    const gates = [createGate(), createGate()];
    const aborted: boolean[] = [];

    const count = $computed(function* (signal) {
      const current = baseCount.value;
      try {
        yield gates[current].promise;
        return current;
      } finally {
        aborted.push(signal.aborted);
      }
    });

    baseCount.value = 1;

    expect(aborted).toEqual([true]);
    expect(() => count.value).toThrow();
  });

  it("allows owner-bound event handlers to update committed async state while it refreshes", async () => {
    const version = $state(0);
    const gates = [createGate(), createGate()];
    const owner = createOwner(null);

    const { count, increment } = runWithOwner(owner, () => {
      enterAsyncBoundary(() => {});
      const count = $state(function* () {
        const current = version.value;
        yield gates[current].promise;
        return current;
      });
      return {
        count,
        increment: bindOwner(() => count.value++),
      };
    });

    expect(() => count.value).toThrow();

    gates[0].resolve();
    await flushPromises();
    expect(count.value).toBe(0);

    // The dependency change starts a new generator run, but the last
    // committed value remains available to imperative event handlers.
    version.value = 1;
    expect(() => increment()).not.toThrow();
    expect(count.value).toBe(1);

    // The cancelled generator must not overwrite the explicit state update.
    gates[1].resolve();
    await flushPromises();
    expect(count.value).toBe(1);

    disposeOwner(owner);
  });

  it("throws rejected yielded promises back into the generator", async () => {
    const failure = new Error("request failed");

    const value = $computed(function* () {
      try {
        yield Promise.reject(failure);
      } catch (cause) {
        expect(cause).toBe(failure);
      }
      yield Promise.resolve();
      return 42;
    });

    await flushPromises();
    expect(value.value).toBe(42);
  });

  it("closes an effect generator when its dependencies change", async () => {
    const baseCount = $state(0);
    const gates = [createGate(), createGate()];
    const values: number[] = [];
    const closed: number[] = [];

    const stop = $effect(function* () {
      const current = baseCount.value;
      try {
        yield gates[current].promise;
        values.push(current);
      } finally {
        closed.push(current);
      }
    });

    baseCount.value = 1;
    await flushPromises();
    expect(closed).toEqual([0]);

    gates[0].resolve();
    await flushPromises();
    expect(values).toEqual([]);

    gates[1].resolve();
    await flushPromises();
    expect(values).toEqual([1]);
    expect(closed).toEqual([0, 1]);
    stop();
  });

  it("runs generator effect finally blocks when an effect is stopped", () => {
    const gate = createGate();
    const closed: string[] = [];

    const stop = $effect(function* () {
      try {
        yield gate.promise;
      } finally {
        closed.push("closed");
      }
    });

    stop();
    expect(closed).toEqual(["closed"]);
  });
});
