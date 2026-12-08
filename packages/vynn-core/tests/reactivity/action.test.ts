import { describe, expect, it } from "vitest";

import { action } from "../../src/reactivity/action";
import { createOptimistic } from "../../src/reactivity/optimistic";
import { $computed } from "../../src/reactivity/computed";
import { $state } from "../../src/reactivity/state";
import { $effect, $renderEffect } from "../../src/reactivity/effect";
import { $store } from "../../src/reactivity/store";
import {
  createOwner,
  disposeOwner,
  runWithOwner,
} from "../../src/life-cycle/owner";

async function flushEffects(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("reactivity/action.ts", () => {
  it("allows action invocation from an Owner-scoped imperative callback", async () => {
    const count = $state(0);
    const owner = createOwner(null);
    const increment = action(function* () {
      count.value = 1;
      yield Promise.resolve();
    });

    const result = runWithOwner(owner, () => increment());
    await result;

    expect(count.value).toBe(1);
    disposeOwner(owner);
  });

  it("rejects action invocation inside a tracked effect", async () => {
    const count = $state(0);
    const increment = action(function* () {
      count.value++;
      yield Promise.resolve();
    });
    let failure: unknown;
    const stop = $effect(() => {
      try {
        increment();
      } catch (cause) {
        failure = cause;
      }
    });

    await flushEffects();
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain(
      "action() cannot be invoked inside a reactive computation.",
    );
    expect(count.value).toBe(0);
    stop();
  });

  it("stages state writes until the action completes and exposes them inside the action", async () => {
    const count = $state(0);
    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });
    const observed: number[] = [];
    const stop = $effect(() => {
      observed.push(count.value);
    });
    await flushEffects();

    const increment = action(function* () {
      count.value = 1;
      expect(count.value).toBe(1);
      yield gate;
      count.value = count.value + 1;
      expect(count.value).toBe(2);
      return count.value;
    });

    const result = increment();
    expect(count.value).toBe(0);
    expect(observed).toEqual([0]);

    resume();
    await expect(result).resolves.toBe(2);
    await flushEffects();

    expect(count.value).toBe(2);
    expect(observed).toEqual([0, 2]);
    stop();
  });

  it("discards staged state writes when an action fails", async () => {
    const count = $state(0);
    const failure = new Error("action failed");
    const update = action(function* () {
      count.value = 1;
      yield Promise.resolve();
      count.value = 2;
      throw failure;
    });

    await expect(update()).rejects.toBe(failure);
    expect(count.value).toBe(0);
  });

  it("writes the same state cell once at commit after repeated staged updates", async () => {
    const count = $state(0);
    const observed: number[] = [];
    const stop = $effect(() => {
      observed.push(count.value);
    });
    await flushEffects();

    const update = action(function* () {
      count.value = 1;
      count.value = 2;
      count.value = 3;
      yield Promise.resolve();
      count.value++;
    });

    await update();
    await flushEffects();

    expect(count.value).toBe(4);
    expect(observed).toEqual([0, 4]);
    stop();
  });

  it("supports nested actions in the active transaction", async () => {
    const count = $state(0);
    const inner = action(function* (value: number) {
      count.value = value;
      yield Promise.resolve();
      return count.value;
    });
    const outer = action(function* () {
      count.value = 1;
      const result = yield inner(5);
      count.value = result as number;
      return count.value;
    });

    await expect(outer()).resolves.toBe(5);
    expect(count.value).toBe(5);
  });

  it("stages deep object, array, collection and weak-collection writes atomically", async () => {
    const weakKey = {};
    const addedWeakKey = {};
    const store = $store({
      profile: { name: "Ada" },
      items: [1],
      map: new Map<string, number>([["first", 1]]),
      tags: new Set<string>(["one"]),
      weakMap: new WeakMap<object, number>([[weakKey, 1]]),
      weakSet: new WeakSet<object>([weakKey]),
    });
    const seen: string[] = [];
    const stop = $effect(() => {
      seen.push([
        store.profile.name,
        store.items.join(","),
        store.map.get("second") ?? 0,
        store.map.size,
        [...store.tags].sort().join(","),
        store.weakMap.get(weakKey) ?? 0,
        store.weakSet.has(weakKey),
        store.weakSet.has(addedWeakKey),
      ].join("|"));
    });
    await flushEffects();

    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });
    const update = action(function* () {
      store.profile.name = "Grace";
      store.items.push(2);
      store.map.set("second", 2);
      store.tags.add("two");
      store.weakMap.set(weakKey, 3);
      store.weakSet.delete(weakKey);
      store.weakSet.add(addedWeakKey);

      expect(store.profile.name).toBe("Grace");
      expect(store.items.join(",")).toBe("1,2");
      expect(store.map.get("second")).toBe(2);
      expect(store.map.size).toBe(2);
      expect([...store.tags].sort()).toEqual(["one", "two"]);
      expect(store.weakMap.get(weakKey)).toBe(3);
      expect(store.weakSet.has(weakKey)).toBe(false);
      expect(store.weakSet.has(addedWeakKey)).toBe(true);

      yield gate;
    });

    const result = update();
    expect(store.profile.name).toBe("Ada");
    expect(store.items).toEqual([1]);
    expect(store.map.has("second")).toBe(false);
    expect(store.tags.has("two")).toBe(false);
    expect(store.weakMap.get(weakKey)).toBe(1);
    expect(store.weakSet.has(weakKey)).toBe(true);
    expect(store.weakSet.has(addedWeakKey)).toBe(false);
    expect(seen).toHaveLength(1);

    resume();
    await result;
    await flushEffects();

    expect(store.profile.name).toBe("Grace");
    expect(store.items).toEqual([1, 2]);
    expect(store.map.get("second")).toBe(2);
    expect([...store.tags].sort()).toEqual(["one", "two"]);
    expect(store.weakMap.get(weakKey)).toBe(3);
    expect(store.weakSet.has(weakKey)).toBe(false);
    expect(store.weakSet.has(addedWeakKey)).toBe(true);
    expect(seen).toHaveLength(2);
    stop();
  });

  it("preserves Map and Set insertion order when actions delete and re-add entries", async () => {
    const store = $store({
      map: new Map<string, number>([["first", 1], ["second", 2]]),
      tags: new Set<string>(["first", "second"]),
    });
    const update = action(function* () {
      store.map.delete("first");
      store.map.set("first", 1);
      store.tags.delete("first");
      store.tags.add("first");

      expect([...store.map.keys()]).toEqual(["second", "first"]);
      expect([...store.tags]).toEqual(["second", "first"]);
      yield Promise.resolve();
    });

    const result = update();
    expect([...store.map.keys()]).toEqual(["first", "second"]);
    expect([...store.tags]).toEqual(["first", "second"]);

    await result;
    expect([...store.map.keys()]).toEqual(["second", "first"]);
    expect([...store.tags]).toEqual(["second", "first"]);
  });

  it("rolls back deep store drafts when an action fails", async () => {
    const store = $store({
      profile: { name: "Ada" },
      items: [1],
      map: new Map<string, number>([["first", 1]]),
      tags: new Set<string>(["one"]),
    });
    const failure = new Error("store action failed");
    const update = action(function* () {
      store.profile.name = "Grace";
      store.items.push(2);
      store.map.set("second", 2);
      store.tags.add("two");
      yield Promise.resolve();
      throw failure;
    });

    await expect(update()).rejects.toBe(failure);
    expect(store.profile.name).toBe("Ada");
    expect(store.items).toEqual([1]);
    expect(store.map.has("second")).toBe(false);
    expect(store.tags.has("two")).toBe(false);
  });

  it("resolves extracted collection methods against the active action draft", async () => {
    const weakKey = {};
    const weakValue = {};
    const store = $store({
      map: new Map<string, number>([["initial", 1]]),
      weakMap: new WeakMap<object, number>([[weakKey, 1]]),
      weakSet: new WeakSet<object>(),
    });
    const mapGet = store.map.get;
    const mapHas = store.map.has;
    const weakMapGet = store.weakMap.get;
    const weakSetHas = store.weakSet.has;

    const update = action(function* () {
      store.map.set("staged", 2);
      store.weakMap.set(weakKey, 3);
      store.weakSet.add(weakValue);

      expect(mapGet("staged")).toBe(2);
      expect(mapHas("staged")).toBe(true);
      expect(weakMapGet(weakKey)).toBe(3);
      expect(weakSetHas(weakValue)).toBe(true);
      yield Promise.resolve();
    });

    const result = update();
    expect(mapGet("staged")).toBeUndefined();
    expect(mapHas("staged")).toBe(false);
    expect(weakMapGet(weakKey)).toBe(1);
    expect(weakSetHas(weakValue)).toBe(false);

    await result;
    expect(mapGet("staged")).toBe(2);
    expect(mapHas("staged")).toBe(true);
    expect(weakMapGet(weakKey)).toBe(3);
    expect(weakSetHas(weakValue)).toBe(true);
  });

  it("rejects object meta-operations that would bypass action store drafts", async () => {
    const store = $store({ profile: { name: "Ada" }, map: new Map<string, number>() });
    const update = action(function* () {
      expect(() => Object.preventExtensions(store.profile)).toThrow(
        "Cannot prevent extensions on a store inside an action.",
      );
      expect(() => Object.setPrototypeOf(store.profile, null)).toThrow(
        "Cannot change a store prototype inside an action.",
      );
      expect(() => Object.preventExtensions(store.map)).toThrow(
        "Cannot prevent extensions on a store inside an action.",
      );
      yield Promise.resolve();
    });

    await update();
    expect(Object.isExtensible(store.profile)).toBe(true);
    expect(Object.isExtensible(store.map)).toBe(true);
    expect(Object.getPrototypeOf(store.profile)).not.toBeNull();
  });

  it("validates all store drafts before committing staged state writes", async () => {
    const count = $state(0);
    const store = $store({ name: "Ada" });
    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });
    const update = action(function* () {
      count.value = 1;
      Reflect.set(store, "added", "staged");
      yield gate;
    });

    const result = update();
    expect(count.value).toBe(0);
    expect(Reflect.get(store, "added")).toBeUndefined();

    Object.preventExtensions(store);
    resume();

    await expect(result).rejects.toThrow(
      "An action store property change cannot be committed.",
    );
    expect(count.value).toBe(0);
    expect(Reflect.get(store, "added")).toBeUndefined();
    expect(store.name).toBe("Ada");
  });

  it("rejects structural store mutations on objects made non-extensible before an action", async () => {
    const store = $store({
      profile: { name: "Ada" },
      items: [1, 2],
    });
    Object.preventExtensions(store.profile);
    Object.preventExtensions(store.items);

    const update = action(function* () {
      expect(() => Reflect.set(store.profile, "added", 3)).toThrow(
        "Actions cannot add or delete properties on a non-extensible store.",
      );
      expect(() => Reflect.deleteProperty(store.profile, "name")).toThrow(
        "Actions cannot add or delete properties on a non-extensible store.",
      );
      expect(() => store.items.push(3)).toThrow(
        "Actions cannot add or delete properties on a non-extensible store.",
      );
      expect(() => store.items.pop()).toThrow(
        "Actions cannot add or delete properties on a non-extensible store.",
      );
      yield Promise.resolve();
    });

    await update();
    expect(store.profile).toEqual({ name: "Ada" });
    expect(store.items).toEqual([1, 2]);
    expect(Object.isExtensible(store.profile)).toBe(false);
    expect(Object.isExtensible(store.items)).toBe(false);
  });

  it("merges concurrent action drafts without replaying unchanged fields", async () => {
    const store = $store({ profile: { name: "Ada", role: "user" } });
    let resumeFirst!: () => void;
    let resumeSecond!: () => void;
    const firstGate = new Promise<void>(resolve => { resumeFirst = resolve; });
    const secondGate = new Promise<void>(resolve => { resumeSecond = resolve; });

    const first = action(function* () {
      store.profile.name = "Grace";
      yield firstGate;
    });
    const second = action(function* () {
      // This is equal to the value seen when the second action began. It must
      // not overwrite the first action's later commit to the same object.
      store.profile.name = "Ada";
      store.profile.role = "admin";
      yield secondGate;
    });

    const firstResult = first();
    const secondResult = second();
    expect(store.profile).toEqual({ name: "Ada", role: "user" });

    resumeFirst();
    await firstResult;
    resumeSecond();
    await secondResult;

    expect(store.profile).toEqual({ name: "Grace", role: "admin" });
  });

  it("exposes staged object additions and deletions to property reflection", async () => {
    const store = $store({ keep: 1, remove: 2 }) as unknown as {
      keep: number;
      remove?: number;
      added?: number;
    };
    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });
    const update = action(function* () {
      Reflect.deleteProperty(store, "remove");
      store.added = 3;
      expect(Object.keys(store).sort()).toEqual(["added", "keep"]);
      expect(Object.hasOwn(store, "added")).toBe(true);
      expect(Reflect.getOwnPropertyDescriptor(store, "added")?.value).toBe(3);
      yield gate;
    });

    const result = update();
    expect(Object.keys(store).sort()).toEqual(["keep", "remove"]);
    expect(Object.hasOwn(store, "added")).toBe(false);
    resume();
    await result;
    expect(Object.keys(store).sort()).toEqual(["added", "keep"]);
    expect(store.added).toBe(3);
    expect(Object.hasOwn(store, "remove")).toBe(false);
  });

  it("reads synchronous computed values from staged inputs without publishing early", async () => {
    const count = $state(0);
    const doubled = $computed(() => count.value * 2);
    const seen: number[] = [];
    const stop = $effect(() => {
      seen.push(doubled.value);
    });
    await flushEffects();

    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });
    const update = action(function* () {
      count.value = 4;
      expect(doubled.value).toBe(8);
      yield gate;
      expect(doubled.value).toBe(8);
    });

    const result = update();
    expect(count.value).toBe(0);
    expect(doubled.value).toBe(0);
    expect(seen).toEqual([0]);

    resume();
    await result;
    await flushEffects();

    expect(count.value).toBe(4);
    expect(doubled.value).toBe(8);
    expect(seen).toEqual([0, 8]);
    stop();
  });

  it("rejects asynchronous computed reads inside an action rather than publishing them", async () => {
    const source = $state(1);
    const asynchronous = $computed(async () => source.value * 2);
    const update = action(function* () {
      source.value = 2;
      yield Promise.resolve();
      expect(() => asynchronous.value).toThrow(
        "Reading an asynchronous computed value inside action() is not supported",
      );
    });

    await update();
    expect(source.value).toBe(2);
  });

  it("re-enters the transaction after an async generator yields", async () => {
    const count = $state(0);
    let resumeAwait!: () => void;
    let resumeSecondAwait!: () => void;
    let markAfterAwait!: () => void;
    let markStagedWrite!: () => void;
    const firstGate = new Promise<void>(resolve => { resumeAwait = resolve; });
    const secondGate = new Promise<void>(resolve => { resumeSecondAwait = resolve; });
    const afterAwait = new Promise<void>(resolve => { markAfterAwait = resolve; });
    const stagedWrite = new Promise<void>(resolve => { markStagedWrite = resolve; });

    const update = action(async function* () {
      count.value = 1;
      await firstGate;
      count.value = 2; // This continuation is outside the action transaction.
      markAfterAwait();
      yield; // The wrapper resumes the next generator step inside the transaction.
      count.value = 3;
      markStagedWrite();
      await secondGate;
      yield;
      return count.value;
    });

    const result = update();
    expect(count.value).toBe(0);

    resumeAwait();
    await afterAwait;
    expect(count.value).toBe(2);

    await stagedWrite;
    expect(count.value).toBe(2);

    resumeSecondAwait();
    await expect(result).resolves.toBe(3);
    expect(count.value).toBe(3);
  });

  it("rejects a parent action that completes before a nested action settles", async () => {
    const count = $state(0);
    let resumeChild!: () => void;
    let childPromise!: Promise<void>;
    const gate = new Promise<void>(resolve => { resumeChild = resolve; });
    const child = action(function* () {
      count.value = 2;
      yield gate;
    });
    const parent = action(function* () {
      count.value = 1;
      childPromise = child();
      yield Promise.resolve();
      return 1;
    });

    await expect(parent()).rejects.toThrow(
      "Nested actions must be yielded or awaited before the parent action completes.",
    );
    expect(count.value).toBe(0);

    resumeChild();
    await childPromise;
    expect(count.value).toBe(0);
  });

  it("rejects overlapping nested actions to preserve savepoint isolation", async () => {
    const count = $state(0);
    let resumeFirst!: () => void;
    const firstGate = new Promise<void>(resolve => { resumeFirst = resolve; });
    const first = action(function* () {
      count.value = 2;
      yield firstGate;
    });
    const second = action(function* () {
      count.value = 3;
      yield Promise.resolve();
    });

    const parent = action(function* () {
      count.value = 1;
      const firstResult = first();
      try {
        yield second();
      } catch (cause) {
        expect(cause).toBeInstanceOf(Error);
        expect((cause as Error).message).toContain("Nested actions must run sequentially");
      }
      yield firstResult;
      return count.value;
    });

    const result = parent();
    expect(count.value).toBe(0);
    resumeFirst();
    await expect(result).resolves.toBe(2);
    expect(count.value).toBe(2);
  });

  it("rolls back a failed nested action to its savepoint when the parent catches it", async () => {
    const count = $state(0);
    const store = $store({ profile: { name: "Ada" } });
    const failure = new Error("nested action failed");
    const inner = action(function* () {
      count.value = 2;
      store.profile.name = "Grace";
      yield Promise.resolve();
      throw failure;
    });
    const outer = action(function* () {
      count.value = 1;
      try {
        yield inner();
      } catch (cause) {
        expect(cause).toBe(failure);
      }
      expect(count.value).toBe(1);
      expect(store.profile.name).toBe("Ada");
      count.value = 3;
      return count.value;
    });

    await expect(outer()).resolves.toBe(3);
    expect(count.value).toBe(3);
    expect(store.profile.name).toBe("Ada");
  });

  it("waits for a Promise returned by the generator before committing", async () => {
    const count = $state(0);
    let resolveResult!: (value: number) => void;
    const returned = new Promise<number>(resolve => { resolveResult = resolve; });
    const update = action(function* () {
      count.value = 7;
      yield Promise.resolve();
      return returned;
    });

    const result = update();
    expect(count.value).toBe(0);
    resolveResult(42);
    await expect(result).resolves.toBe(42);
    expect(count.value).toBe(7);
  });

  it("discards staged writes when the generator's returned Promise rejects", async () => {
    const count = $state(0);
    const failure = new Error("returned Promise failed");
    const update = action(function* () {
      count.value = 7;
      yield Promise.resolve();
      return Promise.reject(failure);
    });

    await expect(update()).rejects.toBe(failure);
    expect(count.value).toBe(0);
  });

  it("holds render effects until action-triggered async derivations settle", async () => {
    const count = $state(0);
    const [shownCount, setShownCount] = createOptimistic(() => count.value);
    const requests: Array<{
      value: number;
      resolve: (value: number) => void;
    }> = [];

    const derived = $computed(() => {
      const value = shownCount.value;
      return new Promise<number>(resolve => {
        requests.push({ value, resolve });
      });
    });

    expect(requests.map(request => request.value)).toEqual([0]);
    requests[0].resolve(0);
    for (let index = 0; index < 12; index++) await Promise.resolve();

    const rendered: number[] = [];
    let renderAttempts = 0;
    const stop = $renderEffect(() => {
      renderAttempts++;
      try {
        rendered.push(derived.value);
      } catch (cause) {
        if (!(cause instanceof Error)) throw cause;
        rendered.push(-1);
      }
    });

    expect(rendered).toEqual([0]);
    expect(renderAttempts).toBe(1);

    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });
    const save = action(function* () {
      setShownCount(1);
      count.value = 2;
      yield gate;
    });

    const result = save();
    expect(requests.map(request => request.value)).toEqual([0, 1]);
    expect(rendered).toEqual([0]);
    expect(renderAttempts).toBe(1);

    resume();
    await result;

    // The optimistic pass is superseded by the committed source value, but
    // the final async derivation still owns the action's render hold.
    expect(requests.map(request => request.value)).toEqual([0, 1, 2]);
    expect(rendered).toEqual([0]);
    expect(renderAttempts).toBe(1);

    requests[1].resolve(100); // stale optimistic result must not release the hold.
    for (let index = 0; index < 8; index++) await Promise.resolve();
    expect(rendered).toEqual([0]);
    expect(renderAttempts).toBe(1);

    requests[2].resolve(2);
    for (let index = 0; index < 12; index++) await Promise.resolve();

    expect(rendered).toEqual([0, 2]);
    expect(renderAttempts).toBe(2);

    stop();
  });

  it("commits an action after its final yielded step", async () => {
    const count = $state(1);
    const update = action(function* () {
      count.value = 7;
      yield Promise.resolve();
      return count.value;
    });

    const result = update();
    expect(count.value).toBe(1);
    await expect(result).resolves.toBe(7);
    expect(count.value).toBe(7);
  });
});
