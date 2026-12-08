import { describe, expect, it } from "vitest";

import { action } from "../../src/reactivity/action";
import { createOptimisticStore } from "../../src/reactivity/store";

describe("reactivity/createOptimisticStore", () => {
  it("shows object, array, and Map drafts outside the action and commits on success", async () => {
    const [store, setOptimisticStore] = createOptimisticStore({
      profile: { name: "Ada" },
      items: [1],
      roles: new Map([["reader", true]]),
      tags: new Set(["typescript"]),
    });
    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });

    const save = action(function* () {
      setOptimisticStore(draft => {
        draft.profile.name = "Grace";
        draft.items.push(2);
        draft.roles.set("admin", true);
        draft.tags.add("reactivity");
      });

      expect(store.profile.name).toBe("Grace");
      expect(store.items).toEqual([1, 2]);
      expect(store.roles.get("admin")).toBe(true);
      expect(store.tags.has("reactivity")).toBe(true);
      yield gate;
    });

    const result = save();

    // The action's store draft is visible without committing the underlying objects.
    expect(store.profile.name).toBe("Grace");
    expect(store.items).toEqual([1, 2]);
    expect(store.roles.has("admin")).toBe(true);
    expect(store.tags.has("reactivity")).toBe(true);

    resume();
    await result;

    expect(store.profile.name).toBe("Grace");
    expect(store.items).toEqual([1, 2]);
    expect(store.roles.get("admin")).toBe(true);
    expect(store.tags.has("reactivity")).toBe(true);
  });

  it("drops object and collection drafts when the action fails", async () => {
    const [store, setOptimisticStore] = createOptimisticStore({
      profile: { name: "Ada" },
      values: new Map([["count", 1]]),
      tags: new Set(["stable"]),
    });
    const failure = new Error("save failed");
    let resume!: () => void;
    const gate = new Promise<void>(resolve => { resume = resolve; });

    const save = action(function* () {
      setOptimisticStore(draft => {
        draft.profile.name = "Grace";
        draft.values.set("count", 2);
        draft.tags.add("temporary");
      });
      yield gate;
      throw failure;
    });

    const result = save();

    expect(store.profile.name).toBe("Grace");
    expect(store.values.get("count")).toBe(2);
    expect(store.tags.has("temporary")).toBe(true);

    resume();
    await expect(result).rejects.toBe(failure);

    expect(store.profile.name).toBe("Ada");
    expect(store.values.get("count")).toBe(1);
    expect(store.tags.has("temporary")).toBe(false);
  });

  it("restores a partial store update when an optimistic updater throws", async () => {
    const [store, setOptimisticStore] = createOptimisticStore({
      profile: { name: "Ada", role: "user" },
    });
    const failure = new Error("updater failed");

    const save = action(function* () {
      expect(() => setOptimisticStore(draft => {
        draft.profile.name = "Grace";
        throw failure;
      })).toThrow(failure);

      expect(store.profile.name).toBe("Ada");
      yield Promise.resolve();
    });

    await save();
    expect(store.profile).toEqual({ name: "Ada", role: "user" });
  });

  it("requires store optimistic updates to run inside an active action", () => {
    const [store, setOptimisticStore] = createOptimisticStore({ count: 0 });

    expect(() => setOptimisticStore(draft => {
      draft.count = 1;
    })).toThrow("Optimistic stores can only be written inside an active action().");

    expect(store.count).toBe(0);
  });
});
