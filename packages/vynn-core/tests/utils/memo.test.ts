import { describe, expect, it, vi } from "vitest";

import { memo } from "../../src/utils/memo";

describe("utils/memo.ts", () => {
  it("does not call the getter until the value is read", () => {
    const getter = vi.fn(() => "cached");
    const read = memo(getter);

    expect(getter).not.toHaveBeenCalled();
    expect(read()).toBe("cached");
    expect(getter).toHaveBeenCalledOnce();
  });

  it("returns the first value without calling the getter again", () => {
    const getter = vi.fn(() => ({ value: 1 }));
    const read = memo(getter);

    const first = read();

    expect(read()).toBe(first);
    expect(getter).toHaveBeenCalledOnce();
  });

  it("caches undefined as a completed value", () => {
    const getter = vi.fn(() => undefined);
    const read = memo(getter);

    expect(read()).toBeUndefined();
    expect(read()).toBeUndefined();
    expect(getter).toHaveBeenCalledOnce();
  });
});
