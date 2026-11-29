import { describe, expect, it, vi } from "vitest";

import { onDestroy } from "../../src/life-cycle/on-destroy";
import {
  createOwner,
  disposeOwner,
  runWithOwner,
} from "../../src/life-cycle/owner";

describe("life-cycle/on-destroy.ts", () => {
  it("runs the callback when its owner is disposed", () => {
    const owner = createOwner(null);
    const callback = vi.fn();

    runWithOwner(owner, () => onDestroy(callback));

    expect(callback).not.toHaveBeenCalled();

    disposeOwner(owner);

    expect(callback).toHaveBeenCalledTimes(1);
  });

  it("throws when called without an active owner", () => {
    expect(() => onDestroy(() => {})).toThrow(
      "onDestroy must be called within a component",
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
