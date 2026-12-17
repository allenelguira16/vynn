// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { runWithOwnerContext } from "@vynn/reactivity/internal/context/owner-context";
import {
  getOwnerContextScope,
  runWithComputedOwnerScopes,
  runWithResourceReadOwnerScope,
  setActiveComputedOwnerResolver,
} from "@vynn/reactivity/internal/life-cycle/owner-context-scope";
import { ASYNC_DATA_SSR_KEY } from "@vynn/render/internal/const";
import {
  createOwner,
  disposeOwner,
  getOwner,
  runWithOwner,
  type Owner,
} from "@vynn/reactivity/internal/life-cycle/owner";
import { $computed } from "@vynn/reactivity/internal/reactivity/computed";
import { getActiveComputedOwnerScope } from "@vynn/reactivity/internal/reactivity/graph";
import {
  allocateAsyncResourceID,
  allocateAsyncResourceIDFor,
  getAsyncResourceReadOwner,
  getAsyncResourceValues,
  hasAsyncResourceValue,
  initializeAsyncRuntime,
  peekAsyncHydrationResourceID,
  peekAsyncResourceID,
  readAsyncResourceValue,
  withAsyncResourceReadOwner,
  withAsyncResourceScope,
} from "@vynn/reactivity/internal/resource/registry";

