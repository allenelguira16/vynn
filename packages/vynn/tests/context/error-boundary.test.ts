import { describe, expect, it, vi } from "vitest";

import {
  enterErrorBoundary,
  getErrorBoundary,
  getErrorBoundaryID,
  getErrorBoundaryValues,
} from "@vynn/render/internal/context/error-boundary-context";
import {
  createOwner,
  disposeOwner,
  runWithOwner,
} from "@vynn/reactivity/internal/life-cycle/owner";

describe("context/error-boundary.ts", () => {
  it("stores and reads the active error handler", () => {
    const owner = createOwner(null);
    const boundary = vi.fn();

    runWithOwner(owner, () => {
      enterErrorBoundary(boundary);
      expect(getErrorBoundary()).toBe(boundary);
    });

    disposeOwner(owner);
  });

  it("inherits the nearest handler in child owners", () => {
    const parent = createOwner(null);
    const child = runWithOwner(parent, () => createOwner());
    const boundary = vi.fn();

    runWithOwner(parent, () => enterErrorBoundary(boundary));

    expect(runWithOwner(child, getErrorBoundary)).toBe(boundary);

    disposeOwner(parent);
  });

  it("allows a child owner to provide its own handler", () => {
    const parent = createOwner(null);
    const child = runWithOwner(parent, () => createOwner());
    const parentBoundary = vi.fn();
    const childBoundary = vi.fn();

    runWithOwner(parent, () => enterErrorBoundary(parentBoundary));
    runWithOwner(child, () => enterErrorBoundary(childBoundary));

    expect(runWithOwner(child, getErrorBoundary)).toBe(childBoundary);
    expect(runWithOwner(parent, getErrorBoundary)).toBe(parentBoundary);

    disposeOwner(parent);
  });

  it("allocates boundary IDs from the root owner", () => {
    const root = createOwner(null);
    const child = runWithOwner(root, () => createOwner());

    const rootID = runWithOwner(root, getErrorBoundaryID);
    const childID = runWithOwner(child, getErrorBoundaryID);
    const nextRootID = runWithOwner(root, getErrorBoundaryID);

    expect([rootID, childID, nextRootID]).toEqual([0, 1, 2]);

    disposeOwner(root);
  });

  it("keeps one shared SSR state list on the root owner", () => {
    const root = createOwner(null);
    const child = runWithOwner(root, () => createOwner());

    runWithOwner(root, getErrorBoundaryID);

    const rootValues = runWithOwner(root, getErrorBoundaryValues);
    const childValues = runWithOwner(child, getErrorBoundaryValues);

    expect(rootValues).toEqual([]);
    expect(childValues).toBe(rootValues);

    disposeOwner(root);
  });
});
