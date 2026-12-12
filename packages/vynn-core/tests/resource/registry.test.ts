// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { ASYNC_DATA_SSR_KEY } from "../../src/const";
import { createOwner, getOwner, runWithOwner } from "../../src/life-cycle/owner";
import { $computed } from "../../src/reactivity/computed";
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
} from "../../src/resource/registry";

describe("resource/registry.ts", () => {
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
