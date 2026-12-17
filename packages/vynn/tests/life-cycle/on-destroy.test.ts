import { describe, expect, it, vi } from "vitest";

import { onDestroy } from "@vynn/reactivity/lifecycle";
import {
  createOwner,
  disposeOwner,
  runWithOwner,
} from "@vynn/reactivity/internal/life-cycle/owner";
import { $cmpnt } from "@vynn/render/internal/render/$cmpnt";

describe("life-cycle/on-destroy.ts", () => {
  it("runs the callback when its owner is disposed", () => {
    const owner = createOwner(null);
    const callback = vi.fn();

    runWithOwner(owner, () => onDestroy(callback));
    expect(callback).not.toHaveBeenCalled();

    disposeOwner(owner);
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it("registers component cleanup on the active scope without creating a component owner", () => {
    const owner = createOwner(null);
    const callback = vi.fn();
    const component = $cmpnt(() => {
      onDestroy(callback);
      return null;
    });

    runWithOwner(owner, component);
    expect(callback).not.toHaveBeenCalled();

    disposeOwner(owner);
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it("throws when called without an active owner", () => {
    expect(() => onDestroy(() => {})).toThrow(
      "onDestroy must be called within an active owner",
    );
  });

  it("runs callbacks registered on child owners when the parent is disposed", () => {
    const parent = createOwner(null);
    const child = runWithOwner(parent, () => createOwner());
    const callback = vi.fn();

    runWithOwner(child, () => onDestroy(callback));
    disposeOwner(parent);

    expect(callback).toHaveBeenCalledTimes(1);
  });
});
