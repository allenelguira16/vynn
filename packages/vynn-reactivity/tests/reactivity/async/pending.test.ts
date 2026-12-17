import { describe, expect, it } from "vitest";

import { $effect } from "../../../src/reactivity/effect";
import type { Computation } from "../../../src/reactivity/graph";
import {
  getPendingPromise,
  isPending,
  isPendingInternal,
  registerComputedPending,
  registerPending,
  updatePendingRecord,
} from "../../../src/reactivity/async/pending";

async function flushEffects(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("reactivity/async/pending.ts", () => {
  it("returns false for values without a pending record", () => {
    expect(isPending({})).toBe(false);
  });

  it("reads the current pending state", () => {
    const value = {};
    let pending = false;
    const refresh = registerPending(value, () => pending);

    expect(isPendingInternal(value)).toBe(false);

    pending = true;
    refresh();

    expect(isPendingInternal(value)).toBe(true);
    expect(isPending(value)).toBe(true);
  });

  it("notifies consumers when the pending state changes", async () => {
    const value = {};
    let pending = false;
    const refresh = registerPending(value, () => pending);
    const seen: boolean[] = [];
    const stop = $effect(() => {
      seen.push(isPending(value));
    });

    await flushEffects();

    pending = true;
    refresh();
    await flushEffects();

    pending = false;
    refresh();
    await flushEffects();

    expect(seen).toEqual([false, true, false]);

    stop();
  });

  it("returns the promise associated with a pending value", () => {
    const value = {};
    const promise = Promise.resolve("ready");

    registerPending(value, () => true, () => promise);

    expect(getPendingPromise(value)).toBe(promise);
  });

  it("stores pending metadata on one source record and updates its promise", () => {
    const value = {};
    const firstPromise = Promise.resolve("first");
    const secondPromise = Promise.resolve("second");
    const computation = { callback() {} } as Computation;
    const record = registerComputedPending(value, computation, true, firstPromise);

    expect(record.pendingSource).toBeUndefined();
    expect(isPendingInternal(value)).toBe(true);
    expect(record.pendingSource).toBeDefined();
    expect(getPendingPromise(value)).toBe(firstPromise);

    // Promise replacement does not change the boolean state.
    updatePendingRecord(record, true, secondPromise);
    expect(isPendingInternal(value)).toBe(true);
    expect(getPendingPromise(value)).toBe(secondPromise);

    updatePendingRecord(record, false, undefined);
    expect(isPendingInternal(value)).toBe(false);
    expect(getPendingPromise(value)).toBeUndefined();
  });

  it("notifies computed pending observers through a separate lazy source", async () => {
    const value = {};
    const computation = { callback() {} } as Computation;
    const record = registerComputedPending(value, computation, false, undefined);
    const promise = Promise.resolve("ready");
    const seen: boolean[] = [];
    const stop = $effect(() => {
      seen.push(isPendingInternal(value));
    });

    await flushEffects();
    expect(record.pendingSource).toBeDefined();

    updatePendingRecord(record, true, promise);
    await flushEffects();

    updatePendingRecord(record, true, Promise.resolve("replacement"));
    await flushEffects();

    updatePendingRecord(record, false, undefined);
    await flushEffects();

    expect(seen).toEqual([false, true, false]);
    stop();
  });

  it("does not notify consumers when the state stays the same", async () => {
    const value = {};
    const refresh = registerPending(value, () => false);
    const seen: boolean[] = [];
    const stop = $effect(() => {
      seen.push(isPendingInternal(value));
    });

    await flushEffects();
    refresh();
    await flushEffects();

    expect(seen).toEqual([false]);

    stop();
  });
});
