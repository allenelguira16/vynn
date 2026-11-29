import { describe, expect, it } from "vitest";

import { isServer } from "../src/environment";

describe("router environment", () => {
  it("detects the browser test environment", () => {
    expect(typeof window).toBe("object");
    expect(isServer).toBe(false);
  });
});
