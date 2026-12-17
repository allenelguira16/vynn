import { describe, expect, it, vi } from "vitest";

import {
  enterAsyncBoundary,
  getAsyncBoundary,
  isInsideAwaitBoundary,
} from "../../src/context/async-boundary";
import {
  createOwner,
  disposeOwner,
  runWithOwner,
} from "@vynn/reactivity/internal/life-cycle/owner";

describe("context/async-boundary.ts", () => {
  it("has no active boundary by default", () => {
    const owner = createOwner(null);

    runWithOwner(owner, () => {
      expect(getAsyncBoundary()).toBeUndefined();
      expect(isInsideAwaitBoundary()).toBe(false);
    });

    disposeOwner(owner);
  });

  it("registers promises with the active boundary", () => {
    const owner = createOwner(null);
    const boundary = vi.fn();

    runWithOwner(owner, () => {
      enterAsyncBoundary(boundary);

      const promise = Promise.resolve("ready");
      getAsyncBoundary()?.(promise);

      expect(boundary).toHaveBeenCalledExactlyOnceWith(promise);
      expect(isInsideAwaitBoundary()).toBe(true);
    });

    disposeOwner(owner);
  });

  it("inherits the nearest boundary in child owners", () => {
    const parent = createOwner(null);
    const child = runWithOwner(parent, () => createOwner());
    const boundary = vi.fn();

    runWithOwner(parent, () => enterAsyncBoundary(boundary));

    expect(runWithOwner(child, getAsyncBoundary)).toBe(boundary);
    expect(runWithOwner(child, isInsideAwaitBoundary)).toBe(true);

    disposeOwner(parent);
  });

  it("lets a nested boundary replace the parent boundary", () => {
    const parent = createOwner(null);
    const child = runWithOwner(parent, () => createOwner());
    const parentBoundary = vi.fn();
    const childBoundary = vi.fn();

    runWithOwner(parent, () => enterAsyncBoundary(parentBoundary));
    runWithOwner(child, () => enterAsyncBoundary(childBoundary));

    const promise = Promise.resolve("child");
    runWithOwner(child, () => getAsyncBoundary()?.(promise));

    expect(parentBoundary).not.toHaveBeenCalled();
    expect(childBoundary).toHaveBeenCalledExactlyOnceWith(promise);
    expect(runWithOwner(parent, getAsyncBoundary)).toBe(parentBoundary);

    disposeOwner(parent);
  });
});
