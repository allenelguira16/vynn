import { describe, expect, it, vi } from "vitest";

import { $computed } from "../../src/reactivity/computed";
import { $effect, $renderEffect } from "../../src/reactivity/effect";
import { $state } from "../../src/reactivity/state";
import { $store } from "../../src/reactivity/store";
import { assertSupportedCallback } from "../../src/reactivity/callback";
import { isPending, isPendingInternal } from "../../src/reactivity/async/pending";
import { ASYNC_DATA_SSR_KEY } from "../../src/const";
import { createOwner, disposeOwner, runWithOwner } from "../../src/life-cycle/owner";
import {
  initializeAsyncRuntime,
  peekAsyncResourceID,
  setAsyncHydrationProbe,
  setAsyncValueDeserializer,
} from "../../src/runtime/async/runtime";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => {
    resolve = done;
  });

  return { promise, resolve };
}

async function flushPromises(): Promise<void> {
  for (let index = 0; index < 8; index++) {
    await Promise.resolve();
  }
}

async function flushEffects(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

function setupClientHydration(
  owner: ReturnType<typeof createOwner>,
  resourceID: string | undefined,
  value: unknown,
): () => void {
  const originalSSR = import.meta.env.SSR;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");

  vi.stubEnv("SSR", false);
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      [ASYNC_DATA_SSR_KEY]: {
        [resourceID as string]: value,
      },
    },
  });

  runWithOwner(owner, () => {
    initializeAsyncRuntime();
    setAsyncValueDeserializer(value => value);
    setAsyncHydrationProbe(callback => callback());
  });

  return () => {
    vi.stubEnv("SSR", originalSSR);
    setAsyncValueDeserializer(value => value);
    setAsyncHydrationProbe(callback => callback());

    if (originalWindow) {
      Object.defineProperty(globalThis, "window", originalWindow);
    } else {
      Reflect.deleteProperty(globalThis, "window");
    }
  };
}

async function waitForTimers(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 15));
}

describe("generator callbacks", () => {
  it("ignores non-function callbacks", () => {
    expect(() => assertSupportedCallback(null, "$state")).not.toThrow();
  });
  it("rejects generator state initializers", () => {
    const initializer = function* () {
      yield Promise.resolve();
      return 1;
    };

    expect(() => $state(initializer as unknown as () => number)).toThrow(
      "$state() does not support generator functions",
    );
  });

  it("rejects generator computed getters", () => {
    const getter = function* () {
      yield Promise.resolve();
      return 1;
    };

    expect(() => $computed(getter as unknown as () => number)).toThrow(
      "$computed() does not support generator functions",
    );
  });

  it("rejects generator effect callbacks", () => {
    const callback = function* () {
      yield Promise.resolve();
    };

    expect(() => $effect(callback as unknown as () => void)).toThrow(
      "$effect() does not support generator functions",
    );
  });

  it("rejects generator render-effect callbacks", () => {
    const callback = function* () {
      yield Promise.resolve();
    };

    expect(() => $renderEffect(callback as unknown as () => void)).toThrow(
      "$renderEffect() does not support generator functions",
    );
  });

  it("rejects async-generator callbacks", () => {
    const getter = async function* () {
      yield Promise.resolve();
      return 1;
    };

    expect(() => $computed(getter as unknown as () => number)).toThrow(
      "$computed() does not support generator functions",
    );
  });

  it("rejects generator store initializers through the computed primitive", () => {
    const initializer = function* () {
      yield Promise.resolve();
      return { value: 1 };
    };

    expect(() => $store(initializer as unknown as () => { value: number })).toThrow(
      "$computed() does not support generator functions",
    );
  });
});


