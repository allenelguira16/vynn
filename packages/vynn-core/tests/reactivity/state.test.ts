import { describe, expect, it } from "vitest";

import { PendingReadError } from "../../src/reactivity/async/pending-error";
import { isPendingInternal } from "../../src/reactivity/async/pending";
import { batch, node } from "../../src/reactivity/graph";
import { $effect } from "../../src/reactivity/effect";
import { $state, createStateValue } from "../../src/reactivity/state";
import { createOwner, disposeOwner, runWithOwner } from "../../src/life-cycle/owner";

async function flushEffects(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

async function flushPromises(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("reactivity/state.ts", () => {
  it("stores and updates a value", () => {
    const count = $state(0);

    expect(count.value).toBe(0);

    count.value++;

    expect(count.value).toBe(1);
  });

  it("stores a Promise passed directly as a plain value", () => {
    const promise = Promise.resolve(3);
    const state = $state(promise);

    expect(state.value).toBe(promise);
  });

  it("batches notifications from repeated plain-state writes", async () => {
    const state = $state(0);
    const values: number[] = [];
    const stop = $effect(() => {
      values.push(state.value);
    });

    await flushEffects();
    batch(() => {
      state.value = 1;
      state.value = 2;
    });
    await flushEffects();

    expect(values).toEqual([0, 2]);
    stop();
  });

  it("uses a function as an initializer", () => {
    const count = $state(() => 2);

    expect(count.value).toBe(2);
  });

  it("stores a function as a value when returned by the initializer", () => {
    const callback = () => "hello";
    const state = $state(() => callback);

    expect(state.value).toBe(callback);
    expect(state.value()).toBe("hello");
  });

  it("does not rerun consumers when the value has not changed", async () => {
    const state = $state(1);
    const values: number[] = [];
    const stop = $effect(() => {
      values.push(state.value);
    });

    await flushEffects();
    state.value = 1;
    await flushEffects();

    expect(values).toEqual([1]);
    stop();
  });

  it("supports an undefined initial value", () => {
    const state = $state<number | undefined>();

    expect(state.value).toBeUndefined();

    state.value = 5;
    expect(state.value).toBe(5);
  });

  it("stores arbitrary function values in an internal state cell", () => {
    const callback = () => "hello";
    const state = createStateValue(callback);

    expect(state.value).toBe(callback);

    state.value = callback;
    expect(state.value).toBe(callback);
  });

  it("reports a throwing then getter as a state error", () => {
    const failure = new Error("then getter failed");
    const thenable = Object.defineProperty({}, "then", {
      get() {
        throw failure;
      },
    }) as PromiseLike<number>;
    const state = $state(() => thenable);

    expect(() => state.value).toThrow(failure);
  });

  it("rejects initializers created inside a disposed owner", () => {
    const owner = createOwner(null);
    disposeOwner(owner);

    expect(() => runWithOwner(owner, () => $state(() => 1))).toThrow(
      "Cannot create state inside a disposed owner.",
    );
  });


  it("runs a synchronous initializer only once", async () => {
    const dependency = $state(1);
    let calls = 0;
    const initial = $state(() => {
      calls++;
      return dependency.value * 2;
    });

    expect(initial.value).toBe(2);

    dependency.value = 2;
    await flushEffects();

    expect(initial.value).toBe(2);
    expect(calls).toBe(1);
  });

  it("stores synchronous initializer failures and allows a manual write to recover", () => {
    const failure = new Error("state initializer failed");
    const value = $state<number>(() => {
      throw failure;
    });

    expect(() => value.value).toThrow(failure);

    value.value = 7;

    expect(value.value).toBe(7);
  });

  it("retries after an external pending read that is not a tracked dependency", async () => {
    let resolveGate!: () => void;
    const gate = new Promise<void>(resolve => {
      resolveGate = resolve;
    });
    const externalSource = node();
    let calls = 0;

    const value = $state(() => {
      calls++;
      if (calls === 1) throw new PendingReadError(gate, externalSource);
      return 9;
    });

    expect(isPendingInternal(value)).toBe(true);

    resolveGate();
    await flushPromises();

    expect(calls).toBe(2);
    expect(value.value).toBe(9);
    expect(isPendingInternal(value)).toBe(false);
  });

  it("surfaces a rejected external pending read as a state error", async () => {
    let rejectGate!: (reason: unknown) => void;
    const gate = new Promise<void>((_resolve, reject) => {
      rejectGate = reject;
    });
    const externalSource = node();
    const failure = new Error("external work failed");
    const value = $state(() => {
      throw new PendingReadError(gate, externalSource);
    });

    expect(isPendingInternal(value)).toBe(true);

    rejectGate(failure);
    await flushPromises();

    expect(isPendingInternal(value)).toBe(false);
    expect(() => value.value).toThrow(failure);
  });

  it("does not abort an async initializer after its promise has settled", async () => {
    let resolveRequest!: (value: number) => void;
    const request = new Promise<number>(resolve => {
      resolveRequest = resolve;
    });
    const owner = createOwner(null);
    let signal!: AbortSignal;

    const value = runWithOwner(owner, () =>
      $state((currentSignal: AbortSignal) => {
        signal = currentSignal;
        return request;
      }),
    );

    expect(signal.aborted).toBe(false);
    expect(isPendingInternal(value)).toBe(true);

    resolveRequest(12);
    await flushPromises();

    expect(value.value).toBe(12);
    expect(isPendingInternal(value)).toBe(false);
    expect(signal.aborted).toBe(false);

    disposeOwner(owner);
    expect(signal.aborted).toBe(false);
  });

});
