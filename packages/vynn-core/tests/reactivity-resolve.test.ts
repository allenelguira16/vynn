import { describe, expect, it } from "vitest";

import { resolve } from "../src";
import { $computed } from "../src/reactivity/computed";
import { $effect } from "../src/reactivity/effect";
import { isTracking } from "../src/reactivity/graph";
import { $state } from "../src/reactivity/state";
import { $store } from "../src/reactivity/store";

function deferred<T>() {
  let settle!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });

  return { promise, resolve: settle };
}

async function flushEffects(): Promise<void> {
  await new Promise<void>((resolve) => queueMicrotask(resolve));
}

describe("resolve()", () => {
  it("resolves reactive refs directly", async () => {
    const state = $state(async () => 10);
    const computed = $computed(() => state.value * 2);

    await expect(resolve(state)).resolves.toBe(10);
    await expect(resolve(computed)).resolves.toBe(20);
  });

  it("resolves async stores directly and returns the store proxy", async () => {
    const store = $store(async () => {
      await Promise.resolve();
      return { count: 30 };
    });

    const result = await resolve(store);

    expect(result).toBe(store);
    expect(result.count).toBe(30);
  });

  it("returns synchronous values and awaits returned Promises from getters", async () => {
    await expect(resolve(() => 42)).resolves.toBe(42);
    await expect(resolve(() => Promise.resolve("ready"))).resolves.toBe("ready");
  });

  it("waits for async state, computed, and store reads", async () => {
    const state = $state(async () => 10);
    const computed = $computed(() => state.value * 2);
    const store = $store(async () => ({ count: 30 }));

    await expect(resolve(() => state.value)).resolves.toBe(10);
    await expect(resolve(() => computed.value)).resolves.toBe(20);
    await expect(resolve(() => store.count)).resolves.toBe(30);
    await expect(resolve(store).then((value) => value.count)).resolves.toBe(30);
  });

  it("resolves synchronous stores without changing their identity", async () => {
    const store = $store({ count: 0 });

    await expect(resolve(store)).resolves.toBe(store);
  });

  it("retries an expression when it encounters multiple pending reads", async () => {
    const firstRequest = deferred<string>();
    const secondRequest = deferred<string>();
    const first = $computed(() => firstRequest.promise);
    const second = $computed(() => secondRequest.promise);
    const result = resolve(() => first.value + " " + second.value);

    let settled = false;
    void result.then(() => {
      settled = true;
    });

    firstRequest.resolve("Hello");
    await Promise.resolve();

    expect(settled).toBe(false);

    secondRequest.resolve("world");

    await expect(result).resolves.toBe("Hello world");
  });

  it("re-reads the expression after an async dependency changes", async () => {
    const id = $state(1);
    const requests = new Map<number, ReturnType<typeof deferred<number>>>();
    const value = $computed(() => {
      const currentId = id.value;
      let request = requests.get(currentId);

      if (!request) {
        request = deferred<number>();
        requests.set(currentId, request);
      }

      return request.promise;
    });

    const result = resolve(() => value.value);

    id.value = 2;

    requests.get(1)!.resolve(1);
    await Promise.resolve();

    requests.get(2)!.resolve(2);

    await expect(result).resolves.toBe(2);
  });

  it("does not subscribe to reads made by the getter", async () => {
    const count = $state(0);
    let effectRuns = 0;
    const trackingStates: boolean[] = [];

    const stop = $effect(() => {
      effectRuns++;
      void resolve(() => {
        trackingStates.push(isTracking());
        return count.value;
      });
    });

    count.value = 1;
    await flushEffects();

    expect(effectRuns).toBe(1);
    expect(trackingStates).toEqual([false]);

    stop();
  });

  it("rejects when an async reactive value fails", async () => {
    const failure = new Error("Request failed.");
    const value = $computed(() => Promise.reject(failure));

    await expect(resolve(value)).rejects.toBe(failure);
  });

  it("preserves synchronous errors from the getter", async () => {
    const failure = new Error("Invalid read.");

    await expect(
      resolve(() => {
        throw failure;
      }),
    ).rejects.toBe(failure);
  });
});
