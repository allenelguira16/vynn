import { describe, expect, it } from "vitest";
import { createOwner, createRoot, disposeOwner, flushOwnerMounts, getOwner, onCleanup, registerOwnerMount, onCleanup as registerCleanup, registerOwnerCleanup, runWithOwner, type Owner } from "../src/life-cycle/owner";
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

  it("rejects lifecycle registration and execution on disposed owners", () => {
    const owner = createOwner(null);
    disposeOwner(owner);

    expect(() => createOwner(owner)).toThrow(/disposed parent/);
    expect(() => runWithOwner(owner, () => undefined)).toThrow(/disposed owner/);
    expect(() => registerOwnerCleanup(owner, () => undefined)).toThrow(/disposed owner/);
    expect(() => registerOwnerMount(owner, () => undefined)).toThrow(/disposed owner/);
  });

  it("aggregates child and parent cleanup failures without skipping disposal", () => {
    const parent = createOwner(null);
    const child = createOwner(parent);
    registerOwnerCleanup(parent, () => { throw new Error("parent cleanup"); });
    registerOwnerCleanup(child, () => { throw new Error("child cleanup"); });

    let caught: unknown;
    try {
      disposeOwner(parent);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(AggregateError);
    expect((caught as AggregateError).errors).toHaveLength(2);
    expect(parent.disposed).toBe(true);
    expect(child.disposed).toBe(true);
    expect(child.parent).toBeNull();
    expect(parent.children).toBeUndefined();
  });

  it("flushes nested mount roots after the current mount pass completes", () => {
    const parent = createOwner(null);
    const child = createOwner(parent);
    const calls: string[] = [];

    registerOwnerMount(child, () => { calls.push("child"); });
    registerOwnerMount(parent, () => {
      calls.push("parent");
      flushOwnerMounts(child);
      return () => calls.push("parent cleanup");
    });

    flushOwnerMounts(parent);
    expect(calls).toEqual(["child", "parent"]);

    disposeOwner(parent);
    expect(calls).toEqual(["child", "parent", "parent cleanup"]);
  });

  it("runs mount callbacks registered after mounting immediately", () => {
    const owner = createOwner(null);
    owner.mounted = true;
    const calls: string[] = [];

    registerOwnerMount(owner, () => {
      calls.push("mounted");
      return () => calls.push("cleanup");
    });

    expect(calls).toEqual(["mounted"]);
    disposeOwner(owner);
    expect(calls).toEqual(["mounted", "cleanup"]);
  });

  it("aggregates errors from independent mount callbacks", () => {
    const owner = createOwner(null);
    registerOwnerMount(owner, () => { throw new Error("first mount"); });
    registerOwnerMount(owner, () => { throw new Error("second mount"); });

    expect(() => flushOwnerMounts(owner)).toThrow(AggregateError);
    disposeOwner(owner);
  });

  it("disposes a root when its callback throws", () => {
    let cleaned = false;

    expect(() => createRoot(() => {
      registerCleanup(() => { cleaned = true; });
      throw new Error("root callback failed");
    })).toThrow("root callback failed");

    expect(cleaned).toBe(true);
  });

  it("returns a harmless cleanup registration when there is no active owner", () => {
    let calls = 0;
    const unregister = registerCleanup(() => { calls++; });

    unregister();
    expect(calls).toBe(0);
  });
});
