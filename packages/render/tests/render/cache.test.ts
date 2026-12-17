import { describe, expect, it } from "vitest";

import { $cache } from "@vynn/render/internal/render/$cache";

describe("render/$cache.ts", () => {
  it("evaluates a cached getter once and reuses its result", () => {
    let calls = 0;
    const value = { name: "Vynn" };
    const cached = $cache(() => {
      calls++;
      return value;
    });

    expect(cached()).toBe(value);
    expect(cached()).toBe(value);
    expect(calls).toBe(1);
  });
});
