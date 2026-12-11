import { describe, expect, it } from "vitest";

import { createComputation } from "../../src/reactivity/graph";
import { $effect } from "../../src/reactivity/effect";

import {
  bindOwner,
  captureOwner,
  createOwner,
  disposeOwner,
  getOwner,
  getOwnerCleanups,
  runWithOwner,
} from "../../src/life-cycle/owner";

describe("Owner execution context", () => {
  it("gives owner-independent computations a detached root Owner", () => {
    let activeOwner: ReturnType<typeof getOwner> = null;
    const computation = createComputation(() => {
      activeOwner = getOwner();
    });

    computation.run();

    expect(computation.owner.parent).toBeNull();
    expect(computation.owner.id).toBeUndefined();
    expect(activeOwner).toBe(computation.owner);

    const owner = computation.owner;
    computation.dispose();
    expect(owner.disposed).toBe(true);
  });

  it("owns and disposes effects created outside a component Owner", () => {
    const observed = {
      effectOwner: null as ReturnType<typeof getOwner>,
      cleanupOwner: null as ReturnType<typeof getOwner>,
    };

    const stop = $effect(() => {
      observed.effectOwner = getOwner();
      return () => {
        observed.cleanupOwner = getOwner();
      };
    });

    expect(observed.effectOwner).not.toBeNull();
    expect(observed.effectOwner?.parent).toBeNull();

    stop();

    expect(observed.cleanupOwner).toBe(observed.effectOwner);
    expect(observed.effectOwner?.disposed).toBe(true);
  });

  it("restores nested owners after synchronous callbacks", () => {
    const first = createOwner(null);
    const second = createOwner(null);

    expect(getOwner()).toBeNull();

    runWithOwner(first, () => {
      expect(getOwner()).toBe(first);

      runWithOwner(second, () => {
        expect(getOwner()).toBe(second);
      });

      expect(getOwner()).toBe(first);
    });

    expect(getOwner()).toBeNull();

    disposeOwner(first);
    disposeOwner(second);
  });

  it("captures and restores an owner for a later synchronous callback", async () => {
    const owner = createOwner(null);
    let callback!: () => ReturnType<typeof getOwner>;

    runWithOwner(owner, () => {
      expect(captureOwner()).toBe(owner);
      callback = bindOwner(() => getOwner());
    });

    expect(getOwner()).toBeNull();
    await expect(Promise.resolve().then(callback)).resolves.toBe(owner);

    disposeOwner(owner);
  });

  it("runs cleanup callbacks inside the disposing owner", () => {
    const owner = createOwner(null);
    let cleanupOwner: ReturnType<typeof getOwner> = null;

    getOwnerCleanups(owner).push(() => {
      cleanupOwner = getOwner();
    });

    disposeOwner(owner);

    expect(cleanupOwner).toBe(owner);
    expect(owner.context).toBeUndefined();
  });

  it("rejects callbacks bound to an owner after it has been disposed", () => {
    const owner = createOwner(null);
    let callback!: () => ReturnType<typeof getOwner>;

    runWithOwner(owner, () => {
      callback = bindOwner(() => getOwner());
    });

    disposeOwner(owner);

    expect(callback).toThrow(/disposed Owner/);
  });
});
