import { describe, expect, it, vi } from "vitest";

import { $computed, $effect, $state, $store, isPending } from "../src/index.js";

async function flushEffects(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("unified runtime store", () => {
  describe("objects", () => {
    it("creates a reactive object", () => {
      const state = $store({ count: 0 });

      expect(state.count).toBe(0);
    });

    it("updates properties", () => {
      const state = $store({ count: 0 });

      state.count++;

      expect(state.count).toBe(1);
    });

    it("supports function initializers", () => {
      const state = $store(() => ({ count: 1 }));

      expect(state.count).toBe(1);
    });

    it("accepts synchronous state, computed, object-store, and array-store sources", () => {
      const state = $state(1);
      const computed = $computed(() => state.value * 2);
      const object = $store({ count: 1, nested: { active: true } });
      const array = $store([{ count: 1 }]);

      expect(isPending(state)).toBe(false);
      expect(isPending(computed)).toBe(false);
      expect(isPending(object)).toBe(false);
      expect(isPending(object.nested)).toBe(false);
      expect(isPending(array)).toBe(false);
      expect(isPending(array[0]!)).toBe(false);
    });

    it("does not infer computed metadata from object-store properties", () => {
      const value = {
        callback: () => {},
        computedValue: 1,
        pendingValue: true,
      };
      const object = $store(value);
      const array = $store([value]);

      expect(isPending(object)).toBe(false);
      expect(isPending(array)).toBe(false);
      expect(isPending(array[0]!)).toBe(false);
    });

    it("tracks two inline property sources and promotes larger property sets", async () => {
      const state = $store({ id: 1, value: 2, label: "three" });
      const snapshots: [number, number, string][] = [];
      const stop = $effect(() => {
        snapshots.push([state.id, state.value, state.label]);
      });

      await flushEffects();
      state.value = 4;
      await flushEffects();
      state.label = "updated";
      await flushEffects();

      expect(snapshots).toEqual([
        [1, 2, "three"],
        [1, 4, "three"],
        [1, 4, "updated"],
      ]);

      stop();
      state.value = 5;
      await flushEffects();
      expect(snapshots).toHaveLength(3);

      const restart = $effect(() => {
        snapshots.push([state.id, state.value, state.label]);
      });
      await flushEffects();
      state.id = 9;
      await flushEffects();

      expect(snapshots.slice(-2)).toEqual([
        [1, 5, "updated"],
        [9, 5, "updated"],
      ]);
      restart();
    });

    it("tracks property changes", async () => {
      const state = $store({ count: 0 });
      const values: number[] = [];
      const stop = $effect(() => {
        values.push(state.count);
      });

      await flushEffects();
      state.count = 1;
      await flushEffects();

      expect(values).toEqual([0, 1]);
      stop();
    });

    it("tracks added and deleted properties", async () => {
      const state = $store<{ count?: number }>({});
      const values: (number | undefined)[] = [];
      const stop = $effect(() => {
        values.push(state.count);
      });

      await flushEffects();
      state.count = 1;
      await flushEffects();
      delete state.count;
      await flushEffects();

      expect(values).toEqual([undefined, 1, undefined]);
      stop();
    });

    it("tracks nested mutations", async () => {
      const state = $store({ profile: { name: "Ada" } });
      const names: string[] = [];
      const stop = $effect(() => {
        names.push(state.profile.name);
      });

      await flushEffects();
      state.profile.name = "Grace";
      await flushEffects();

      expect(names).toEqual(["Ada", "Grace"]);
      stop();
    });
  });

  describe("arrays", () => {
    it("creates and updates reactive arrays", () => {
      const items = $store([1, 2]);

      items.push(3);

      expect(items).toEqual([1, 2, 3]);
    });

    it("tracks array iteration", async () => {
      const items = $store([1]);
      const snapshots: number[][] = [];
      const stop = $effect(() => {
        snapshots.push([...items]);
      });

      await flushEffects();
      items.push(2);
      await flushEffects();

      expect(snapshots).toEqual([[1], [1, 2]]);
      stop();
    });
  });

  describe("Map", () => {
    it("supports reading and writing entries", () => {
      const key = {};
      const state = $store(new Map([[key, 1]]));

      expect(state.get(key)).toBe(1);

      state.set(key, 2);

      expect(state.get(key)).toBe(2);
    });

    it("tracks entry changes", async () => {
      const key = {};
      const state = $store(new Map([[key, 1]]));
      const values: number[] = [];
      const stop = $effect(() => {
        values.push(state.get(key) ?? 0);
      });

      await flushEffects();
      state.set(key, 2);
      await flushEffects();

      expect(values).toEqual([1, 2]);
      stop();
    });

    it("tracks additions and deletions during iteration", async () => {
      const state = $store(new Map([["first", 1]]));
      const snapshots: number[][] = [];
      const stop = $effect(() => {
        snapshots.push([...state.values()]);
      });

      await flushEffects();
      state.set("second", 2);
      await flushEffects();
      state.delete("first");
      await flushEffects();

      expect(snapshots).toEqual([[1], [1, 2], [2]]);
      stop();
    });
  });

  describe("Set", () => {
    it("supports adding and deleting values", () => {
      const state = $store(new Set([1]));

      state.add(2);
      expect(state.has(2)).toBe(true);

      state.delete(1);
      expect(state.has(1)).toBe(false);
    });

    it("tracks membership changes", async () => {
      const state = $store(new Set<number>());
      const values: boolean[] = [];
      const stop = $effect(() => {
        values.push(state.has(1));
      });

      await flushEffects();
      state.add(1);
      await flushEffects();

      expect(values).toEqual([false, true]);
      stop();
    });

    it("tracks iteration changes", async () => {
      const state = $store(new Set([1]));
      const snapshots: number[][] = [];
      const stop = $effect(() => {
        snapshots.push([...state]);
      });

      await flushEffects();
      state.add(2);
      await flushEffects();

      expect(snapshots).toEqual([[1], [1, 2]]);
      stop();
    });
  });

  describe("WeakMap", () => {
    it("supports reading, writing, and deleting entries", () => {
      const key = {};
      const state = $store(new WeakMap([[key, 1]]));

      expect(state.get(key)).toBe(1);

      state.set(key, 2);
      expect(state.get(key)).toBe(2);

      state.delete(key);
      expect(state.has(key)).toBe(false);
    });

    it("tracks entry changes", async () => {
      const key = {};
      const state = $store(new WeakMap<object, number>());
      const values: number[] = [];
      const stop = $effect(() => {
        values.push(state.get(key) ?? 0);
      });

      await flushEffects();
      state.set(key, 2);
      await flushEffects();

      expect(values).toEqual([0, 2]);
      stop();
    });
  });

  describe("WeakSet", () => {
    it("supports adding and deleting values", () => {
      const value = {};
      const state = $store(new WeakSet<object>());

      state.add(value);
      expect(state.has(value)).toBe(true);

      state.delete(value);
      expect(state.has(value)).toBe(false);
    });

    it("tracks membership changes", async () => {
      const value = {};
      const state = $store(new WeakSet<object>());
      const values: boolean[] = [];
      const stop = $effect(() => {
        values.push(state.has(value));
      });

      await flushEffects();
      state.add(value);
      await flushEffects();

      expect(values).toEqual([false, true]);
      stop();
    });
  });

  it("tracks property existence and enumerable keys", async () => {
    const state = $store<{ first?: number; second?: number }>({ first: 1 });
    const snapshots: Array<{ hasFirst: boolean; keys: string[] }> = [];
    const stop = $effect(() => {
      snapshots.push({
        hasFirst: "first" in state,
        keys: Object.keys(state),
      });
    });

    await flushEffects();
    state.second = 2;
    await flushEffects();
    delete state.first;
    await flushEffects();

    expect(snapshots).toEqual([
      { hasFirst: true, keys: ["first"] },
      { hasFirst: true, keys: ["first", "second"] },
      { hasFirst: false, keys: ["second"] },
    ]);
    stop();
  });

  it("keeps writable refs linked and ignores writes to readonly refs", () => {
    const count = $state(1);
    const doubled = $computed(() => count.value * 2);
    const state = $store({ count, doubled });

    state.count = 3;
    expect(count.value).toBe(3);
    expect(state.doubled).toBe(6);

    state.doubled = 100;
    expect(doubled.value).toBe(6);
  });

  it("handles object descriptors and enumerability changes", async () => {
    const state = $store({ count: 1 });
    const keys: string[][] = [];
    const stop = $effect(() => {
      keys.push(Object.keys(state));
    });

    await flushEffects();

    Object.defineProperty(state, "count", {
      value: 2,
      enumerable: false,
      configurable: true,
      writable: true,
    });
    await flushEffects();

    expect(state.count).toBe(2);
    expect(keys).toEqual([["count"], []]);

    stop();
  });

  it("normalizes proxy values for array search methods", () => {
    const raw = { id: 1 };
    const holder = $store({ item: raw });
    const items = $store([raw]);

    expect(items.includes(holder.item)).toBe(true);
    expect(items.indexOf(holder.item)).toBe(0);
    expect(items.lastIndexOf(holder.item)).toBe(0);
  });

  it("wraps array mutators and observes length reductions", async () => {
    const items = $store([3, 1, 2]);
    const snapshots: number[][] = [];
    const stop = $effect(() => {
      snapshots.push([...items]);
    });

    await flushEffects();

    items.reverse();
    items.sort((a, b) => a - b);
    items.fill(4, 1, 2);
    items.copyWithin(0, 1, 2);
    items.push(5);
    items.pop();
    items.unshift(0);
    items.shift();
    items.splice(1, 1, 9);

    expect(items).toEqual([4, 9, 3]);

    items.length = 1;
    await flushEffects();

    expect(items).toEqual([4]);
    expect(snapshots.at(-1)).toEqual([4]);
    stop();
  });

  it("iterates map keys, entries, and forEach values", () => {
    const key = { id: "key" };
    const state = $store(new Map([[key, { count: 1 }]]));

    expect(state.size).toBe(1);
    expect([...state.keys()][0]).toEqual({ id: "key" });
    expect([...state.entries()][0]).toEqual([key, { count: 1 }]);

    const visited: number[] = [];
    state.forEach(value => visited.push(value.count));
    expect(visited).toEqual([1]);

    state.clear();
    expect(state.size).toBe(0);
  });

  it("does not notify map consumers for unchanged entries", async () => {
    const state = $store(new Map([["count", 1]]));
    const snapshots: number[] = [];
    const stop = $effect(() => {
      snapshots.push(state.get("count") ?? 0);
    });

    await flushEffects();
    state.set("count", 1);
    await flushEffects();

    expect(snapshots).toEqual([1]);
    stop();
  });

  it("supports set keys, entries, and forEach iteration", () => {
    const state = $store(new Set([1, 2]));

    expect(state.size).toBe(2);
    expect([...state.keys()]).toEqual([1, 2]);
    expect([...state.entries()]).toEqual([[1, 1], [2, 2]]);

    const visited: number[] = [];
    state.forEach(value => visited.push(value));
    expect(visited).toEqual([1, 2]);

    state.clear();
    expect(state.size).toBe(0);
  });

  it("reports pending status for an asynchronous store initializer", async () => {
    let resolveInitial!: (value: { count: number }) => void;
    const initial = new Promise<{ count: number }>(resolve => {
      resolveInitial = resolve;
    });
    const state = $store(() => initial);
    const pending: boolean[] = [];
    const stop = $effect(() => {
      pending.push(isPending(state));
    });

    await flushEffects();

    expect(isPending(state)).toBe(true);
    expect(pending).toEqual([true]);
    expect(() => state.count).toThrow();

    resolveInitial({ count: 4 });
    await vi.waitFor(() => expect(state.count).toBe(4));
    await flushEffects();

    expect(isPending(state)).toBe(false);
    expect(pending).toEqual([true, false]);
    stop();
  });

  it("tracks pending status when an async store refresh resolves to the same value", async () => {
    const refresh = $state(0);
    const snapshot = { count: 0 };
    const resolvers: Array<() => void> = [];
    const state = $store(async () => {
      void refresh.value;
      return new Promise<{ count: number }>(resolve => {
        resolvers.push(() => resolve(snapshot));
      });
    });
    const pending: boolean[] = [];
    const stop = $effect(() => {
      pending.push(isPending(state));
    });

    await flushEffects();

    expect(isPending(state)).toBe(true);
    expect(pending).toEqual([true]);

    resolvers.shift()?.();
    await vi.waitFor(() => expect(state.count).toBe(0));
    await flushEffects();

    expect(isPending(state)).toBe(false);
    expect(pending).toEqual([true, false]);

    refresh.value = 1;

    expect(isPending(state)).toBe(true);
    await flushEffects();
    expect(pending).toEqual([true, false, true]);

    // Resolve to the exact same object reference. Pending status still has to
    // transition to false even though the resource's value did not change.
    resolvers.shift()?.();
    await vi.waitFor(() => expect(isPending(state)).toBe(false));
    await flushEffects();

    expect(state.count).toBe(0);
    expect(pending).toEqual([true, false, true, false]);
    stop();
  });

  it("rejects primitive values passed to $store", () => {
    expect(() => $store(1 as never)).toThrow(
      "$store() expects an object or an initializer function.",
    );
    expect(() => $store(null as never)).toThrow(
      "$store() expects an object or an initializer function.",
    );
  });


  it("does not notify object-key iteration when only an existing value changes", async () => {
    const state = $store({ count: 1 });
    const keys: string[][] = [];
    const values: number[] = [];
    const stopKeys = $effect(() => { keys.push(Object.keys(state)); });
    const stopValues = $effect(() => { values.push(state.count); });

    await flushEffects();
    state.count = 2;
    await flushEffects();

    expect(keys).toEqual([["count"]]);
    expect(values).toEqual([1, 2]);
    stopKeys();
    stopValues();
  });

  it("batches multi-index array mutations into one observer update", async () => {
    const items = $store([1, 2, 3]);
    const snapshots: number[][] = [];
    const stop = $effect(() => { snapshots.push([...items]); });

    await flushEffects();
    items.splice(0, 2, 4, 5, 6);
    await flushEffects();

    expect(snapshots).toEqual([[1, 2, 3], [4, 5, 6, 3]]);
    stop();
  });

  it("separates Map key iteration from value iteration", async () => {
    const state = $store(new Map([["first", 1]]));
    const keys: string[][] = [];
    const values: number[][] = [];
    const stopKeys = $effect(() => { keys.push([...state.keys()]); });
    const stopValues = $effect(() => { values.push([...state.values()]); });

    await flushEffects();
    state.set("first", 2);
    await flushEffects();

    expect(keys).toEqual([["first"]]);
    expect(values).toEqual([[1], [2]]);

    state.set("second", 3);
    await flushEffects();

    expect(keys).toEqual([["first"], ["first", "second"]]);
    expect(values).toEqual([[1], [2], [2, 3]]);
    stopKeys();
    stopValues();
  });

  it("does not proxy native objects or class instances", () => {
    class Counter {
      #value = 1;
      increment() {
        this.#value++;
        return this.#value;
      }
    }

    const date = new Date(0);
    const counter = new Counter();
    const state = $store({ date, counter });

    expect(state.date).toBe(date);
    expect(state.counter).toBe(counter);
    expect(state.date.getTime()).toBe(0);
    expect(state.counter.increment()).toBe(2);
  });

  it("preserves refs stored as values in collections", () => {
    const count = $state(1);
    const values = $store([count]);

    expect(values[0]).toBe(count);
    values[0]!.value = 2;
    expect(count.value).toBe(2);
  });

});
