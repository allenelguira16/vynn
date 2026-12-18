import { describe, expect, it } from "vitest";

import { PATHLESS_ROUTE, REQUIRE_CHILD_MATCH, type InternalRoute } from "../src/route-meta";

describe("internal route metadata", () => {
  it("uses separate symbols for pathless routes and required child matches", () => {
    expect(PATHLESS_ROUTE).not.toBe(REQUIRE_CHILD_MATCH);
    expect(typeof PATHLESS_ROUTE).toBe("symbol");
    expect(typeof REQUIRE_CHILD_MATCH).toBe("symbol");
  });

  it("allows internal flags without changing the public route shape", () => {
    const route: InternalRoute = {
      path: "/",
      component: () => null,
      [PATHLESS_ROUTE]: true,
      [REQUIRE_CHILD_MATCH]: true,
    };

    expect(route.path).toBe("/");
    expect(route[PATHLESS_ROUTE]).toBe(true);
    expect(route[REQUIRE_CHILD_MATCH]).toBe(true);
  });
});
