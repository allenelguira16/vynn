import { describe, expect, it } from "vitest";

import { createComputation } from "@vynn/reactivity/internal/reactivity/graph";
import { $effect } from "@vynn/reactivity/internal/reactivity/effect";
import { $computed } from "@vynn/reactivity/internal/reactivity/computed";

import {
  bindOwner,
  captureOwner,
  createOwner,
  disposeOwner,
  getOwner,
  getOwnerCleanups,
  runWithOwner,
} from "@vynn/reactivity/internal/life-cycle/owner";

describe("Owner execution context", () => {
  it("uses an ownerless computation as its own detached root Owner", () => {
    let activeOwner: ReturnType<typeof getOwner> = null;
    const computation = createComputation(() => {
      activeOwner = getOwner();
    });

    computation.run();

    expect(computation.parent).toBeNull();
    expect(computation.id).toBeUndefined();
    expect(activeOwner).toBe(computation);

    computation.dispose();
    expect(computation.disposed).toBe(true);
  });

  it("releases the user callback when a computation is disposed", () => {
    const callback = () => {};
    const computation = createComputation(callback);

    computation.run();
    computation.dispose();

    expect(computation.callback).not.toBe(callback);
    expect(computation.parent).toBeNull();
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

  it("masks the ambient Owner for computed getters and restores explicit nested scopes", () => {
    const owner = createOwner(null);
    const nestedOwner = createOwner(null);
    let computedOwner: ReturnType<typeof getOwner> = owner;
    let nestedOwnerSeen: ReturnType<typeof getOwner> = null;
    let nestedNullOwnerSeen: ReturnType<typeof getOwner> = owner;
    let ownerAfterNestedRun: ReturnType<typeof getOwner> = owner;
    let ownerAfterThrow: ReturnType<typeof getOwner> = owner;
    let capturedOwner: ReturnType<typeof getOwner> = owner;

    const value = runWithOwner(owner, () => $computed(() => {
      computedOwner = getOwner();

      runWithOwner(nestedOwner, () => {
        nestedOwnerSeen = getOwner();
      });
      ownerAfterNestedRun = getOwner();

      runWithOwner(null, () => {
        nestedNullOwnerSeen = getOwner();
      });

      try {
        runWithOwner(nestedOwner, () => {
          throw new Error("nested owner failure");
        });
      } catch (cause) {
        if (!(cause instanceof Error) || cause.message !== "nested owner failure") {
          throw cause;
        }
      }
      ownerAfterThrow = getOwner();

      capturedOwner = bindOwner(() => getOwner())();
      return 42;
    }));

    expect(value.value).toBe(42);
    expect(computedOwner).toBeNull();
    expect(nestedOwnerSeen).toBe(nestedOwner);
    expect(ownerAfterNestedRun).toBeNull();
    expect(nestedNullOwnerSeen).toBeNull();
    expect(ownerAfterThrow).toBeNull();
    expect(capturedOwner).toBeNull();
    expect(getOwner()).toBeNull();

    disposeOwner(owner);
    disposeOwner(nestedOwner);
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
