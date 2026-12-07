import { AsyncLocalStorage } from "node:async_hooks";
import { describe, expect, it } from "vitest";

import {
  getOwnerContext,
  modifyOwnerContext,
  runWithOwnerContext,
  setOwnerContext,
} from "../../src/context/owner-context";
import {
  installOwnerExecutionStorage,
  type OwnerExecutionFrame,
  type OwnerExecutionStorage,
} from "../../src/life-cycle/owner-execution";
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


  it("preserves lifecycle and context owners across async continuations in one storage", async () => {
    const storageKey = Symbol.for("vynn.owner-execution-storage.v2");
    const existing = (globalThis as unknown as Record<symbol, unknown>)[storageKey];
    const storage = (existing as OwnerExecutionStorage | undefined) ??
      new AsyncLocalStorage<OwnerExecutionFrame>();

    installOwnerExecutionStorage(storage);
    installOwnerExecutionStorage(storage);

    expect(() =>
      installOwnerExecutionStorage(new AsyncLocalStorage<OwnerExecutionFrame>()),
    ).toThrow("Owner execution storage has already been installed");

    const owner = createOwner(null);
    const key = Symbol("test");

    runWithOwner(owner, () => setOwnerContext(key, "async context"));

    const lifecycleResult = await runWithOwner(owner, async () => {
      await Promise.resolve();

      return {
        owner: getOwner(),
        value: getOwnerContext(key),
      };
    });

    expect(lifecycleResult.owner).toBe(owner);
    expect(lifecycleResult.value).toBe("async context");

    const contextResult = await runWithOwnerContext(owner, async () => {
      await Promise.resolve();

      return runWithOwner(null, () => ({
        owner: getOwner(),
        value: getOwnerContext(key),
      }));
    });

    expect(contextResult.owner).toBeNull();
    expect(contextResult.value).toBe("async context");

    const firstContextOwner = createOwner(null);
    const secondContextOwner = createOwner(null);
    const firstLifecycleOwner = createOwner(null);
    const secondLifecycleOwner = createOwner(null);
    const firstKey = Symbol("first-context");
    const secondKey = Symbol("second-context");

    runWithOwner(firstContextOwner, () => setOwnerContext(firstKey, "first"));
    runWithOwner(secondContextOwner, () => setOwnerContext(secondKey, "second"));

    const [firstScope, secondScope] = await Promise.all([
      runWithOwnerContext(firstContextOwner, () =>
        runWithOwner(firstLifecycleOwner, async () => {
          await Promise.resolve();

          return {
            owner: getOwner(),
            value: runWithOwner(null, () => getOwnerContext(firstKey)),
          };
        }),
      ),
      runWithOwnerContext(secondContextOwner, () =>
        runWithOwner(secondLifecycleOwner, async () => {
          await Promise.resolve();

          return {
            owner: getOwner(),
            value: runWithOwner(null, () => getOwnerContext(secondKey)),
          };
        }),
      ),
    ]);

    expect(firstScope).toEqual({ owner: firstLifecycleOwner, value: "first" });
    expect(secondScope).toEqual({ owner: secondLifecycleOwner, value: "second" });

    disposeOwner(firstContextOwner);
    disposeOwner(secondContextOwner);
    disposeOwner(firstLifecycleOwner);
    disposeOwner(secondLifecycleOwner);

    disposeOwner(owner);
  });

  it("keeps lifecycle and context owners independent when nested", () => {
    const contextOwner = createOwner(null);
    const lifecycleOwner = createOwner(null);
    const key = Symbol("nested-context");

    runWithOwner(contextOwner, () => setOwnerContext(key, "context owner"));

    const result = runWithOwnerContext(contextOwner, () =>
      runWithOwner(lifecycleOwner, () => {
        const lifecycleScope = {
          owner: getOwner(),
          value: getOwnerContext(key),
        };

        const contextOnlyScope = runWithOwner(null, () => ({
          owner: getOwner(),
          value: getOwnerContext(key),
        }));

        return { lifecycleScope, contextOnlyScope };
      }),
    );

    expect(result.lifecycleScope.owner).toBe(lifecycleOwner);
    expect(result.lifecycleScope.value).toBeUndefined();
    expect(result.contextOnlyScope.owner).toBeNull();
    expect(result.contextOnlyScope.value).toBe("context owner");

    expect(getOwner()).toBeNull();
    expect(getOwnerContext(key)).toBeUndefined();

    disposeOwner(contextOwner);
    disposeOwner(lifecycleOwner);
  });

  it("returns false when there is no existing value to update", () => {
    const owner = createOwner(null);

    expect(runWithOwner(owner, () =>
      modifyOwnerContext(Symbol("missing"), () => "value"),
    )).toBe(false);

    disposeOwner(owner);
  });
});
