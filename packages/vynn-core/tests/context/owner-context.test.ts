import { AsyncLocalStorage } from "node:async_hooks";
import { describe, expect, it } from "vitest";

import {
  getOwnerContext,
  installOwnerContextExecutionStorage,
  modifyOwnerContext,
  runWithOwnerContext,
  setOwnerContext,
  type OwnerContextExecutionStorage,
} from "../../src/context/owner-context";
import {
  createOwner,
  disposeOwner,
  getOwner,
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

  it("reads ancestor values written after the child was created", () => {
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

  it("updates only the nearest owner that provided a shadowed value", () => {
    const root = createOwner(null);
    const parent = createOwner(root);
    const child = createOwner(parent);
    const key = Symbol("test");

    runWithOwner(root, () => setOwnerContext(key, "root"));
    runWithOwner(parent, () => setOwnerContext(key, "parent"));

    const updated = runWithOwner(child, () =>
      modifyOwnerContext<string>(key, value => value + " updated"),
    );

    expect(updated).toBe(true);
    expect(runWithOwner(child, () => getOwnerContext(key))).toBe("parent updated");
    expect(runWithOwner(parent, () => getOwnerContext(key))).toBe("parent updated");
    expect(runWithOwner(root, () => getOwnerContext(key))).toBe("root");

    disposeOwner(root);
  });

  it("can modify an explicitly undefined context value", () => {
    const parent = createOwner(null);
    const child = createOwner(parent);
    const key = Symbol("test");

    runWithOwner(parent, () => setOwnerContext(key, undefined));

    const updated = runWithOwner(child, () =>
      modifyOwnerContext<string | undefined>(key, () => "initialized"),
    );

    expect(updated).toBe(true);
    expect(runWithOwner(child, () => getOwnerContext(key))).toBe("initialized");

    disposeOwner(parent);
  });

  it("treats prototype-sensitive string keys as ordinary context keys", () => {
    const owner = createOwner(null);

    runWithOwner(owner, () => setOwnerContext("__proto__", "safe"));

    expect(runWithOwner(owner, () => getOwnerContext<string>("__proto__"))).toBe("safe");
    expect(Object.getPrototypeOf(owner.context)).toBeNull();

    disposeOwner(owner);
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


  it("reads inherited values without activating the lifecycle owner", () => {
    const owner = createOwner(null);
    const key = Symbol("test");

    runWithOwner(owner, () => setOwnerContext(key, "context"));

    const result = runWithOwnerContext(owner, () =>
      runWithOwner(null, () => ({
        owner: getOwner(),
        value: getOwnerContext(key),
      })),
    );

    expect(result.owner).toBeNull();
    expect(result.value).toBe("context");

    disposeOwner(owner);
  });


  it("preserves context lookup across async continuations", async () => {
    const storageKey = Symbol.for("vynn.owner-context-execution-storage.v1");
    const existing = (globalThis as unknown as Record<symbol, unknown>)[storageKey];
    const storage = (existing as OwnerContextExecutionStorage | undefined) ??
      new AsyncLocalStorage<ReturnType<typeof createOwner> | null>();

    installOwnerContextExecutionStorage(storage);
    installOwnerContextExecutionStorage(storage);

    expect(() =>
      installOwnerContextExecutionStorage(
        new AsyncLocalStorage<ReturnType<typeof createOwner> | null>(),
      ),
    ).toThrow("Owner context execution storage has already been installed");

    const owner = createOwner(null);
    const key = Symbol("test");

    runWithOwner(owner, () => setOwnerContext(key, "async context"));

    const result = await runWithOwnerContext(owner, async () => {
      await Promise.resolve();

      return runWithOwner(null, () => ({
        owner: getOwner(),
        value: getOwnerContext(key),
      }));
    });

    expect(result.owner).toBeNull();
    expect(result.value).toBe("async context");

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
