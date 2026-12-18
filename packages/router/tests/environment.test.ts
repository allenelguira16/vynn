import { describe, expect, it } from "vitest";

describe("router environment", () => {
  it("detects the browser test environment", () => {
    expect(typeof window).toBe("object");
    expect(import.meta.env.SSR).toBe(false);
  });
});
