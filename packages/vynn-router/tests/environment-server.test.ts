// @vitest-environment node
import { describe, expect, it } from "vitest";

describe("router server environment", () => {
  it("detects a runtime without window", () => {
    expect(typeof window).toBe("undefined");
    expect(import.meta.env.SSR).toBe(true);
  });
});
