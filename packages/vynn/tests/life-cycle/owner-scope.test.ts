import { describe, expect, it } from "vitest";

import { getOwnerContext, setOwnerContext } from "@vynn/reactivity/internal/context/owner-context";
import {
  createOwner,
  disposeOwner,
  getOwner,
  runWithOwner,
  type Owner,
} from "@vynn/reactivity/internal/life-cycle/owner";
import {
  runWithOwnerScope,
  runWithRootOwnerScope,
} from "@vynn/reactivity/internal/life-cycle/owner-scope";

describe("Owner scopes", () => {
  it("creates a transparent child Owner and disposes it after synchronous work", () => {
    const parent = createOwner(null);
    let scopeOwner!: Owner;

    const result = runWithOwner(parent, () => runWithOwnerScope(() => {
      scopeOwner = getOwner()!;
      expect(scopeOwner.parent).toBe(parent);
      expect(scopeOwner.id).toBeUndefined();
      expect(getOwner()).toBe(scopeOwner);
      return "done";
    }));

    expect(result).toBe("done");
    expect(scopeOwner.disposed).toBe(true);
    expect(getOwner()).toBeNull();
    disposeOwner(parent);
  });

  it("keeps an async scope alive until its Promise settles without propagating Owner activation", async () => {
    const parent = createOwner(null);
    let scopeOwner!: Owner;

    const result = runWithOwner(parent, () => runWithOwnerScope(async () => {
      scopeOwner = getOwner()!;
      await Promise.resolve();
      expect(getOwner()).toBeNull();
      return "settled";
    }));

    expect(scopeOwner.disposed).toBeFalsy();
    await expect(result).resolves.toBe("settled");
    expect(scopeOwner.disposed).toBe(true);
    expect(parent.children).not.toContain(scopeOwner);
    disposeOwner(parent);
  });

  it("disposes a scope when its callback throws", () => {
    let scopeOwner!: Owner;
    expect(() => runWithOwnerScope(() => {
      scopeOwner = getOwner()!;
      throw new Error("scope failed");
    })).toThrow("scope failed");
    expect(scopeOwner.disposed).toBe(true);
  });

  it("disposes a scope when its Promise rejects", async () => {
    let scopeOwner!: Owner;
    const failure = new Error("async scope failed");
    const result = runWithOwnerScope(async () => {
      scopeOwner = getOwner()!;
      await Promise.resolve();
      throw failure;
    });

    await expect(result).rejects.toBe(failure);
    expect(scopeOwner.disposed).toBe(true);
  });

  it("creates a root scope without inheriting parent context", () => {
    const parent = createOwner(null);
    const key = Symbol("scope");
    runWithOwner(parent, () => setOwnerContext(key, "parent"));

    runWithOwner(parent, () => runWithRootOwnerScope(() => {
      expect(getOwner()?.parent).toBeNull();
      expect(getOwnerContext(key)).toBeUndefined();
    }));

    disposeOwner(parent);
  });
});
