import { afterEach, describe, expect, it, vi } from "vitest";
import { createContext } from "../src/components/provider-context";
import { onDestroy } from "../src/life-cycle/on-destroy";
import { createOwner, disposeOwner, getOwner, runWithOwner } from "../src/life-cycle/owner";
import { onMount } from "../src/life-cycle/on-mount";

describe("owner-only context and lifecycle APIs", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("requires an active owner for Provider and useContext", () => {
    const [Provider, useValue] = createContext<string>();

    expect(() => Provider({ value: "missing owner", children: null })).toThrow(/component owner/);
    expect(() => useValue()).toThrow(/matching Provider/);
  });

  it("resolves the nearest provider when nested values shadow a parent", () => {
    const [Provider, useValue] = createContext<string>();
    const root = createOwner(null);
    const child = createOwner(root);

    runWithOwner(root, () => Provider({ value: "parent", children: null }));
    expect(runWithOwner(child, useValue)).toBe("parent");

    runWithOwner(child, () => Provider({ value: "child", children: null }));
    expect(runWithOwner(child, useValue)).toBe("child");
    expect(runWithOwner(root, useValue)).toBe("parent");

    disposeOwner(root);
  });

  it("requires owners for client lifecycle registration", () => {
    vi.stubEnv("SSR", false);
    expect(() => onDestroy(() => {})).toThrow(/inside a component owner/);
    expect(() => onMount(() => {})).toThrow(/inside a component owner/);
  });

  it("runs mount cleanup when a mounted owner is disposed", () => {
    vi.stubEnv("SSR", false);
    const owner = createOwner(null);
    const calls: string[] = [];

    runWithOwner(owner, () => {
      onMount(() => {
        calls.push("mount");
        return () => calls.push("cleanup");
      });
    });

    // Mount callbacks are normally flushed by the renderer; an owner can be
    // marked mounted before a late registration, which executes immediately.
    owner.mounted = true;
    runWithOwner(owner, () => {
      onMount(() => {
        calls.push("late mount");
        return () => calls.push("late cleanup");
      });
    });

    disposeOwner(owner);
    expect(calls).toEqual(["late mount", "late cleanup"]);
  });

  it("restores the active owner after nested owner callbacks", () => {
    const root = createOwner(null);
    const child = createOwner(root);

    expect(getOwner()).toBeNull();
    runWithOwner(root, () => {
      expect(getOwner()).toBe(root);
      runWithOwner(child, () => expect(getOwner()).toBe(child));
      expect(getOwner()).toBe(root);
    });
    expect(getOwner()).toBeNull();

    disposeOwner(root);
  });

  it("preserves the original cleanup error while clearing owner state", () => {
    const owner = createOwner(null);
    runWithOwner(owner, () => onDestroy(() => {
      throw new Error("destroy failed");
    }));

    expect(() => disposeOwner(owner)).toThrow("destroy failed");
    expect(owner.disposed).toBe(true);
    expect(owner.parent).toBeNull();
    expect(getOwner()).toBeNull();
  });
});