describe("Promise-backed reactive resources", () => {
  it("refreshes the pending status when an async computed is read", () => {
    const originalSSR = import.meta.env.SSR;
    vi.stubEnv("SSR", false);

    try {
      const request = deferred<number>();
      const value = $computed(() => request.promise);

      expect(isPending(value)).toBe(true);
    } finally {
      vi.stubEnv("SSR", originalSSR);
    }
  });

  it("aborts stale async state requests and ignores their resolutions", async () => {
    const revision = $state(1);
    const requests: Array<{
      signal: AbortSignal;
      resolve: (value: number) => void;
    }> = [];

    const value = $state((signal: AbortSignal) => {
      const current = revision.value;
      const request = deferred<number>();
      requests.push({ signal, resolve: request.resolve });
      return request.promise.then(() => current);
    });

    expect(requests).toHaveLength(1);
    expect(isPendingInternal(value)).toBe(true);

    revision.value = 2;

    expect(requests).toHaveLength(2);
    expect(requests[0].signal.aborted).toBe(true);
    expect(requests[1].signal.aborted).toBe(false);

    requests[0].resolve(0);
    await flushPromises();

    expect(isPendingInternal(value)).toBe(true);
    expect(() => value.value).toThrow();

    requests[1].resolve(0);
    await flushPromises();

    expect(value.value).toBe(2);
    expect(isPendingInternal(value)).toBe(false);
  });

  it("aborts stale async computed requests and keeps the latest value", async () => {
    const revision = $state(1);
    const requests: Array<{
      signal: AbortSignal;
      resolve: (value: number) => void;
    }> = [];

    const value = $computed((signal: AbortSignal) => {
      const current = revision.value;
      const request = deferred<number>();
      requests.push({ signal, resolve: request.resolve });
      return request.promise.then(() => current);
    });

    expect(requests).toHaveLength(1);
    expect(isPendingInternal(value)).toBe(true);

    revision.value = 2;

    expect(requests).toHaveLength(2);
    expect(requests[0].signal.aborted).toBe(true);
    expect(requests[1].signal.aborted).toBe(false);

    requests[0].resolve(0);
    await flushPromises();

    expect(isPendingInternal(value)).toBe(true);
    expect(() => value.value).toThrow();

    requests[1].resolve(0);
    await flushPromises();

    expect(value.value).toBe(2);
    expect(isPendingInternal(value)).toBe(false);
  });

  it("keeps async store initialization reactive to synchronous dependencies", async () => {
    const revision = $state(1);
    const requests: Array<{
      signal: AbortSignal;
      resolve: (value: { count: number }) => void;
    }> = [];

    const store = $store((signal: AbortSignal) => {
      const current = revision.value;
      const request = deferred<{ count: number }>();
      requests.push({ signal, resolve: request.resolve });
      return request.promise.then(value => ({ ...value, count: current }));
    });

    expect(requests).toHaveLength(1);
    expect(isPendingInternal(store)).toBe(true);

    revision.value = 2;

    expect(requests).toHaveLength(2);
    expect(requests[0].signal.aborted).toBe(true);

    requests[0].resolve({ count: 0 });
    await flushPromises();

    expect(isPendingInternal(store)).toBe(true);

    requests[1].resolve({ count: 0 });
    await flushPromises();

    expect(store.count).toBe(2);
    expect(isPendingInternal(store)).toBe(false);
  });

  it("runs effect cleanup before reruns and when the effect is stopped", async () => {
    const count = $state(1);
    const events: string[] = [];

    const stop = $effect(() => {
      const current = count.value;
      events.push(`run:${current}`);
      return () => events.push(`cleanup:${current}`);
    });

    await flushEffects();
    expect(events).toEqual(["run:1"]);

    count.value = 2;
    await flushEffects();

    expect(events).toEqual(["run:1", "cleanup:1", "run:2"]);

    stop();

    expect(events).toEqual(["run:1", "cleanup:1", "run:2", "cleanup:2"]);
  });
});


describe("Promise-backed resource hydration", () => {
  it("hydrates async computed values and refreshes tracked dependencies", async () => {
    const baseCount = $state(1);
    const owner = createOwner(null);
    const resourceID = peekAsyncResourceID(owner);
    const restore = setupClientHydration(owner, resourceID, 99);

    try {
      const count = runWithOwner(owner, () =>
        $computed((signal: AbortSignal) => {
          const current = baseCount.value;
          return new Promise<number>(resolve => {
            const timer = setTimeout(() => resolve(current), 5);
            signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
          });
        }),
      );

      expect(count.value).toBe(99);

      baseCount.value = 2;
      await waitForTimers();
      expect(count.value).toBe(2);

      baseCount.value = 3;
      await waitForTimers();
      expect(count.value).toBe(3);
    } finally {
      disposeOwner(owner);
      restore();
    }
  });


  it("refreshes an async state after a nested pending read rejects its initializer Promise", async () => {
    const dependencyRequest = deferred<number>();
    const dependency = $state(() => dependencyRequest.promise);

    const value = $state(() => {
      try {
        return dependency.value + 1;
      } catch (cause) {
        return Promise.reject(cause);
      }
    });

    expect(isPendingInternal(value)).toBe(true);

    dependencyRequest.resolve(5);
    await flushPromises();

    expect(value.value).toBe(6);
    expect(isPendingInternal(value)).toBe(false);
  });

  it("hydrates async state values and refreshes tracked dependencies", async () => {
    const baseCount = $state(1);
    const owner = createOwner(null);
    const resourceID = peekAsyncResourceID(owner);
    const restore = setupClientHydration(owner, resourceID, 99);

    try {
      const count = runWithOwner(owner, () =>
        $state((signal: AbortSignal) => {
          const current = baseCount.value;
          return new Promise<number>(resolve => {
            const timer = setTimeout(() => resolve(current), 5);
            signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
          });
        }),
      );

      expect(count.value).toBe(99);

      baseCount.value = 2;
      await waitForTimers();
      expect(count.value).toBe(2);

      baseCount.value = 3;
      await waitForTimers();
      expect(count.value).toBe(3);
    } finally {
      disposeOwner(owner);
      restore();
    }
  });

  it("keeps a hydrated async state reactive when its probe reads a pending dependency", async () => {
    const dependencyRequest = deferred<number>();
    const dependency = $state(() => dependencyRequest.promise);
    const owner = createOwner(null);
    const resourceID = peekAsyncResourceID(owner);
    const restore = setupClientHydration(owner, resourceID, 99);

    try {
      const value = runWithOwner(owner, () => $state(() => dependency.value + 1));

      expect(value.value).toBe(99);

      dependencyRequest.resolve(5);
      await flushPromises();

      expect(value.value).toBe(6);
    } finally {
      disposeOwner(owner);
      restore();
    }
  });

});
