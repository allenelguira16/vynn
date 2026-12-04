import { describe, expect, it } from "vitest";

import { $computed } from "../../src/reactivity/computed";
import { $effect } from "../../src/reactivity/effect";
import { $state } from "../../src/reactivity/state";
import { $store } from "../../src/reactivity/store";

async function flushEffects(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("reactivity/store.ts", () => {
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

  it("creates an asynchronous store from an async initializer", async () => {
    let resolveInitial!: (value: { count: number }) => void;
    const initial = new Promise<{ count: number }>(resolve => {
      resolveInitial = resolve;
    });
    const state = $store(() => initial);

    expect(() => state.count).toThrow();
    resolveInitial({ count: 4 });
    await flushEffects();

    expect(state.count).toBe(4);
  });

  it("rejects primitive values passed to $store", () => {
    expect(() => $store(1 as never)).toThrow(
      "$store() expects an object or an initializer function.",
    );
    expect(() => $store(null as never)).toThrow(
      "$store() expects an object or an initializer function.",
    );
  });


  it("supports null-prototype objects, hasOwnProperty, and non-proxyable values", () => {
    const nullPrototype = Object.assign(Object.create(null) as { count: number }, {
      count: 1,
    });
    const date = new Date(0);
    const action = () => "unchanged";
    const state = $store({ nested: nullPrototype, date, action });

    expect(state.nested.count).toBe(1);
    expect(state.nested.hasOwnProperty("count")).toBe(true);
    expect(state.nested.hasOwnProperty("missing")).toBe(false);
    expect(state.date).toBe(date);
    expect(state.action).toBe(action);
  });

  it("preserves refs in array slots and searches using raw or proxied identities", () => {
    const count = $state(1);
    const raw = { id: 1 };
    const holder = $store({ item: raw });
    const items = $store([count, raw, raw]);

    expect(items[0]).toBe(count);
    expect(items.includes(holder.item)).toBe(true);
    expect(items.indexOf(holder.item)).toBe(1);
    expect(items.lastIndexOf(holder.item)).toBe(2);

    expect(items.includes(raw)).toBe(true);
    expect(items.indexOf(raw)).toBe(1);
    expect(items.lastIndexOf(raw)).toBe(2);
  });

  it("returns false for failed reflective writes and deletions", () => {
    const target: { locked: number } = { locked: 1 };
    Object.defineProperty(target, "locked", {
      configurable: false,
      enumerable: true,
      value: 1,
      writable: false,
    });
    const state = $store(target);

    expect(Reflect.set(state, "locked", 2)).toBe(false);
    expect(Reflect.deleteProperty(state, "locked")).toBe(false);
    expect(Reflect.deleteProperty(state, "missing")).toBe(true);
    expect(Reflect.defineProperty(state, "locked", { value: 2 })).toBe(false);
    expect(state.locked).toBe(1);
  });

  it("does not notify for duplicate collection writes or missing deletes", async () => {
    const map = $store(new Map([["count", 1]]));
    const mapValues: number[] = [];
    const stopMap = $effect(() => {
      mapValues.push(map.get("count") ?? 0);
    });

    const set = $store(new Set([1]));
    const setValues: boolean[] = [];
    const stopSet = $effect(() => {
      setValues.push(set.has(1));
    });

    await flushEffects();

    map.set("count", 1);
    expect(map.delete("missing")).toBe(false);
    set.add(1);
    expect(set.delete(2)).toBe(false);
    await flushEffects();

    expect(mapValues).toEqual([1]);
    expect(setValues).toEqual([true]);

    map.clear();
    map.clear();
    set.clear();
    set.clear();
    expect(map.size).toBe(0);
    expect(set.size).toBe(0);

    stopMap();
    stopSet();
  });

  it("reconciles nested objects and arrays without replacing their proxies", async () => {
    const source = $state({
      profile: { name: "Ada" },
      items: [
        { id: 1, label: "first" },
        { id: 2, label: "second" },
      ],
      obsolete: true,
    });
    const state = $store(() => source.value);
    const profile = state.profile;
    const items = state.items;
    const firstItem = items[0]!;

    source.value = {
      profile: { name: "Grace" },
      items: [{ id: 1, label: "updated" }],
      obsolete: false,
    };
    await flushEffects();

    expect(state.profile).toBe(profile);
    expect(state.items).toBe(items);
    expect(state.items[0]).toBe(firstItem);
    expect(profile.name).toBe("Grace");
    expect(firstItem.label).toBe("updated");
    expect(items).toHaveLength(1);
    expect(state.obsolete).toBe(false);
  });

  it("tracks sparse array index additions and only notifies changed values", async () => {
    const items = $store([1]) as number[];
    const snapshots: number[][] = [];
    const stop = $effect(() => {
      snapshots.push([...items]);
    });

    await flushEffects();
    items[3] = 4;
    await flushEffects();

    expect(items.length).toBe(4);
    expect(snapshots.at(-1)).toEqual([1, undefined, undefined, 4]);

    items[3] = 4;
    await flushEffects();
    expect(snapshots).toHaveLength(2);

    stop();
  });

});
