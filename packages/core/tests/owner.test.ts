import { describe, expect, it } from "vitest";
import { createOwner, disposeOwner, getOwner, onCleanup, runWithOwner, type Owner } from "../src/life-cycle/owner";
import { $effect } from "../src/reactivity/effect";
import { $state } from "../src/reactivity/state";
import {
  registerCleanup,
  registerOwnerCleanup
} from "../src/life-cycle/owner";

describe("owner lifetimes", () => {
  it("disposes children before parent cleanups", () => {
    const events: string[] = [];
    const root = createOwner(null);
    const child = runWithOwner(root, () => createOwner());

    runWithOwner(root, () => onCleanup(() => events.push("root")));
    runWithOwner(child, () => onCleanup(() => events.push("child")));

    disposeOwner(root);

    expect(events).toEqual(["child", "root"]);
    expect(root.disposed).toBe(true);
    expect(child.disposed).toBe(true);
    expect(getOwner()).toBe(null);
  });

  it("runs effect cleanup inside its owner while disposing that owner", () => {
    const owner = createOwner(null);
    let cleanupOwner: Owner | null = null;

    runWithOwner(owner, () => {
      $effect(() => () => {
        cleanupOwner = getOwner();
      });
    });

    disposeOwner(owner);

    expect(cleanupOwner).toBe(owner);
    expect(owner.disposed).toBe(true);
  });

  it("stops effects owned by a disposed scope", () => {
    const value = $state(0);
    const values: number[] = [];
    const owner = createOwner(null);

    runWithOwner(owner, () => {
      $effect(() => { values.push(value.value); });
    });

    disposeOwner(owner);
    value.value = 1;

    expect(values).toEqual([0]);
  });

  it("restores the previous owner when an owned callback throws", () => {
    const owner = createOwner(null);
    const previousOwner = getOwner();

    expect(() => runWithOwner(owner, () => {
      expect(getOwner()).toBe(owner);
      throw new Error("owner callback failed");
    })).toThrow("owner callback failed");

    expect(getOwner()).toBe(previousOwner);
    disposeOwner(owner);
  });

  it("runs nested cleanup callbacks once when the root owner is disposed", () => {
    const parent = createOwner(null);
    const child = createOwner(parent);
    const calls: string[] = [];

    registerOwnerCleanup(parent, () => calls.push("parent"));
    registerOwnerCleanup(child, () => calls.push("child"));

    disposeOwner(parent);
    disposeOwner(parent);

    expect(calls.sort()).toEqual(["child", "parent"]);
  });

  it("allows a registered owner cleanup to be unregistered", () => {
    const owner = createOwner(null);
    let calls = 0;

    const unregister = registerOwnerCleanup(owner, () => { calls++; });
    unregister();
    disposeOwner(owner);

    expect(calls).toBe(0);
  });

  it("returns a harmless cleanup registration when there is no active owner", () => {
    let calls = 0;
    const unregister = registerCleanup(() => { calls++; });

    unregister();
    expect(calls).toBe(0);
  });
});
