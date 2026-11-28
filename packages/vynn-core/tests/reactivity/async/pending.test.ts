import { describe, expect, it } from "vitest";

import { $effect } from "../../../src/reactivity/effect";
import {
  getPendingPromise,
  isPending,
  isPendingInternal,
  registerPending,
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
