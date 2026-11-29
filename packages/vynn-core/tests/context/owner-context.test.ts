import { describe, expect, it } from "vitest";

import {
  getOwnerContext,
  modifyOwnerContext,
  setOwnerContext,
} from "../../src/context/owner-context";
import {
  createOwner,
  disposeOwner,
  runWithOwner,
} from "../../src/life-cycle/owner";

describe("context/owner-context.ts", () => {
  it("stores and reads values from the current owner", () => {
    const owner = createOwner(null);
    const key = Symbol("test");

    runWithOwner(owner, () => {
      setOwnerContext(key, "value");
      expect(getOwnerContext(key)).toBe("value");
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

    const updated = runWithOwner(child, () =>
      modifyOwnerContext<number>(key, value => value + 1),
    );

    expect(updated).toBe(true);
    expect(runWithOwner(parent, () => getOwnerContext(key))).toBe(2);
    expect(runWithOwner(child, () => getOwnerContext(key))).toBe(2);

    disposeOwner(parent);
  });

  it("returns false when there is no existing value to update", () => {
    const owner = createOwner(null);

    expect(runWithOwner(owner, () =>
      modifyOwnerContext(Symbol("missing"), () => "value"),
    )).toBe(false);

    disposeOwner(owner);
  });
});
