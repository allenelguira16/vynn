import { describe, expect, it, vi } from "vitest";

import { $computed } from "../../src/reactivity/computed";
import { $effect } from "../../src/reactivity/effect";
import { $state } from "../../src/reactivity/state";
import { $store } from "../../src/reactivity/store";
import { ASYNC_DATA_SSR_KEY } from "../../src/const";
import { createOwner, disposeOwner, runWithOwner } from "../../src/life-cycle/owner";
import {
  initializeAsyncRuntime,
  peekAsyncResourceID,
  setAsyncHydrationProbe,
  setAsyncValueDeserializer,
} from "../../src/runtime/async/runtime";
import { withFakeAsyncApis } from "../../src/utils/fake-async";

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
  it("tracks reads before the first yield but not reads after it", async () => {
    const beforeYield = $state(1);
    const afterYield = $state(10);
    const gate = createGate();

    const count = $computed(function* () {
      const initial = beforeYield.value;
      yield gate.promise;

      const extra = afterYield.value;
      yield Promise.resolve();

      return initial + extra;
    });

    expect(() => count.value).toThrow();

    beforeYield.value = 2;
    afterYield.value = 20;
    gate.resolve();
    await flushPromises();

    expect(count.value).toBe(22);

    afterYield.value = 30;
    await flushPromises();
    expect(count.value).toBe(22);

    beforeYield.value = 3;
    await flushPromises();
    expect(count.value).toBe(33);
  });


  it("keeps computed getter restrictions after the first yield", async () => {
    const count = $computed(function* () {
      yield Promise.resolve();
      $state(0);
      return 1;
    });

    await flushPromises();

    expect(() => count.value).toThrow(
      "[vynn]: $state() cannot be created inside a $computed getter.",
    );
  });

  it("does not track post-yield reads while hydrating a generator value", async () => {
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

      const count = runWithOwner(owner, () =>
        $computed(function* () {
          yield new Promise<void>(resolve => setTimeout(resolve, 1));
          return baseCount.value;
        }),
      );

      // Hydration can render the server value before the live generator settles.
      expect(count.value).toBe(99);

      // The resumed generator reads the latest value, but does not subscribe to it.
      baseCount.value = 2;
      await new Promise(resolve => setTimeout(resolve, 15));
      expect(count.value).toBe(2);

      // The post-yield read is available, but it does not subscribe the generator.
      baseCount.value = 3;
      await new Promise(resolve => setTimeout(resolve, 15));
      expect(count.value).toBe(2);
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


  it("tracks async state initializer dependencies before the first yield", async () => {
    const baseCount = $state(1);
    const gate = createGate();

    const count = $state(function* () {
      const initial = baseCount.value;
      yield gate.promise;
      return initial;
    });

    expect(() => count.value).toThrow();
    baseCount.value = 2;
    expect(() => count.value).toThrow();

    gate.resolve();
    await flushPromises();

    expect(count.value).toBe(2);
  });

  it("does not track state initializer dependencies first read after a yield", async () => {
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
    expect(count.value).toBe(1);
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
    expect(store.count).toBe(1);
  });


  it("tracks async store initializer dependencies before the first yield", async () => {
    const baseCount = $state(1);
    const gate = createGate();

    const store = $store(function* () {
      const initial = baseCount.value;
      yield gate.promise;
      return { count: initial };
    });

    expect(() => store.count).toThrow();
    baseCount.value = 2;
    expect(() => store.count).toThrow();

    gate.resolve();
    await flushPromises();

    expect(store.count).toBe(2);
  });

  it("does not track post-yield state reads during hydration", async () => {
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
      expect(count.value).toBe(2);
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

  it("does not track effect dependencies first read after a yield", async () => {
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
    expect(values).toEqual([1]);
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