describe("resource/registry.ts", () => {
  it("resolves Provider and resource Owners lazily from an active computed", () => {
    const owner = createOwner(null);
    let providerOwner: Owner | null | undefined;
    let resourceOwner: Owner | null = null;
    let lifecycleOwner: Owner | null = owner;

    const value = runWithOwner(owner, () => $computed(() => {
      lifecycleOwner = getOwner();
      providerOwner = getOwnerContextScope();
      resourceOwner = getAsyncResourceReadOwner();
      return 42;
    }));

    expect(value.value).toBe(42);
    expect(lifecycleOwner).toBeNull();
    expect(providerOwner).toBe(owner);
    expect(resourceOwner).toBe(owner);
    disposeOwner(owner);
  });

  it("keeps explicit nested scopes ahead of the active computed Owner", () => {
    const owner = createOwner(null);
    let providerOwner: Owner | null | undefined;
    let resourceOwner: Owner | null = owner;

    const value = runWithOwner(owner, () => $computed(() => {
      runWithOwnerContext(null, () => {
        runWithResourceReadOwnerScope(null, () => {
          providerOwner = getOwnerContextScope();
          resourceOwner = getAsyncResourceReadOwner();
        });
      });
      return 42;
    }));

    expect(value.value).toBe(42);
    expect(providerOwner).toBeNull();
    expect(resourceOwner).toBeNull();
    disposeOwner(owner);
  });

  it("uses the running graph node to skip computed scope resolver calls", () => {
    const owner = createOwner(null);
    const computation = { parent: owner, running: true };
    let resolverCalls = 0;

    setActiveComputedOwnerResolver(() => {
      resolverCalls++;
      return owner;
    });

    try {
      runWithComputedOwnerScopes(owner, computation, () => {
        // Entering a running computation scope must not query the resolver.
        expect(resolverCalls).toBe(0);

        // The regular Provider/resource accessors still resolve lazily.
        expect(getOwnerContextScope()).toBe(owner);
        expect(getAsyncResourceReadOwner()).toBe(owner);
      });

      expect(resolverCalls).toBe(2);
    } finally {
      setActiveComputedOwnerResolver(getActiveComputedOwnerScope);
      disposeOwner(owner);
    }
  });

  it("uses a single ComputedNode scope for Provider and resource owners", () => {
    const owner = createOwner(null);
    const computation = { parent: owner };
    let providerOwner: unknown;
    let resourceOwner: unknown;

    runWithComputedOwnerScopes(owner, computation, () => {
      providerOwner = getOwnerContextScope();
      resourceOwner = getAsyncResourceReadOwner();
    });

    expect(providerOwner).toBe(owner);
    expect(resourceOwner).toBe(owner);
    disposeOwner(owner);
  });

  it("skips a temporary scope for an ownerless computed without inherited context", () => {
    const computation = { parent: null };
    let providerScope: Owner | null | undefined;
    let resourceOwner: Owner | null = null;

    runWithOwner(null, () => {
      runWithComputedOwnerScopes(null, computation, () => {
        providerScope = getOwnerContextScope();
        resourceOwner = getAsyncResourceReadOwner();
      });
    });

    expect(providerScope).toBeUndefined();
    expect(resourceOwner).toBeNull();
  });

  it("keeps ownerless computed getters isolated from inherited resource scopes", () => {
    const owner = createOwner(null);
    const computation = { parent: null };
    let providerScope: Owner | null | undefined;
    let resourceOwner: Owner | null = owner;

    runWithOwner(owner, () => {
      withAsyncResourceReadOwner(owner, () => {
        runWithComputedOwnerScopes(null, computation, () => {
          providerScope = getOwnerContextScope();
          resourceOwner = getAsyncResourceReadOwner();
        });
      });
    });

    expect(providerScope).toBeNull();
    expect(resourceOwner).toBeNull();
    disposeOwner(owner);
  });

  it("retains an async computed Owner after the lifecycle parent is detached", () => {
    const owner = createOwner(null);
    const computation: { parent: Owner | null; computedOwner: Owner } = {
      parent: owner,
      computedOwner: owner,
    };
    let contextOwner: unknown;
    let resourceOwner: unknown;

    computation.parent = null;

    runWithComputedOwnerScopes(owner, computation, () => {
      contextOwner = getOwnerContextScope();
      resourceOwner = getAsyncResourceReadOwner();
    });

    expect(contextOwner).toBe(owner);
    expect(resourceOwner).toBe(owner);
    disposeOwner(owner);
  });

  it("keeps resource reads ownerless without installing a null scope", () => {
    const readOwner = runWithOwner(null, () =>
      withAsyncResourceReadOwner(null, () => getAsyncResourceReadOwner()),
    );

    expect(readOwner).toBeNull();
  });

  it("restores the inherited owner after an ownerless resource-read scope", () => {
    const owner = createOwner(null);
    let nestedOwner: ReturnType<typeof getAsyncResourceReadOwner> = owner;
    let restoredOwner: ReturnType<typeof getAsyncResourceReadOwner> = null;

    runWithOwner(owner, () => {
      runWithOwnerContext(owner, () => {
        withAsyncResourceReadOwner(owner, () => {
          runWithOwner(null, () => {
            withAsyncResourceReadOwner(null, () => {
              nestedOwner = getAsyncResourceReadOwner();
            });
          });
          restoredOwner = getAsyncResourceReadOwner();
        });
      });
    });

    expect(nestedOwner).toBe(owner);
    expect(restoredOwner).toBe(owner);
  });

  it("peeks at the next identity without reserving it", () => {
    const owner = createOwner();

    runWithOwner(owner, () => {
      initializeAsyncRuntime();

      const firstPreview = peekAsyncResourceID();
      expect(firstPreview).toBeDefined();
      expect(allocateAsyncResourceID()).toBe(firstPreview);

      const secondPreview = peekAsyncResourceID();
      expect(secondPreview).toBeDefined();
      expect(secondPreview).not.toBe(firstPreview);
      expect(allocateAsyncResourceID()).toBe(secondPreview);
    });
  });

  it("skips hydration identity previews when the root has no payload", () => {
    const owner = createOwner();
    const target = window as unknown as Record<string, unknown>;
    const hadPreviousValue = Object.prototype.hasOwnProperty.call(
      target,
      ASYNC_DATA_SSR_KEY,
    );
    const previousValue = target[ASYNC_DATA_SSR_KEY];

    try {
      target[ASYNC_DATA_SSR_KEY] = {};

      runWithOwner(owner, () => {
        initializeAsyncRuntime();
        expect(peekAsyncHydrationResourceID()).toBeUndefined();

        const nextID = peekAsyncResourceID();
        expect(nextID).toBeDefined();

        target[ASYNC_DATA_SSR_KEY] = { [nextID!]: { value: 42 } };
        initializeAsyncRuntime();

        expect(peekAsyncHydrationResourceID()).toBe(nextID);
        expect(readAsyncResourceValue(nextID!)).toEqual({
          found: true,
          value: { value: 42 },
        });
        expect(peekAsyncHydrationResourceID()).toBeUndefined();
      });
    } finally {
      if (hadPreviousValue) target[ASYNC_DATA_SSR_KEY] = previousValue;
      else delete target[ASYNC_DATA_SSR_KEY];
    }
  });

  it("reuses one identity for the same resource object within a render root", () => {
    const owner = createOwner();
    const resource = {};
    const anotherResource = {};

    runWithOwner(owner, () => {
      initializeAsyncRuntime();

      const firstID = allocateAsyncResourceIDFor(resource);
      expect(firstID).toBeDefined();
      expect(allocateAsyncResourceIDFor(resource)).toBe(firstID);
      expect(allocateAsyncResourceIDFor(anotherResource)).not.toBe(firstID);
    });
  });

  it("allocates nested identities inside a resource scope and restores the outer cursor", () => {
    const owner = createOwner();

    runWithOwner(owner, () => {
      initializeAsyncRuntime();

      const parentID = allocateAsyncResourceID()!;
      let nestedID: string | undefined;

      expect(() => {
        withAsyncResourceScope(parentID, () => {
          nestedID = allocateAsyncResourceID();
          throw new Error("initializer failed");
        });
      }).toThrow("initializer failed");

      expect(nestedID).toBeDefined();

      const nextRootID = allocateAsyncResourceID();
      expect(nextRootID).toBeDefined();
      expect(nextRootID).not.toBe(parentID);
      expect(nextRootID).not.toBe(nestedID);
    });
  });

  it("consumes hydrated values once, including falsy and undefined values", () => {
    const owner = createOwner();
    const target = window as unknown as Record<string, unknown>;
    const hadPreviousValue = Object.prototype.hasOwnProperty.call(
      target,
      ASYNC_DATA_SSR_KEY,
    );
    const previousValue = target[ASYNC_DATA_SSR_KEY];

    target[ASYNC_DATA_SSR_KEY] = {
      falseValue: false,
      nullValue: null,
      undefinedValue: undefined,
    };

    try {
      runWithOwner(owner, () => {
        initializeAsyncRuntime();

        expect(hasAsyncResourceValue("falseValue")).toBe(true);
        expect(readAsyncResourceValue("falseValue")).toEqual({
          found: true,
          value: false,
        });
        expect(hasAsyncResourceValue("falseValue")).toBe(false);

        expect(readAsyncResourceValue("nullValue")).toEqual({
          found: true,
          value: null,
        });
        expect(readAsyncResourceValue("undefinedValue")).toEqual({
          found: true,
          value: undefined,
        });
        expect(readAsyncResourceValue("missing")).toEqual({
          found: false,
          value: undefined,
        });
      });
    } finally {
      if (hadPreviousValue) target[ASYNC_DATA_SSR_KEY] = previousValue;
      else delete target[ASYNC_DATA_SSR_KEY];
    }
  });

  it("does not create a lifecycle Owner while scoping a computed resource read", () => {
    const owner = createOwner();

    runWithOwner(owner, () => {
      const value = $computed(() =>
        withAsyncResourceReadOwner(null, () => {
          expect(getOwner()).toBeNull();
          return getAsyncResourceReadOwner();
        }),
      );

      expect(value.value).toBe(owner);
    });
  });

  it("keeps the resource-read owner available without restoring its lifecycle owner", () => {
    const owner = createOwner();

    runWithOwner(owner, () => {
      const readOwner = withAsyncResourceReadOwner(null, () =>
        getAsyncResourceReadOwner(),
      );

      expect(readOwner).toBe(owner);
      expect(getAsyncResourceReadOwner()).toBe(owner);
    });
  });

  it("reuses the active resource-read owner and restores changed nested scopes", () => {
    const owner = createOwner();
    const nestedOwner = createOwner();

    runWithOwner(owner, () => {
      withAsyncResourceReadOwner(owner, () => {
        expect(getAsyncResourceReadOwner()).toBe(owner);

        withAsyncResourceReadOwner(owner, () => {
          expect(getAsyncResourceReadOwner()).toBe(owner);
        });

        withAsyncResourceReadOwner(nestedOwner, () => {
          expect(getAsyncResourceReadOwner()).toBe(nestedOwner);
        });

        expect(getAsyncResourceReadOwner()).toBe(owner);
      });

      expect(getAsyncResourceReadOwner()).toBe(owner);
    });
  });

  it("returns the values registered for the active render root", () => {
    const owner = createOwner();

    runWithOwner(owner, () => {
      initializeAsyncRuntime();
      expect(getAsyncResourceValues()).toEqual({});
    });
  });
});
