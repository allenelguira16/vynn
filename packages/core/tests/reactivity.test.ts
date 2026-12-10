import { describe, expect, it } from "vitest";
import { $computed } from "../src/reactivity/computed";
import { $effect, $renderEffect, batch, untrack } from "../src/reactivity/effect";
import { $state } from "../src/reactivity/state";
import { NotReadyError } from "../src/reactivity/async/not-ready-error";
import { $store } from "../src/reactivity/store";

describe("reactive graph", () => {
  it("propagates state changes through a computed value", () => {
    const count = $state(1);
    const doubled = $computed(() => count.value * 2);
    const values: number[] = [];
    const dispose = $renderEffect(() => { values.push(doubled.value); });

    count.value = 2;
    count.value = 3;

    expect(values).toEqual([2, 4, 6]);
    dispose();
  });

  it("flushes an effect once for a batch", async () => {
    const left = $state(1);
    const right = $state(2);
    const values: number[] = [];
    const dispose = $effect(() => { values.push(left.value + right.value); });

    batch(() => {
      left.value = 3;
      right.value = 4;
      left.value = 5;
    });

    await Promise.resolve();
    expect(values).toEqual([3, 9]);
    dispose();
  });

  it("supports untracked reads", async () => {
    const tracked = $state(1);
    const untracked = $state(10);
    const values: number[] = [];
    const dispose = $effect(() => {
      values.push(tracked.value + untrack(() => untracked.value));
    });

    untracked.value = 20;
    tracked.value = 2;
    await Promise.resolve();

    expect(values).toEqual([11, 22]);
    dispose();
  });

  it("does not track reactive reads made by a previous cleanup", () => {
    const trigger = $state(0);
    const cleanupRead = $state(0);
    const seen: number[] = [];

    const dispose = $renderEffect(() => {
      seen.push(trigger.value);
      return () => {
        void cleanupRead.value;
      };
    });

    cleanupRead.value = 1;
    expect(seen).toEqual([0]);

    trigger.value = 1;
    expect(seen).toEqual([0, 1]);
    dispose();
  });

  it("defers writes made inside an effect until the effect exits", async () => {
    const value = $state(0);
    const seen: number[] = [];

    const dispose = $effect(() => {
      const current = value.value;
      seen.push(current);
      if (current === 0) value.value = 1;
    });

    expect(seen).toEqual([0]);
    await Promise.resolve();
    expect(seen).toEqual([0, 1]);
    dispose();
  });

  it("recovers a computed value after its getter throws", async () => {
    const enabled = $state(false);
    const result = $computed(() => {
      if (!enabled.value) throw new Error("not ready");
      return 42;
    });
    const values: number[] = [];
    const dispose = $effect(() => {
      try {
        values.push(result.value);
      } catch {
        values.push(-1);
      }
    });

    enabled.value = true;
    await Promise.resolve();

    expect(values).toEqual([-1, 42]);
    dispose();
  });

  it("reuses cached proxies for nested store objects", () => {
    const state = $store({ user: { profile: { name: "Ada" } } });

    const user = state.user;
    const profile = user.profile;

    expect(state.user).toBe(user);
    expect(state.user.profile).toBe(profile);
  });

  it("can start tracking store properties after untracked reads and writes", async () => {
    const state = $store({ nested: { value: 0 } });

    expect(untrack(() => state.nested.value)).toBe(0);
    state.nested.value = 1;

    const values: number[] = [];
    const dispose = $effect(() => { values.push(state.nested.value); });

    state.nested.value = 2;
    await Promise.resolve();

    expect(values).toEqual([1, 2]);
    dispose();
  });

  it("tracks nested store properties and object iteration", async () => {
    const state = $store({ user: { name: "Ada" }, active: true });
    const mutable = state as typeof state & { extra: string };
    const names: string[] = [];
    const keys: string[][] = [];
    const disposeName = $effect(() => { names.push(state.user.name); });
    const disposeKeys = $effect(() => { keys.push(Object.keys(state)); });

    state.user.name = "Grace";
    mutable.extra = "value";
    await Promise.resolve();

    expect(names).toEqual(["Ada", "Grace"]);
    expect(keys).toEqual([["user", "active"], ["user", "active", "extra"]]);
    disposeName();
    disposeKeys();
  });

  it("batches array mutators and invalidates removed indices when length shrinks", async () => {
    const state = $store([1, 2, 3]);
    const snapshots: number[][] = [];
    const lengths: number[] = [];
    const disposeValues = $effect(() => { snapshots.push([...state]); });
    const disposeLength = $effect(() => { lengths.push(state.length); });

    state.splice(0, 2);
    await Promise.resolve();

    expect(snapshots).toEqual([[1, 2, 3], [3]]);
    expect(lengths).toEqual([3, 1]);

    state.length = 0;
    await Promise.resolve();

    expect(snapshots).toEqual([[1, 2, 3], [3], []]);
    expect(lengths).toEqual([3, 1, 0]);

    disposeValues();
    disposeLength();
  });
  it("propagates non-Error and uncaught pending failures without a boundary", () => {
    expect(() => $renderEffect(() => {
      throw "non-error failure";
    })).toThrow("non-error failure");

    const pending = Promise.resolve();
    expect(() => $renderEffect(() => {
      throw new NotReadyError(pending);
    })).toThrow(NotReadyError);
  });

});
