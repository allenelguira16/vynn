import { describe, expect, it } from "vitest";

import {
  getOwnerContext,
  modifyOwnerContext,
  runWithOwnerContext,
  setOwnerContext,
} from "../../src/context/owner-context";
import {
  createOwner,
  disposeOwner,
  runWithOwner,
} from "../../src/life-cycle/owner";

describe("Owner context", () => {
  it("stores and reads values on the active Owner", () => {
    const owner = createOwner(null);
    const key = Symbol("test");

    runWithOwner(owner, () => {
      setOwnerContext(key, "value");
      expect(getOwnerContext(key)).toBe("value");
      // Framework context now lives in the runtime sidecar, not the reactive Owner.
      expect(owner.context).toBeUndefined();
    });

    disposeOwner(owner);
  });

  it("reads values from the nearest ancestor", () => {
    const parent = createOwner(null);
    const child = runWithOwner(parent, () => createOwner());
    const key = Symbol("test");

    runWithOwner(parent, () => setOwnerContext(key, "parent"));

    expect(runWithOwner(child, () => getOwnerContext(key))).toBe("parent");
    disposeOwner(parent);
  });

  it("allows a child to shadow an ancestor value", () => {
    const parent = createOwner(null);
    const child = runWithOwner(parent, () => createOwner());
    const key = Symbol("test");

    runWithOwner(parent, () => setOwnerContext(key, "parent"));
    runWithOwner(child, () => setOwnerContext(key, "child"));

    expect(runWithOwner(child, () => getOwnerContext(key))).toBe("child");
    expect(runWithOwner(parent, () => getOwnerContext(key))).toBe("parent");
    disposeOwner(parent);
  });

  it("updates the nearest existing context value", () => {
    const parent = createOwner(null);
    const child = runWithOwner(parent, () => createOwner());
    const key = Symbol("test");

    runWithOwner(parent, () => setOwnerContext(key, 1));

    expect(runWithOwner(child, () =>
      modifyOwnerContext<number>(key, value => value + 1),
    )).toBe(true);
    expect(runWithOwner(parent, () => getOwnerContext(key))).toBe(2);
    expect(runWithOwner(child, () => getOwnerContext(key))).toBe(2);
    disposeOwner(parent);
  });

  it("requires an active Owner for writes", () => {
    expect(() => setOwnerContext(Symbol("outside"), "value")).toThrow(
      "Context values require an active Owner",
    );
  });

  it("masks an outer context in an ownerless nested scope and restores it", () => {
    const owner = createOwner(null);
    const key = Symbol("outer-context");
    let nestedValue: unknown = "not-read";
    let restoredValue: unknown;

    runWithOwner(owner, () => {
      setOwnerContext(key, "outer");
      runWithOwnerContext(owner, () => {
        runWithOwner(null, () => {
          runWithOwnerContext(null, () => {
            nestedValue = getOwnerContext(key);
          });
        });
        restoredValue = getOwnerContext(key);
      });
    });

    expect(nestedValue).toBeUndefined();
    expect(restoredValue).toBe("outer");
    disposeOwner(owner);
  });

  it("returns false when there is no existing value to update", () => {
    const owner = createOwner(null);
    expect(runWithOwner(owner, () =>
      modifyOwnerContext(Symbol("missing"), () => "value"),
    )).toBe(false);
    disposeOwner(owner);
  });
});
