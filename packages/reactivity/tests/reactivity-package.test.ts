import { describe, expect, it, vi } from "vitest";
import {
  $computed,
  $effect,
  $state,
  createOwner,
  disposeOwner,
  onDestroy,
  runWithOwner,
} from "../src";

describe("@vynn/reactivity package surface", () => {
  it("exports a shared reactive graph", () => {
    const count = $state(2);
    const doubled = $computed(() => count.value * 2);

    expect(doubled.value).toBe(4);
    count.value = 3;
    expect(doubled.value).toBe(6);
  });

  it("runs effects and releases them with their Owner", async () => {
    const owner = createOwner(null);
    const value = $state(1);
    const seen: number[] = [];

    runWithOwner(owner, () => {
      $effect(() => {
        seen.push(value.value);
      });
    });

    await Promise.resolve();
    value.value = 2;
    await Promise.resolve();
    expect(seen).toEqual([1, 2]);

    disposeOwner(owner);
    value.value = 3;
    await Promise.resolve();
    expect(seen).toEqual([1, 2]);
  });

  it("runs onDestroy callbacks when an Owner is disposed", () => {
    const owner = createOwner(null);
    const cleanup = vi.fn();

    runWithOwner(owner, () => onDestroy(cleanup));
    disposeOwner(owner);

    expect(cleanup).toHaveBeenCalledOnce();
  });
});
