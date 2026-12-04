import { describe, expect, it } from "vitest";

import { createOwner, disposeOwner, runWithOwner } from "../../../src/life-cycle/owner";
import { $computed } from "../../../src/reactivity/computed";
import { $state, type State } from "../../../src/reactivity/state";
import { $store } from "../../../src/reactivity/store";
import { NotReadyError } from "../../../src/reactivity/async/not-ready-error";
import { resolve } from "../../../src/reactivity/async/resolve";

function deferred<T>() {
  let resolvePromise!: (value: T) => void;
  let rejectPromise!: (reason?: unknown) => void;

  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });

  return { promise, resolve: resolvePromise, reject: rejectPromise };
}

describe("reactivity/async/resolve.ts", () => {
  it("waits for a pending state ref and returns its resolved value", async () => {
    const owner = createOwner(null);
    const gate = deferred<void>();
    let state!: State<number>;

    runWithOwner(owner, () => {
      state = $state(async () => {
        await gate.promise;
        return 42;
      });
    });

    const result = resolve(state);
    gate.resolve();

    await expect(result).resolves.toBe(42);
    disposeOwner(owner);
  });

  it("retries a computed value after its async dependency becomes ready", async () => {
    const owner = createOwner(null);
    const gate = deferred<void>();
    let state!: State<number>;
    let doubled!: ReturnType<typeof $computed<number>>;

    runWithOwner(owner, () => {
      state = $state(async () => {
        await gate.promise;
        return 21;
      });
      doubled = $computed(() => state.value * 2);
    });

    const result = resolve(() => doubled.value);
    gate.resolve();

    await expect(result).resolves.toBe(42);
    disposeOwner(owner);
  });

  it("waits through nested pending reads raised by a pending promise", async () => {
    const gate = deferred<void>();
    const firstAttempt = Promise.reject(new NotReadyError(gate.promise));
    let attempts = 0;

    const result = resolve(() => {
      attempts++;
      if (attempts === 1) throw new NotReadyError(firstAttempt);
      return "ready";
    });

    gate.resolve();

    await expect(result).resolves.toBe("ready");
    expect(attempts).toBe(2);
  });


  it("resolves an async store after its root proxy synchronizes", async () => {
    const gate = deferred<void>();
    const store = $store(async () => {
      await gate.promise;
      return { count: 42 };
    });

    const result = resolve(store);
    gate.resolve();

    const resolved = await result;
    expect(resolved.count).toBe(42);
  });

  it("propagates getter errors and rejected pending promises", async () => {
    const getterFailure = new Error("getter failed");
    await expect(resolve(() => {
      throw getterFailure;
    })).rejects.toBe(getterFailure);

    const pendingFailure = new Error("pending operation failed");
    const rejected = Promise.reject(pendingFailure);

    await expect(resolve(() => {
      throw new NotReadyError(rejected);
    })).rejects.toBe(pendingFailure);
  });

  it("returns a one-time snapshot instead of tracking later changes", async () => {
    const value = $state(1);
    const result = resolve(() => value.value);

    value.value = 2;

    await expect(result).resolves.toBe(1);
  });

  it("rejects primitive inputs", async () => {
    await expect(resolve(123 as never)).rejects.toThrow(
      "resolve() expects a reactive ref, store, or getter function",
    );
    await expect(resolve(null as never)).rejects.toThrow(
      "resolve() expects a reactive ref, store, or getter function",
    );
  });
});
