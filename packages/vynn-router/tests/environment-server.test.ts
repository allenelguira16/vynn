// @vitest-environment node
import { describe, expect, it } from "vitest";

import { isServer } from "../src/environment";

describe("router server environment", () => {
  it("detects a runtime without window", () => {
    expect(typeof window).toBe("undefined");
    expect(isServer).toBe(true);
  });
});
